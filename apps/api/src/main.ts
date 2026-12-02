import { createServer } from "node:http";
import { createAlertEngine } from "./alert-engine.js";
import { createAcReportService } from "./ac-report.js";
import { createAcService } from "./ac-service.js";
import { loadConfig } from "./config.js";
import { createHandler } from "./http.js";
import { createInsightsService } from "./insights.js";
import { createMeterService } from "./meter-service.js";
import { connectCommandBus } from "./mqtt-bus.js";
import { MongoMeterStore } from "./mongo-store.js";
import { createSiteService } from "./site-service.js";

export const applicationName = "energy-api";

async function start(): Promise<void> {
  const config = loadConfig(process.env);
  const store = await MongoMeterStore.connect(config.mongoUri);
  const bus = await connectCommandBus(process.env);
  const service = createMeterService({
    store,
    watcher: store,
    bus,
    timeoutMs: config.commandTimeoutMs,
    retries: config.commandRetries,
  });
  const handle = createHandler({
    service,
    insights: createInsightsService({ store, timeZone: config.timeZone }),
    acUnits: createAcService({ store, timeZone: config.timeZone }),
    acReports: createAcReportService({ store, timeZone: config.timeZone }),
    sites: createSiteService({ store }),
    health: async () => ({ mongo: await store.ping(), mqtt: bus.connected() }),
    listAlerts: (claims, query) => store.listAlerts(claims, query),
    countOpenAlerts: (claims) => store.countOpenAlerts(claims),
    updateAlertStatus: (claims, alertId, status) =>
      store.setAlertStatus(claims.tenantId, claims.role === "site_manager" ? claims.siteIds : null, alertId, status, new Date()),
    jwtSecret: config.jwtSecret,
    devLoginEnabled: config.devLoginEnabled,
    corsOrigin: config.corsOrigin,
  });

  const stopAlertEngine = createAlertEngine({ store, timeZone: config.timeZone }).start();

  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://localhost");
      const path = url.pathname.replace(/^\/api(?=\/|$)/, "") || "/";
      const headers: Record<string, string | undefined> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        headers[name] = Array.isArray(value) ? value.join(",") : value;
      }
      void handle({
        method: request.method ?? "GET",
        path,
        headers,
        body: chunks.length > 0 ? Buffer.concat(chunks).toString("utf8") : undefined,
        query: url.searchParams,
      }).then((result) => {
        response.writeHead(result.status, result.headers);
        response.end(
          result.body === undefined ? undefined : typeof result.body === "string" ? result.body : JSON.stringify(result.body),
        );
      });
    });
  });
  server.listen(config.port, () => {
    console.log(`${applicationName} listening on :${config.port}`);
  });

  const shutdown = async (): Promise<void> => {
    stopAlertEngine();
    server.close();
    await bus.close();
    await store.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

start().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
