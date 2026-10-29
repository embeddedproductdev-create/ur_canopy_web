import { DEV_USERS, signDevToken, verifyToken } from "./auth.js";
import { ApiError, type MeterService } from "./meter-service.js";
import type { Claims, MeterAction } from "./types.js";
import { toCommandView, toMeterView } from "./views.js";

export interface HttpRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string | undefined;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body?: unknown;
}

export interface HandlerDeps {
  service: MeterService;
  listSites: (claims: Claims) => Promise<Array<{ id: string; tenantId: string; name: string }>>;
  jwtSecret: string;
  devLoginEnabled: boolean;
  corsOrigin: string;
}

const STATUS_FOR_OUTCOME = { success: 200, error: 422, timeout: 504 } as const;

export function createHandler(deps: HandlerDeps) {
  const corsHeaders: Record<string, string> = {
    "access-control-allow-origin": deps.corsOrigin,
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    vary: "Origin",
  };

  const json = (status: number, body?: unknown): HttpResponse => ({
    status,
    headers: { ...corsHeaders, "content-type": "application/json" },
    ...(body === undefined ? {} : { body }),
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

    if (method === "POST" && path === "/auth/dev-login") {
      if (!deps.devLoginEnabled) throw new ApiError(404, "Not found.");
      const body = parseBody(request.body) as { role?: unknown } | undefined;
      const user = DEV_USERS.find((candidate) => candidate.role === body?.role);
      if (!user) throw new ApiError(400, "Unknown role.");
      return json(200, { token: await signDevToken(user, deps.jwtSecret), user });
    }

    const claims = await authenticate(request);
    if (method === "GET" && path === "/sites") return json(200, await deps.listSites(claims));
    if (method === "GET" && path === "/meters") {
      return json(200, (await deps.service.listMeters(claims)).map(toMeterView));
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
