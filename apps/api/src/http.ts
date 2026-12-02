import type { AcReportService } from "./ac-report.js";
import type { AcService } from "./ac-service.js";
import { DEV_USERS, signDevToken, verifyToken } from "./auth.js";
import type { InsightsService } from "./insights.js";
import { ApiError, type MeterService } from "./meter-service.js";
import type { SiteService } from "./site-service.js";
import type {
  AlertListQuery,
  AlertRecord,
  AlertStatus,
  Claims,
  MeterAction,
} from "./types.js";
import { toCommandView, toMeterView } from "./views.js";

export interface HttpRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string | undefined;
  query?: URLSearchParams;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body?: unknown;
}

export interface HealthProbe {
  mongo: boolean;
  mqtt: boolean;
}

export interface HandlerDeps {
  service: MeterService;
  insights: InsightsService;
  acUnits: AcService;
  acReports: AcReportService;
  sites: SiteService;
  /** Public liveness check; never needs a token. */
  health: () => Promise<HealthProbe>;
  listAlerts: (claims: Claims, query: AlertListQuery) => Promise<AlertRecord[]>;
  countOpenAlerts: (claims: Claims) => Promise<number>;
  /** Null when the alert is not in the caller's scope. */
  updateAlertStatus: (claims: Claims, alertId: string, status: "acknowledged" | "resolved") => Promise<AlertRecord | null>;
  jwtSecret: string;
  devLoginEnabled: boolean;
  corsOrigin: string;
}

const STATUS_FOR_OUTCOME = { success: 200, error: 422, timeout: 504 } as const;
const ALERT_STATUSES: readonly AlertStatus[] = ["open", "acknowledged", "resolved"];
const NOTIFICATION_LIMIT = 5;

function alertView(alert: AlertRecord) {
  return {
    ...alert,
    createdAt: alert.createdAt.toISOString(),
    ...(alert.acknowledgedAt ? { acknowledgedAt: alert.acknowledgedAt.toISOString() } : {}),
    ...(alert.resolvedAt ? { resolvedAt: alert.resolvedAt.toISOString() } : {}),
  };
}

export function createHandler(deps: HandlerDeps) {
  const corsHeaders: Record<string, string> = {
    "access-control-allow-origin": deps.corsOrigin,
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    vary: "Origin",
  };

  const json = (status: number, body?: unknown): HttpResponse => ({
    status,
    headers: { ...corsHeaders, "content-type": "application/json" },
    ...(body === undefined ? {} : { body }),
  });

  const homePage = (): HttpResponse => ({
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Unimation API</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;color:#20384e}code{background:#f1f4f6;padding:2px 6px;border-radius:4px}</style></head>
<body>
<h1>Unimation API</h1>
<p>The service is running. Check it at <a href="/health">/health</a>.</p>
<p>Data routes (for example <code>/sites</code>, <code>/dashboard/overview</code>, <code>/ac-units</code>, <code>/meters</code>) need a signed-in token, so opening them in a browser shows "Sign in again to continue". Use the web app at <a href="http://localhost:4200">localhost:4200</a> instead.</p>
${deps.devLoginEnabled ? "<p>For local testing, <code>POST /auth/dev-login</code> with <code>{\"role\":\"company_admin\"}</code> returns a token to send as <code>Authorization: Bearer &lt;token&gt;</code>.</p>" : ""}
</body></html>`,
  });

  function parseBody(raw: string | undefined): unknown {
    if (raw === undefined || raw.length === 0) return undefined;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      throw new ApiError(400, "Request body must be valid JSON.");
    }
  }

  async function authenticate(request: HttpRequest): Promise<Claims> {
    const header = request.headers.authorization ?? "";
    const match = /^Bearer (.+)$/i.exec(header);
    const claims = match?.[1] ? await verifyToken(match[1], deps.jwtSecret) : null;
    if (!claims) throw new ApiError(401, "Sign in again to continue.");
    return claims;
  }

  async function write(
    claims: Claims,
    action: MeterAction,
    meterId: string | undefined,
    body: unknown,
  ): Promise<HttpResponse> {
    const outcome = await deps.service.submit(claims, action, {
      ...(meterId === undefined ? {} : { meterId }),
      body,
    });
    return json(STATUS_FOR_OUTCOME[outcome.status], {
      status: outcome.status,
      action: outcome.action,
      message: outcome.message,
      meter: outcome.meter ? toMeterView(outcome.meter) : null,
      command: toCommandView(outcome.command, outcome.message),
    });
  }

  async function route(request: HttpRequest): Promise<HttpResponse> {
    const { method, path } = request;
    if (method === "OPTIONS") return json(204);

    if (method === "GET" && path === "/") return homePage();

    if (method === "GET" && path === "/health") {
      const probe = await deps.health();
      const healthy = probe.mongo && probe.mqtt;
      return json(healthy ? 200 : 503, {
        status: healthy ? "ok" : "degraded",
        mongo: probe.mongo ? "up" : "down",
        mqtt: probe.mqtt ? "connected" : "disconnected",
        time: new Date().toISOString(),
      });
    }

    if (method === "POST" && path === "/auth/dev-login") {
      if (!deps.devLoginEnabled) throw new ApiError(404, "Not found.");
      const body = parseBody(request.body) as { role?: unknown } | undefined;
      const user = DEV_USERS.find((candidate) => candidate.role === body?.role);
      if (!user) throw new ApiError(400, "Unknown role.");
      return json(200, { token: await signDevToken(user, deps.jwtSecret), user });
    }

    const claims = await authenticate(request);
    if (method === "GET" && path === "/sites") return json(200, await deps.sites.list(claims));
    if (method === "POST" && path === "/sites") {
      return json(201, await deps.sites.create(claims, parseBody(request.body)));
    }
    const siteMatch = /^\/sites\/([^/]+)$/.exec(path);
    if (siteMatch?.[1]) {
      const siteId = decodeURIComponent(siteMatch[1]);
      if (method === "PUT") return json(200, await deps.sites.update(claims, siteId, parseBody(request.body)));
      if (method === "DELETE") {
        await deps.sites.remove(claims, siteId);
        return json(200, { id: siteId, removed: true });
      }
    }
    const energyMatch = /^\/sites\/([^/]+)\/energy$/.exec(path);
    if (method === "GET" && energyMatch?.[1]) {
      return json(
        200,
        await deps.insights.siteEnergy(claims, decodeURIComponent(energyMatch[1]), request.query?.get("period") ?? "1d"),
      );
    }
    if (method === "GET" && path === "/dashboard/overview") {
      return json(200, await deps.insights.overview(claims));
    }
    if (method === "GET" && path === "/analytics/comparison") {
      const query = request.query ?? new URLSearchParams();
      return json(
        200,
        await deps.insights.comparison(claims, {
          siteA: query.get("siteA") ?? "",
          siteB: query.get("siteB") ?? "",
          period: query.get("period") ?? "1d",
        }),
      );
    }
    if (method === "GET" && path === "/analytics") {
      const query = request.query ?? new URLSearchParams();
      const text = (name: string) => query.get(name) ?? "";
      return json(
        200,
        await deps.insights.analytics(claims, {
          startDate: text("startDate"),
          endDate: text("endDate"),
          state: text("state"),
          city: text("city"),
          siteId: text("siteId"),
        }),
      );
    }
    if (method === "GET" && path === "/alerts") {
      const status = request.query?.get("status") ?? "all";
      if (status !== "all" && !ALERT_STATUSES.includes(status as AlertStatus)) {
        throw new ApiError(400, "Alert status must be all, open, acknowledged, or resolved.");
      }
      const search = request.query?.get("search") ?? "";
      if (search.length > 120) throw new ApiError(400, "Alert search must be 120 characters or fewer.");
      const alerts = await deps.listAlerts(claims, {
        status: status as AlertListQuery["status"],
        search,
      });
      return json(200, alerts.map(alertView));
    }
    const alertMatch = /^\/alerts\/([^/]+)$/.exec(path);
    if (method === "PATCH" && alertMatch?.[1]) {
      if (claims.role === "viewer") throw new ApiError(403, "You may not change alerts.");
      const status = (parseBody(request.body) as { status?: unknown } | undefined)?.status;
      if (status !== "acknowledged" && status !== "resolved") {
        throw new ApiError(400, "Alert status must be acknowledged or resolved.");
      }
      const updated = await deps.updateAlertStatus(claims, decodeURIComponent(alertMatch[1]), status);
      if (updated === null) throw new ApiError(404, "Alert not found.");
      return json(200, alertView(updated));
    }
    if (method === "GET" && path === "/notifications") {
      const [count, alerts] = await Promise.all([
        deps.countOpenAlerts(claims),
        deps.listAlerts(claims, { status: "open", search: "", limit: NOTIFICATION_LIMIT }),
      ]);
      return json(200, { count, items: alerts.map(alertView) });
    }
    if (method === "GET" && path === "/ac-nodes/available") return json(200, await deps.acUnits.availableNodes(claims));
    if (method === "GET" && path === "/ac-units") return json(200, await deps.acUnits.list(claims));
    if (method === "POST" && path === "/ac-units") {
      return json(201, await deps.acUnits.create(claims, parseBody(request.body)));
    }
    const reportMatch = /^\/ac-units\/([^/]+)\/report$/.exec(path);
    if (method === "GET" && reportMatch?.[1]) {
      const query = request.query ?? new URLSearchParams();
      return json(200, await deps.acReports.report(claims, decodeURIComponent(reportMatch[1]), query.get("period") ?? "1d"));
    }
    const cleaningMatch = /^\/ac-units\/([^/]+)\/filter-cleanings$/.exec(path);
    if (cleaningMatch?.[1]) {
      const acId = decodeURIComponent(cleaningMatch[1]);
      if (method === "GET") return json(200, await deps.acUnits.filterCleanings(claims, acId));
      if (method === "POST") return json(201, await deps.acUnits.recordFilterCleaning(claims, acId, parseBody(request.body)));
    }
    const acMatch = /^\/ac-units\/([^/]+)$/.exec(path);
    if (acMatch?.[1]) {
      const acId = decodeURIComponent(acMatch[1]);
      if (method === "GET") return json(200, await deps.acUnits.get(claims, acId));
      if (method === "PUT") return json(200, await deps.acUnits.update(claims, acId, parseBody(request.body)));
      if (method === "DELETE") {
        await deps.acUnits.remove(claims, acId);
        return json(200, { id: acId, removed: true });
      }
    }
    if (method === "GET" && path === "/meters") {
      return json(200, (await deps.service.listMeters(claims)).map(toMeterView));
    }
    if (method === "POST" && path === "/nodes/publish-period") {
      return json(202, await deps.service.setPublishPeriod(claims, parseBody(request.body)));
    }
    if (method === "POST" && path === "/meters") {
      return write(claims, "ADD", undefined, parseBody(request.body));
    }
    const match = /^\/meters\/([^/]+)(\/commands)?$/.exec(path);
    if (match?.[1]) {
      const meterId = decodeURIComponent(match[1]);
      if (match[2] && method === "GET") {
        return json(200, (await deps.service.listCommands(claims, meterId)).map((c) => toCommandView(c)));
      }
      if (!match[2]) {
        if (method === "GET") return json(200, toMeterView(await deps.service.getMeter(claims, meterId)));
        if (method === "PUT") return write(claims, "UPDATE", meterId, parseBody(request.body));
        if (method === "DELETE") return write(claims, "REMOVE", meterId, undefined);
      }
    }
    throw new ApiError(404, "Not found.");
  }

  return async function handle(request: HttpRequest): Promise<HttpResponse> {
    try {
      return await route(request);
    } catch (error) {
      if (error instanceof ApiError) return json(error.status, { error: error.message });
      return json(500, { error: "Unexpected server error." });
    }
  };
}
