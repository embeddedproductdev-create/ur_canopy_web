import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { CommandResponder } from "../../simulator/src/commands.js";
import { config } from "../../simulator/src/config.js";
import { createFleet } from "../../simulator/src/fleet.js";
import { createHandler, type HttpResponse } from "./http.js";
import { MemoryMeterStore } from "./memory-store.js";
import { createMeterService } from "./meter-service.js";

const SECRET = "test-dev-secret-test-dev-secret-1234";
const fleet = createFleet(10);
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

function setup(options: { devLogin?: boolean; timeoutMeterIds?: ReadonlySet<string>; timeoutMs?: number } = {}) {
  const store = new MemoryMeterStore();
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
      SlaveAddr: Number(meter.SlaveAddr),
      label: "Sample",
      registerTemplate: meter.registerTemplate,
      enabled: true,
    });
  }
  config.commandResponder.minimumLatencyMs = 0;
  config.commandResponder.maximumLatencyMs = 0;
  const responder = new CommandResponder({
    meters: fleet.meters,
    random: () => 1,
    wait: async () => undefined,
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
    listSites: async (claims) => [{ id: "site-001", tenantId: claims.tenantId, name: "Sample site" }],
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
  return handle({
    method,
    path,
    headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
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

  it("lists sites for the caller", async () => {
    const { handle } = setup();
    const response = await call(handle, "GET", "/sites", { token: await token(adminClaims) });
    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ id: "site-001", tenantId: "tenant-001", name: "Sample site" }]);
  });
});
