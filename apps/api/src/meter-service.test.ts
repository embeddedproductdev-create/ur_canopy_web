import { describe, expect, it } from "vitest";
import { validatePacket, type EnergyMeterAckPacket } from "@energy/contracts";
import { CommandResponder } from "../../simulator/src/commands.js";
import { config } from "../../simulator/src/config.js";
import { createFleet, type SimulatorMeter } from "../../simulator/src/fleet.js";
import { MemoryMeterStore } from "./memory-store.js";
import { ApiError, createMeterService } from "./meter-service.js";
import type { Claims } from "./types.js";

const fleet = createFleet(10);
const admin1: Claims = {
  tenantId: "tenant-001",
  role: "company_admin",
  siteIds: ["site-001", "site-002"],
};
const admin2: Claims = { tenantId: "tenant-002", role: "company_admin", siteIds: ["site-003"] };
const registers = [
  { ParamIdx: 1, Available: 1, ModbusAddr: 0, DataType: "float32" },
  { ParamIdx: 2, Available: 1, ModbusAddr: 2, DataType: "float32" },
];

function newMeter(overrides: Record<string, unknown> = {}) {
  return {
    GwySerNo: "GWY00013",
    NodeSerNo: "NODE-NEW",
    SlaveAddr: 9,
    Label: "New meter",
    RegCount: 2,
    RegisterMap: registers,
    ...overrides,
  };
}

interface HarnessOptions {
  timeoutMeterIds?: ReadonlySet<string>;
  deviceMeters?: readonly SimulatorMeter[];
  deviceLatencyMs?: number;
  timeoutMs?: number;
  retries?: number;
}

function harness(options: HarnessOptions = {}) {
  const store = new MemoryMeterStore();
  store.seedGateway({ tenantId: "tenant-001", siteId: "site-001", GwySerNo: "GWY00013" });
  store.seedGateway({ tenantId: "tenant-001", siteId: "site-002", GwySerNo: "GWY00014" });
  store.seedGateway({ tenantId: "tenant-002", siteId: "site-003", GwySerNo: "GWY00015" });
  for (const meter of fleet.meters) {
    store.seedMeter({
      meterId: meter.meterId,
      tenantId: meter.tenantId,
      siteId: meter.siteId,
      GwySerNo: meter.GwySerNo,
      NodeSerNo: meter.NodeSerNo,
      SlaveAddr: Number(meter.SlaveAddr),
      label: `Sample ${meter.meterId.slice(-5)}`,
      registerTemplate: meter.registerTemplate,
      enabled: true,
    });
  }
  const published: Array<{ topic: string; packet: Record<string, unknown> }> = [];
  const responder = new CommandResponder({
    meters: options.deviceMeters ?? fleet.meters,
    random: () => 1,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...(options.timeoutMeterIds ? { timeoutMeterIds: options.timeoutMeterIds } : {}),
    publish: async (_topic, body) => {
      const ack = JSON.parse(body) as EnergyMeterAckPacket;
      expect(validatePacket(ack).valid).toBe(true);
      store.applyAck(ack);
    },
  });
  // Pin the responder latency for deterministic concurrency tests.
  const latency = options.deviceLatencyMs ?? 0;
  config.commandResponder.minimumLatencyMs = latency;
  config.commandResponder.maximumLatencyMs = latency;
  const service = createMeterService({
    store,
    watcher: store,
    bus: {
      publish: async (topic, payload) => {
        published.push({ topic, packet: JSON.parse(payload) as Record<string, unknown> });
        await responder.handle(topic, Buffer.from(payload));
      },
    },
    timeoutMs: options.timeoutMs ?? 1000,
    retries: options.retries ?? 0,
  });
  return { store, service, published };
}

async function expectApiError(promise: Promise<unknown>, status: number) {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(status);
  return error as ApiError;
}

describe("meter command flow against the simulator responder", () => {
  it("ADD succeeds: publishes a 151, stores the meter, marks configStatus ok", async () => {
    const { service, store, published } = harness();
    const result = await service.submit(admin1, "ADD", { body: newMeter() });

    expect(result.status).toBe("success");
    expect(published[0]?.topic).toBe("GWY00013/command");
    expect(published[0]?.packet).toMatchObject({
      JsonPacketID: 151,
      Action: "ADD",
      Label: "New meter",
      RegCount: 2,
      MsgSeqNo: 0,
    });
    const meter = result.meter;
    expect(meter).toMatchObject({ label: "New meter", enabled: true, configStatus: "ok", siteId: "site-001" });
    expect(store.meters.get(meter!.meterId)?.registerTemplate).toEqual(registers);
    expect(result.command.status).toBe("acknowledged");
  });

  it("UPDATE succeeds and applies the new label and register map; body identity is ignored", async () => {
    const { service, store } = harness();
    const target = fleet.meters[0]!;
    const result = await service.submit(admin1, "UPDATE", {
      meterId: target.meterId,
      body: newMeter({ NodeSerNo: "IGNORED", SlaveAddr: 77, Label: "Renamed" }),
    });
    expect(result.status).toBe("success");
    const stored = store.meters.get(target.meterId)!;
    expect(stored.label).toBe("Renamed");
    expect(stored.registerTemplate).toEqual(registers);
    expect(stored.NodeSerNo).toBe(target.NodeSerNo);
  });

  it("REMOVE succeeds: meter becomes inactive, history is kept, stored label is sent", async () => {
    const { service, store, published } = harness();
    const target = fleet.meters[1]!;
    const result = await service.submit(admin1, "REMOVE", { meterId: target.meterId });
    expect(result.status).toBe("success");
    expect(published[0]?.packet).toMatchObject({ Action: "REMOVE", Label: `Sample ${target.meterId.slice(-5)}` });
    expect(store.meters.get(target.meterId)).toMatchObject({ enabled: false, configStatus: "ok" });
    const history = await service.listCommands(admin1, target.meterId);
    expect(history).toHaveLength(1);
    expect(history[0]?.Action).toBe("REMOVE");
  });

  it("ADD on an existing slave fails with a clear message and keeps the config", async () => {
    const { service, store } = harness();
    const target = fleet.meters[0]!;
    const before = structuredClone(store.meters.get(target.meterId));
    const result = await service.submit(admin1, "ADD", {
      body: newMeter({ NodeSerNo: target.NodeSerNo, SlaveAddr: Number(target.SlaveAddr) }),
    });
    expect(result.status).toBe("error");
    expect(result.message).toMatch(/already exists/i);
    expect(result.command).toMatchObject({
      status: "failed",
      errorSource: "NODE",
      errorCode: "MODBUS_DEVICE_ALREADY_EXISTS",
    });
    expect(store.meters.get(target.meterId)).toEqual(before);
  });

  it("UPDATE on a missing device fails and keeps the previous config", async () => {
    const { service, store } = harness();
    store.seedMeter({
      meterId: "meter-ghost",
      tenantId: "tenant-001",
      siteId: "site-001",
      GwySerNo: "GWY00013",
      NodeSerNo: "NODE-GHOST",
      SlaveAddr: 3,
      label: "Ghost",
      registerTemplate: registers,
      enabled: true,
    });
    const result = await service.submit(admin1, "UPDATE", {
      meterId: "meter-ghost",
      body: newMeter({ Label: "Changed" }),
    });
    expect(result.status).toBe("error");
    expect(result.message).toMatch(/not found/i);
    expect(store.meters.get("meter-ghost")?.label).toBe("Ghost");
  });

  it("reports a full gateway registry", async () => {
    const template = fleet.meters[0]!;
    const full = Array.from({ length: config.commandResponder.maxDevicesPerGateway }, (_, index) => ({
      ...template,
      meterId: `capacity-${index}`,
      NodeSerNo: `CAP${index}`,
      SlaveAddr: 1,
    }));
    const { service } = harness({ deviceMeters: full });
    const result = await service.submit(admin1, "ADD", { body: newMeter() });
    expect(result.status).toBe("error");
    expect(result.command.errorSource).toBe("GATEWAY");
    expect(result.message).toMatch(/full/i);
  });

  it("rejects a missing label with 400 before anything is published", async () => {
    const { service, published } = harness();
    const error = await expectApiError(service.submit(admin1, "ADD", { body: newMeter({ Label: "  " }) }), 400);
    expect(error.message).toMatch(/Label/);
    expect(published).toHaveLength(0);
  });

  it("times out when the node never replies and leaves the config unchanged", async () => {
    const target = fleet.meters[2]!;
    const { service, store } = harness({ timeoutMeterIds: new Set([target.meterId]), timeoutMs: 40 });
    const result = await service.submit(admin1, "UPDATE", {
      meterId: target.meterId,
      body: newMeter({ Label: "Never applied" }),
    });
    expect(result.status).toBe("timeout");
    expect(result.message).toMatch(/timed out/i);
    expect(result.command.status).toBe("timeout");
    expect(store.meters.get(target.meterId)?.label).not.toBe("Never applied");
    // the pending slot is released so a new command is accepted
    const retry = await service.submit(admin1, "UPDATE", {
      meterId: target.meterId,
      body: newMeter({ Label: "Second try" }),
    });
    expect(retry.status).toBe("timeout");
  });

  it("re-publishes the same MsgSeqNo when retries are configured", async () => {
    const target = fleet.meters[2]!;
    const { service, published } = harness({
      timeoutMeterIds: new Set([target.meterId]),
      timeoutMs: 30,
      retries: 1,
    });
    const result = await service.submit(admin1, "UPDATE", { meterId: target.meterId, body: newMeter() });
    expect(result.status).toBe("timeout");
    expect(published).toHaveLength(2);
    expect(published[0]?.packet.MsgSeqNo).toBe(published[1]?.packet.MsgSeqNo);
  });

  it("allows only one of two concurrent writes to the same meter (409 for the other)", async () => {
    const { service } = harness({ deviceLatencyMs: 30 });
    const target = fleet.meters[3]!;
    const settled = await Promise.allSettled([
      service.submit(admin1, "UPDATE", { meterId: target.meterId, body: newMeter({ Label: "A" }) }),
      service.submit(admin1, "UPDATE", { meterId: target.meterId, body: newMeter({ Label: "B" }) }),
    ]);
    const fulfilled = settled.filter((entry) => entry.status === "fulfilled");
    const rejected = settled.filter((entry): entry is PromiseRejectedResult => entry.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ApiError);
    expect((rejected[0]?.reason as ApiError).status).toBe(409);
  });

  it("allocates MsgSeqNo per gateway", async () => {
    const { service, published } = harness();
    await service.submit(admin1, "ADD", { body: newMeter({ NodeSerNo: "N1", SlaveAddr: 10 }) });
    await service.submit(admin1, "ADD", { body: newMeter({ NodeSerNo: "N2", SlaveAddr: 11 }) });
    await service.submit(admin1, "ADD", { body: newMeter({ GwySerNo: "GWY00014", NodeSerNo: "N3", SlaveAddr: 12 }) });
    expect(published.map((entry) => entry.packet.MsgSeqNo)).toEqual([0, 1, 0]);
  });
});

describe("tenant and role scoping", () => {
  it("returns 404 for another tenant meter on every endpoint", async () => {
    const { service } = harness();
    const target = fleet.meters[0]!;
    await expectApiError(service.getMeter(admin2, target.meterId), 404);
    await expectApiError(service.listCommands(admin2, target.meterId), 404);
    await expectApiError(service.submit(admin2, "UPDATE", { meterId: target.meterId, body: newMeter() }), 404);
    await expectApiError(service.submit(admin2, "REMOVE", { meterId: target.meterId }), 404);
  });

  it("lists only the caller tenant", async () => {
    const { service } = harness();
    const tenant1 = await service.listMeters(admin1);
    const tenant2 = await service.listMeters(admin2);
    expect(tenant1.every((meter) => meter.tenantId === "tenant-001")).toBe(true);
    expect(tenant1).toHaveLength(8);
    expect(tenant2).toHaveLength(2);
  });

  it("rejects a gateway or node that belongs to another tenant", async () => {
    const { service, published } = harness();
    await expectApiError(service.submit(admin2, "ADD", { body: newMeter({ GwySerNo: "GWY00013" }) }), 400);
    await expectApiError(
      service.submit(admin2, "ADD", {
        body: newMeter({ GwySerNo: "GWY00015", NodeSerNo: fleet.meters[0]!.NodeSerNo }),
      }),
      400,
    );
    expect(published).toHaveLength(0);
  });

  it("forbids writes for viewers and for site managers outside their sites", async () => {
    const { service } = harness();
    const viewer: Claims = { ...admin1, role: "viewer" };
    const manager: Claims = { ...admin1, role: "site_manager", siteIds: ["site-002"] };
    await expectApiError(service.submit(viewer, "ADD", { body: newMeter() }), 403);
    await expectApiError(service.submit(manager, "ADD", { body: newMeter() }), 403); // GWY00013 is site-001
    await expectApiError(service.submit(manager, "REMOVE", { meterId: fleet.meters[0]!.meterId }), 404);
    expect((await service.listMeters(manager)).every((meter) => meter.siteId === "site-002")).toBe(true);
  });
});
