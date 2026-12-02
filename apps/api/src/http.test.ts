import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { createAcReportService } from "./ac-report.js";
import { createAcService } from "./ac-service.js";
import { createHandler, type HttpResponse } from "./http.js";
import { createInsightsService } from "./insights.js";
import { MemoryMeterStore } from "./memory-store.js";
import { createMeterService } from "./meter-service.js";
import { GatewayResponder, sampleMeters } from "./gateway-responder.test-support.js";
import { createSiteService } from "./site-service.js";
import type { AlertRecord } from "./types.js";

const SECRET = "test-dev-secret-test-dev-secret-1234";
const fleet = { meters: sampleMeters() };
const registers = [
  { ParamIdx: 1, Available: 1, ModbusAddr: 0, DataType: "float32" },
  { ParamIdx: 2, Available: 1, ModbusAddr: 2, DataType: "float32" },
];

async function token(claims: Record<string, unknown>, secret = SECRET, expiresIn = "5m") {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(new TextEncoder().encode(secret));
}

const adminClaims = { tenantId: "tenant-001", role: "company_admin", siteIds: ["site-001", "site-002"] };

function buildAlert(id: string, overrides: Partial<AlertRecord> = {}): AlertRecord {
  return {
    id,
    tenantId: "tenant-001",
    siteId: "site-001",
    siteName: "Sample site",
    deviceName: `Device ${id}`,
    deviceType: "Energy meter",
    category: "Connectivity",
    message: `Alert ${id}`,
    severity: "warning",
    status: "open",
    createdAt: new Date("2026-11-20T12:00:00.000Z"),
    ...overrides,
  };
}

function setup(
  options: {
    devLogin?: boolean;
    timeoutMeterIds?: ReadonlySet<string>;
    timeoutMs?: number;
    health?: { mongo: boolean; mqtt: boolean };
  } = {},
) {
  const store = new MemoryMeterStore();
  store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
  store.seedSite({ id: "site-002", tenantId: "tenant-001", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" });
  store.seedSite({ id: "site-003", tenantId: "tenant-002", name: "Sample Factory", state: "Karnataka", city: "Bengaluru", zone: "South" });
  store.seedGateway({ tenantId: "tenant-001", siteId: "site-001", GwySerNo: "GWY00013" });
  store.seedGateway({ tenantId: "tenant-002", siteId: "site-003", GwySerNo: "GWY00015" });
  for (const meter of fleet.meters) {
    store.seedMeter({
      meterId: meter.meterId,
      tenantId: meter.tenantId,
      siteId: meter.siteId,
      siteName: "Sample site",
      GwySerNo: meter.GwySerNo,
      NodeSerNo: meter.NodeSerNo,
      ElementAddr: meter.ElementAddr,
      NodeType: meter.NodeType,
      SlaveAddr: Number(meter.SlaveAddr),
      label: "Sample",
      registerTemplate: meter.registerTemplate,
      enabled: true,
    });
  }
  store.seedNode("GWY00013", "NODE-NEW", 25);
  const responder = new GatewayResponder({
    meters: fleet.meters,
    ...(options.timeoutMeterIds ? { timeoutMeterIds: options.timeoutMeterIds } : {}),
    publish: async (_topic, body) => {
      store.applyAck(JSON.parse(body));
    },
  });
  const service = createMeterService({
    store,
    watcher: store,
    bus: { publish: async (topic, payload) => void (await responder.handle(topic, Buffer.from(payload))) },
    timeoutMs: options.timeoutMs ?? 500,
    retries: 0,
  });
  const handle = createHandler({
    service,
    listSites: (claims) => store.listSites(claims),
    insights: createInsightsService({ store, now: () => new Date("2026-11-21T06:30:00.000Z") }),
    acUnits: createAcService({ store, now: () => new Date("2026-11-21T06:30:00.000Z") }),
    acReports: createAcReportService({ store, now: () => new Date("2026-11-21T06:30:00.000Z"), timeZone: "Asia/Kolkata" }),
    sites: createSiteService({ store, newId: () => "site-new1" }),
    health: async () => options.health ?? { mongo: true, mqtt: true },
    listAlerts: (claims, query) => store.listAlerts(claims, query),
    countOpenAlerts: (claims) => store.countOpenAlerts(claims),
    updateAlertStatus: (claims, alertId, status) =>
      store.setAlertStatus(claims.tenantId, claims.role === "site_manager" ? claims.siteIds : null, alertId, status, new Date("2026-11-21T06:30:00.000Z")),
    jwtSecret: SECRET,
    devLoginEnabled: options.devLogin ?? false,
    corsOrigin: "http://localhost:4200",
  });
  return { store, handle };
}

async function call(
  handle: ReturnType<typeof setup>["handle"],
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {},
): Promise<HttpResponse> {
  const url = new URL(path, "http://localhost");
  return handle({
    method,
    path: url.pathname,
    headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    query: url.searchParams,
  });
}

const newMeter = (overrides: Record<string, unknown> = {}) => ({
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE-NEW",
  SlaveAddr: 9,
  Label: "New meter",
  RegCount: 2,
  RegisterMap: registers,
  ...overrides,
});

describe("authentication", () => {
  it("returns 401 without a token, with a bad signature and when expired", async () => {
    const { handle } = setup();
    expect((await call(handle, "GET", "/meters")).status).toBe(401);
    const forged = await token(adminClaims, "another-secret-another-secret-12345");
    expect((await call(handle, "GET", "/meters", { token: forged })).status).toBe(401);
    const expired = await token(adminClaims, SECRET, "-10s");
    expect((await call(handle, "GET", "/meters", { token: expired })).status).toBe(401);
  });

  it("rejects a token without tenant claims", async () => {
    const { handle } = setup();
    const bad = await token({ role: "viewer" });
    expect((await call(handle, "GET", "/meters", { token: bad })).status).toBe(401);
  });

  it("answers CORS preflight for the configured web origin", async () => {
    const { handle } = setup();
    const response = await call(handle, "OPTIONS", "/meters");
    expect(response.status).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:4200");
  });
});

describe("dev login", () => {
  it("is not available unless explicitly enabled", async () => {
    const { handle } = setup({ devLogin: false });
    expect((await call(handle, "POST", "/auth/dev-login", { body: { role: "viewer" } })).status).toBe(404);
  });

  it("issues a verifiable token for a known demo role", async () => {
    const { handle } = setup({ devLogin: true });
    const login = await call(handle, "POST", "/auth/dev-login", { body: { role: "company_admin" } });
    expect(login.status).toBe(200);
    const { token: issued, user } = login.body as { token: string; user: { tenantId: string; role: string } };
    expect(user).toMatchObject({ tenantId: "tenant-001", role: "company_admin" });
    expect((await call(handle, "GET", "/meters", { token: issued })).status).toBe(200);
    expect((await call(handle, "POST", "/auth/dev-login", { body: { role: "nobody" } })).status).toBe(400);
  });
});

describe("meter endpoints", () => {
  it("lists only tenant- and role-scoped alerts with validated filters", async () => {
    const { handle, store } = setup();
    store.seedAlert(buildAlert("alert-1"));
    store.seedAlert(buildAlert("alert-2", {
      siteId: "site-002",
      siteName: "Other site",
      message: "AHU temperature high",
      createdAt: new Date("2026-11-20T13:00:00.000Z"),
    }));
    store.seedAlert(buildAlert("alert-3", {
      status: "resolved",
      message: "AHU restored",
    }));
    store.seedAlert(buildAlert("secret", { tenantId: "tenant-002", siteId: "site-003" }));

    const tokenValue = await token(adminClaims);
    const response = await call(handle, "GET", "/alerts?status=open&search=AHU", { token: tokenValue });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject([
      { id: "alert-2", tenantId: "tenant-001", siteId: "site-002", message: "AHU temperature high" },
    ]);

    const siteViewer = await token({
      tenantId: "tenant-001",
      role: "site_manager",
      siteIds: ["site-001"],
    });
    const scoped = await call(handle, "GET", "/alerts?status=all", { token: siteViewer });
    expect((scoped.body as AlertRecord[]).map((alert) => alert.id).sort()).toEqual([
      "alert-1",
      "alert-3",
    ]);
    expect((await call(handle, "GET", "/alerts?status=invalid", { token: tokenValue })).status).toBe(400);
  });

  it("returns an open-alert notification count and a bounded list", async () => {
    const { handle, store } = setup();
    for (let index = 0; index < 7; index += 1) {
      store.seedAlert(buildAlert(`alert-${index}`));
    }
    store.seedAlert(buildAlert("closed", { status: "resolved" }));
    store.seedAlert(buildAlert("outside", { tenantId: "tenant-002", siteId: "site-003" }));

    const response = await call(handle, "GET", "/notifications", {
      token: await token(adminClaims),
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      count: 7,
      items: expect.arrayContaining([expect.objectContaining({ id: "alert-0" })]),
    });
    expect((response.body as { items: unknown[] }).items).toHaveLength(5);
  });

  it("lists tenant meters in the shape the web app expects", async () => {
    const { handle } = setup();
    const response = await call(handle, "GET", "/meters", { token: await token(adminClaims) });
    expect(response.status).toBe(200);
    const meters = response.body as Array<Record<string, unknown>>;
    expect(meters).toHaveLength(8);
    expect(meters[0]).toMatchObject({
      tenantId: "tenant-001",
      gatewaySerial: expect.any(String),
      nodeSerial: expect.any(String),
      slaveAddress: expect.any(Number),
      label: "Sample",
      registers: expect.any(Array),
    });
  });

  it("returns 404 for another tenant meter and a tenant in the request is ignored", async () => {
    const { handle, store } = setup();
    const other = await token({ tenantId: "tenant-002", role: "company_admin", siteIds: ["site-003"] });
    const target = fleet.meters[0]!.meterId;
    expect((await call(handle, "GET", `/meters/${target}`, { token: other })).status).toBe(404);
    expect((await call(handle, "GET", `/meters/${target}/commands`, { token: other })).status).toBe(404);
    expect((await call(handle, "DELETE", `/meters/${target}`, { token: other })).status).toBe(404);

    const response = await call(handle, "POST", "/meters", {
      token: await token(adminClaims),
      body: newMeter({ tenantId: "tenant-002", siteId: "site-003" }),
    });
    expect(response.status).toBe(200);
    const created = (response.body as { meter: { id: string } }).meter;
    expect(store.meters.get(created.id)?.tenantId).toBe("tenant-001");
  });

  it("maps outcomes to status codes: 200 success, 422 device error, 400 invalid, 403 viewer", async () => {
    const { handle } = setup();
    const admin = await token(adminClaims);
    const ok = await call(handle, "POST", "/meters", { token: admin, body: newMeter() });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: "success", action: "ADD", meter: { label: "New meter" } });

    const duplicate = fleet.meters[0]!;
    const failed = await call(handle, "POST", "/meters", {
      token: admin,
      body: newMeter({ NodeSerNo: duplicate.NodeSerNo, SlaveAddr: Number(duplicate.SlaveAddr) }),
    });
    expect(failed.status).toBe(422);
    expect(failed.body).toMatchObject({ status: "error" });
    expect((failed.body as { message: string }).message).toMatch(/already exists/i);

    const invalid = await call(handle, "POST", "/meters", {
      token: admin,
      body: newMeter({ Label: "12345678901234567890" }),
    });
    expect(invalid.status).toBe(400);
    expect((invalid.body as { error: string }).error).toMatch(/Label/);

    const viewer = await token({ ...adminClaims, role: "viewer" });
    expect((await call(handle, "POST", "/meters", { token: viewer, body: newMeter() })).status).toBe(403);
  });

  it("returns 504 with a timed out message when the device does not answer", async () => {
    const target = fleet.meters[2]!;
    const { handle } = setup({ timeoutMeterIds: new Set([target.meterId]), timeoutMs: 30 });
    const response = await call(handle, "PUT", `/meters/${target.meterId}`, {
      token: await token(adminClaims),
      body: newMeter(),
    });
    expect(response.status).toBe(504);
    expect((response.body as { message: string }).message).toMatch(/timed out/i);
  });

  it("returns 409 for an overlapping command and exposes command history", async () => {
    const { handle, store } = setup();
    const target = fleet.meters[3]!;
    store.commands.set("held", {
      commandId: "held",
      tenantId: "tenant-001",
      siteId: target.siteId,
      meterId: target.meterId,
      Action: "UPDATE",
      GwySerNo: target.GwySerNo,
      NodeSerNo: target.NodeSerNo,
      SlaveAddr: Number(target.SlaveAddr),
      MsgSeqNo: 1,
      Label: "x",
      RegCount: 2,
      RegisterMap: registers,
      status: "pending",
      createdAt: new Date(),
    });
    const admin = await token(adminClaims);
    const conflict = await call(handle, "PUT", `/meters/${target.meterId}`, { token: admin, body: newMeter() });
    expect(conflict.status).toBe(409);

    const history = await call(handle, "GET", `/meters/${target.meterId}/commands`, { token: admin });
    expect(history.status).toBe(200);
    expect((history.body as Array<Record<string, unknown>>)[0]).toMatchObject({
      action: "UPDATE",
      status: "pending",
    });
  });

  it("returns unknown routes as 404", async () => {
    const { handle } = setup();
    expect((await call(handle, "GET", "/nope", { token: await token(adminClaims) })).status).toBe(404);
  });

  it("accepts a publish-period command with 202 and rejects an invalid period with 400", async () => {
    const { handle } = setup();
    const accepted = await call(handle, "POST", "/nodes/publish-period", {
      token: await token(adminClaims),
      body: { GwySerNo: "GWY00013", NodeSerNo: "NODE-NEW", PublishPeriodSec: 60 },
    });
    expect(accepted.status).toBe(202);
    expect(accepted.body).toMatchObject({ MsgSeqNo: 0, PublishPeriodSec: 60 });
    const invalid = await call(handle, "POST", "/nodes/publish-period", {
      token: await token(adminClaims),
      body: { GwySerNo: "GWY00013", NodeSerNo: "NODE-NEW", PublishPeriodSec: 5 },
    });
    expect(invalid.status).toBe(400);
  });

  it("lists sites for the caller with their location", async () => {
    const { handle } = setup();
    const response = await call(handle, "GET", "/sites", { token: await token(adminClaims) });
    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West", address: "", lat: null, lng: null },
      { id: "site-002", tenantId: "tenant-001", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West", address: "", lat: null, lng: null },
    ]);
    const viewer = await token({ tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] });
    const scoped = await call(handle, "GET", "/sites", { token: viewer });
    expect((scoped.body as Array<{ id: string }>).map((site) => site.id)).toEqual(["site-001"]);
  });
});

describe("dashboard and analytics endpoints", () => {
  it("returns the dashboard overview scoped to the caller", async () => {
    const { handle } = setup();
    const response = await call(handle, "GET", "/dashboard/overview", { token: await token(adminClaims) });
    expect(response.status).toBe(200);
    const body = response.body as { sites: number; locations: Array<{ id: string; city: string; meters: { total: number } }> };
    expect(body.sites).toBe(2);
    expect(body.locations.map((location) => [location.id, location.city])).toEqual([
      ["site-002", "Mumbai"],
      ["site-001", "Pune"],
    ]);
    expect(body.locations.find((location) => location.id === "site-001")?.meters.total).toBe(4);
  });

  it("returns analytics for a valid date range and 400 for an invalid one", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    const ok = await call(handle, "GET", "/analytics?startDate=2026-11-01&endDate=2026-11-21&city=Pune", auth);
    expect(ok.status).toBe(200);
    expect((ok.body as { totals: { consumptionKwh: number } }).totals.consumptionKwh).toBe(0);
    const bad = await call(handle, "GET", "/analytics?startDate=2026-11-21&endDate=2026-11-01", auth);
    expect(bad.status).toBe(400);
  });

  it("compares two stores for a period, and refuses bad or foreign requests", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    const ok = await call(handle, "GET", "/analytics/comparison?siteA=site-001&siteB=site-002&period=1w", auth);
    expect(ok.status).toBe(200);
    const body = ok.body as { storeA: { name: string }; storeB: { name: string }; labels: string[]; store1: number[] };
    expect(body.storeA.name).toBe("Sample Office");
    expect(body.storeB.name).toBe("Sample Mall");
    expect(body.labels).toHaveLength(7);
    expect(body.store1).toHaveLength(7);
    expect((await call(handle, "GET", "/analytics/comparison?siteA=site-001&siteB=site-002&period=9y", auth)).status).toBe(400);
    expect((await call(handle, "GET", "/analytics/comparison?siteA=site-001", auth)).status).toBe(400);
    expect((await call(handle, "GET", "/analytics/comparison?siteA=site-001&siteB=site-003&period=1d", auth)).status).toBe(404);
    expect((await call(handle, "GET", "/analytics/comparison?siteA=site-001&siteB=site-002&period=1d")).status).toBe(401);
  });

  it("requires a token for dashboard data", async () => {
    const { handle } = setup();
    expect((await call(handle, "GET", "/dashboard/overview")).status).toBe(401);
  });
});

describe("AC unit endpoints", () => {
  const newAc = (overrides: Record<string, unknown> = {}) => ({
    name: "Meeting room AC",
    siteId: "site-001",
    GwySerNo: "GWY00013",
    NodeSerNo: "NODE-AC1",
    SlaveAddr: 3,
    location: { label: "Pune HQ", lat: 18.52, lng: 73.85 },
    ...overrides,
  });
  const AC_ID = "ac-GWY00013-NODE-AC1-3";

  it("lists the AC nodes available for registration, for admins only", async () => {
    const { handle } = setup();
    const viewer = { token: await token({ tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] }) };
    expect((await call(handle, "GET", "/ac-nodes/available", { token: await token(adminClaims) })).status).toBe(200);
    expect((await call(handle, "GET", "/ac-nodes/available", viewer)).status).toBe(403);
  });

  it("registers a unit with 201 and lists it back", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    const created = await call(handle, "POST", "/ac-units", { ...auth, body: newAc() });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ id: AC_ID, name: "Meeting room AC", siteName: "Sample Office", online: false });
    const list = await call(handle, "GET", "/ac-units", auth);
    expect(list.status).toBe(200);
    expect((list.body as Array<{ id: string }>).map((unit) => unit.id)).toEqual([AC_ID]);
  });

  it("answers 400 for invalid input, 409 for a duplicate and 403 for a viewer", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    expect((await call(handle, "POST", "/ac-units", { ...auth, body: newAc({ SlaveAddr: 0 }) })).status).toBe(400);
    await call(handle, "POST", "/ac-units", { ...auth, body: newAc() });
    expect((await call(handle, "POST", "/ac-units", { ...auth, body: newAc() })).status).toBe(409);
    const viewer = { token: await token({ tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] }) };
    expect((await call(handle, "POST", "/ac-units", { ...viewer, body: newAc({ SlaveAddr: 4 }) })).status).toBe(403);
  });

  it("lets a viewer read units of their own site but not change them", async () => {
    const { handle } = setup();
    await call(handle, "POST", "/ac-units", { token: await token(adminClaims), body: newAc() });
    const viewer = { token: await token({ tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] }) };
    expect((await call(handle, "GET", `/ac-units/${AC_ID}`, viewer)).status).toBe(200);
    expect((await call(handle, "PUT", `/ac-units/${AC_ID}`, { ...viewer, body: { name: "X", location: { label: "Y" } } })).status).toBe(403);
    expect((await call(handle, "DELETE", `/ac-units/${AC_ID}`, viewer)).status).toBe(403);
  });

  it("records a filter cleaning with 201, lists the history, and refuses a viewer and bad input", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    await call(handle, "POST", "/ac-units", { ...auth, body: newAc() });
    const record = { cleanedOn: "2026-01-05", technician: "R. Kumar", remarks: "Washed" };
    const recorded = await call(handle, "POST", `/ac-units/${AC_ID}/filter-cleanings`, { ...auth, body: record });
    expect(recorded.status).toBe(201);
    expect(recorded.body).toMatchObject({ id: AC_ID, details: { filterCleaningDate: "2026-01-05" }, filterCleaning: { intervalDays: 30, nextDue: "2026-02-04" } });
    const history = await call(handle, "GET", `/ac-units/${AC_ID}/filter-cleanings`, auth);
    expect(history.status).toBe(200);
    expect(history.body).toEqual([expect.objectContaining({ cleanedOn: "2026-01-05", technician: "R. Kumar", remarks: "Washed" })]);
    const viewer = { token: await token({ tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] }) };
    expect((await call(handle, "POST", `/ac-units/${AC_ID}/filter-cleanings`, { ...viewer, body: record })).status).toBe(403);
    expect((await call(handle, "POST", `/ac-units/${AC_ID}/filter-cleanings`, { ...auth, body: { cleanedOn: "2026-01-05" } })).status).toBe(400);
  });

  it("updates, reads and removes a unit", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    await call(handle, "POST", "/ac-units", { ...auth, body: newAc() });
    const updated = await call(handle, "PUT", `/ac-units/${AC_ID}`, { ...auth, body: { name: "Boardroom AC", location: { label: "3rd floor" } } });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ id: AC_ID, name: "Boardroom AC", location: { label: "3rd floor", lat: null, lng: null } });
    const removed = await call(handle, "DELETE", `/ac-units/${AC_ID}`, auth);
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ id: AC_ID, removed: true });
    expect((await call(handle, "GET", "/ac-units", auth)).body).toEqual([]);
    expect((await call(handle, "GET", `/ac-units/${AC_ID}`, auth)).status).toBe(404);
  });

  it("requires a token", async () => {
    const { handle } = setup();
    expect((await call(handle, "GET", "/ac-units")).status).toBe(401);
  });
});

describe("AC report endpoint", () => {
  it("returns the report of an AC for a period, defaulting to one day", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    await call(handle, "POST", "/ac-units", { ...auth, body: { name: "Meeting room AC", siteId: "site-001", GwySerNo: "GWY00013", NodeSerNo: "NODE-AC1", SlaveAddr: 3, location: { label: "Pune HQ" } } });
    const id = "ac-GWY00013-NODE-AC1-3";
    const day = await call(handle, "GET", `/ac-units/${id}/report`, auth);
    expect(day.status).toBe(200);
    const body = day.body as { period: string; unit: { name: string }; temperature: { labels: string[] }; runningHours: { hours: number[] }; alertCount: { total: number } };
    expect(body.period).toBe("1d");
    expect(body.unit.name).toBe("Meeting room AC");
    expect(body.temperature.labels).toHaveLength(24);
    expect(body.runningHours.hours).toHaveLength(24);
    const week = await call(handle, "GET", `/ac-units/${id}/report?period=1w`, auth);
    expect((week.body as { temperature: { labels: string[] } }).temperature.labels).toHaveLength(7);
  });

  it("refuses a bad period, an unknown AC and a missing token", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    expect((await call(handle, "GET", "/ac-units/ac-missing/report", auth)).status).toBe(404);
    await call(handle, "POST", "/ac-units", { ...auth, body: { name: "A", siteId: "site-001", GwySerNo: "GWY00013", NodeSerNo: "NODE-AC1", SlaveAddr: 3, location: { label: "Pune HQ" } } });
    expect((await call(handle, "GET", "/ac-units/ac-GWY00013-NODE-AC1-3/report?period=2d", auth)).status).toBe(400);
    expect((await call(handle, "GET", "/ac-units/ac-GWY00013-NODE-AC1-3/report")).status).toBe(401);
  });
});

describe("site energy endpoint", () => {
  it("returns a site's energy trend and electrical values for a period", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    const ok = await call(handle, "GET", "/sites/site-001/energy?period=1w", auth);
    expect(ok.status).toBe(200);
    const body = ok.body as { site: { name: string }; labels: string[]; kwh: number[]; voltages: unknown[] };
    expect(body.site.name).toBe("Sample Office");
    expect(body.labels).toHaveLength(7);
    expect(body.kwh).toHaveLength(7);
    expect(Array.isArray(body.voltages)).toBe(true);
  });

  it("defaults to today, refuses bad periods and other companies' sites, and needs a token", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    expect(((await call(handle, "GET", "/sites/site-001/energy", auth)).body as { period: string }).period).toBe("1d");
    expect((await call(handle, "GET", "/sites/site-001/energy?period=9y", auth)).status).toBe(400);
    expect((await call(handle, "GET", "/sites/site-003/energy?period=1d", auth)).status).toBe(404);
    expect((await call(handle, "GET", "/sites/site-001/energy?period=1d")).status).toBe(401);
  });
});

describe("site endpoints", () => {
  const newSite = (overrides: Record<string, unknown> = {}) => ({
    name: "Sample Depot",
    state: "Goa",
    city: "Panaji",
    zone: "West",
    address: "MG Road, Panaji, Goa",
    ...overrides,
  });

  it("adds a site with 201 and lists it back with its address", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    const created = await call(handle, "POST", "/sites", { ...auth, body: newSite() });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ id: "site-new1", address: "MG Road, Panaji, Goa", lat: null, lng: null });
    const list = (await call(handle, "GET", "/sites", auth)).body as Array<{ id: string; address: string }>;
    expect(list.find((site) => site.id === "site-new1")?.address).toBe("MG Road, Panaji, Goa");
    expect(list.find((site) => site.id === "site-001")?.address).toBe("");
  });

  it("rejects bad input with 400 and a viewer with 403", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    expect((await call(handle, "POST", "/sites", { ...auth, body: newSite({ address: "" }) })).status).toBe(400);
    const viewer = { token: await token({ tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] }) };
    expect((await call(handle, "POST", "/sites", { ...viewer, body: newSite() })).status).toBe(403);
  });

  it("updates a site and removes an empty one, but refuses to remove one that has meters", async () => {
    const { handle } = setup();
    const auth = { token: await token(adminClaims) };
    const updated = await call(handle, "PUT", "/sites/site-002", { ...auth, body: newSite({ name: "Mall" }) });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ id: "site-002", name: "Mall" });
    await call(handle, "POST", "/sites", { ...auth, body: newSite() });
    expect((await call(handle, "DELETE", "/sites/site-new1", auth)).status).toBe(200);
    expect((await call(handle, "DELETE", "/sites/site-new1", auth)).status).toBe(404);
    const inUse = await call(handle, "DELETE", "/sites/site-001", auth);
    expect(inUse.status).toBe(409);
  });

  it("needs a token", async () => {
    const { handle } = setup();
    expect((await call(handle, "POST", "/sites", { body: newSite() })).status).toBe(401);
  });
});

describe("health endpoint", () => {
  it("is public and reports 200 when MongoDB and MQTT are up", async () => {
    const { handle } = setup();
    const response = await call(handle, "GET", "/health");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "ok", mongo: "up", mqtt: "connected" });
  });

  it("reports 503 when MongoDB is down", async () => {
    const { handle } = setup({ health: { mongo: false, mqtt: true } });
    const response = await call(handle, "GET", "/health");
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ status: "degraded", mongo: "down", mqtt: "connected" });
  });
});

describe("home page", () => {
  it("is public and explains the service instead of asking for a sign-in", async () => {
    const { handle } = setup({ devLogin: true });
    const response = await call(handle, "GET", "/");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    const page = String(response.body);
    expect(page).toContain("Unimation");
    expect(page).toContain('href="/health"');
    expect(page).toContain("/auth/dev-login");
  });

  it("leaves out the dev-login hint when dev login is off", async () => {
    const { handle } = setup({ devLogin: false });
    const response = await call(handle, "GET", "/");
    expect(response.status).toBe(200);
    expect(String(response.body)).not.toContain("/auth/dev-login");
  });

  it("still asks for a token on every data route", async () => {
    const { handle } = setup();
    expect((await call(handle, "GET", "/sites")).status).toBe(401);
  });
});

describe("alert status endpoint", () => {
  const manager = { tenantId: "tenant-001", role: "site_manager", siteIds: ["site-001"] };
  const patch = (handle: ReturnType<typeof setup>["handle"], id: string, body: unknown, who: Record<string, unknown> = adminClaims) =>
    token(who).then((jwt) => call(handle, "PATCH", `/alerts/${id}`, { token: jwt, body }));

  it("acknowledges and then resolves an alert, recording when", async () => {
    const { store, handle } = setup();
    store.seedAlert(buildAlert("alert-1"));
    const acknowledged = await patch(handle, "alert-1", { status: "acknowledged" });
    expect(acknowledged.status).toBe(200);
    expect(acknowledged.body).toMatchObject({ id: "alert-1", status: "acknowledged" });
    expect((acknowledged.body as { acknowledgedAt: string }).acknowledgedAt).toMatch(/^\d{4}-/);
    const resolved = await patch(handle, "alert-1", { status: "resolved" });
    expect(resolved.body).toMatchObject({ status: "resolved" });
    expect((resolved.body as { resolvedAt: string }).resolvedAt).toMatch(/^\d{4}-/);
    expect((await call(handle, "GET", "/notifications", { token: await token(adminClaims) })).body).toMatchObject({ count: 0 });
  });

  it("lets a site manager change alerts of their own site only", async () => {
    const { store, handle } = setup();
    store.seedAlert(buildAlert("mine"));
    store.seedAlert(buildAlert("other", { siteId: "site-002" }));
    expect((await patch(handle, "mine", { status: "resolved" }, manager)).status).toBe(200);
    expect((await patch(handle, "other", { status: "resolved" }, manager)).status).toBe(404);
  });

  it("answers 404 for another company's alert, 400 for a bad status and 401 without a token", async () => {
    const { store, handle } = setup();
    store.seedAlert(buildAlert("secret", { tenantId: "tenant-002", siteId: "site-003" }));
    store.seedAlert(buildAlert("alert-1"));
    expect((await patch(handle, "secret", { status: "resolved" })).status).toBe(404);
    expect((await patch(handle, "alert-1", { status: "open" })).status).toBe(400);
    expect((await patch(handle, "alert-1", {})).status).toBe(400);
    expect((await call(handle, "PATCH", "/alerts/alert-1", { body: { status: "resolved" } })).status).toBe(401);
  });
});
