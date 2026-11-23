import { describe, expect, it } from "vitest";
import { createAcService } from "./ac-service.js";
import { ApiError } from "./meter-service.js";
import { MemoryMeterStore } from "./memory-store.js";
import type { Claims } from "./types.js";

const NOW = new Date("2026-11-23T06:30:00.000Z");

const platform: Claims = { tenantId: "tenant-001", role: "platform_admin", siteIds: [] };
const admin: Claims = { tenantId: "tenant-001", role: "company_admin", siteIds: ["site-001", "site-002"] };
const manager: Claims = { tenantId: "tenant-001", role: "site_manager", siteIds: ["site-001"] };
const viewer: Claims = { tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] };

function setup() {
  const store = new MemoryMeterStore();
  store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
  store.seedSite({ id: "site-002", tenantId: "tenant-001", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" });
  store.seedSite({ id: "site-003", tenantId: "tenant-002", name: "Other Tenant", state: "Karnataka", city: "Bengaluru", zone: "South" });
  store.seedGateway({ tenantId: "tenant-001", siteId: "site-001", GwySerNo: "GWY00013" });
  store.seedGateway({ tenantId: "tenant-001", siteId: "site-002", GwySerNo: "GWY00014" });
  store.seedGateway({ tenantId: "tenant-002", siteId: "site-003", GwySerNo: "GWY00099" });
  return { store, service: createAcService({ store, now: () => NOW }) };
}

const body = (overrides: Record<string, unknown> = {}) => ({
  name: "Meeting room AC",
  siteId: "site-001",
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  SlaveAddr: 3,
  location: { label: "Pune HQ, 2nd floor", lat: 18.5204, lng: 73.8567 },
  ...overrides,
});

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("Expected the call to be rejected with an ApiError.");
}

describe("registering an AC unit", () => {
  it("saves the unit with its site name, location and no state yet", async () => {
    const { service } = setup();
    const unit = await service.create(admin, body());
    expect(unit).toEqual({
      id: "ac-GWY00013-NODE00001-3",
      name: "Meeting room AC",
      siteId: "site-001",
      siteName: "Sample Office",
      gatewaySerial: "GWY00013",
      nodeSerial: "NODE00001",
      slaveAddress: 3,
      location: { label: "Pune HQ, 2nd floor", lat: 18.5204, lng: 73.8567 },
      online: false,
      lastSeenAt: null,
      state: null,
    });
    expect(await service.list(admin)).toEqual([unit]);
  });

  it("accepts a location without coordinates", async () => {
    const { service } = setup();
    const unit = await service.create(admin, body({ location: { label: "Pune HQ" } }));
    expect(unit.location).toEqual({ label: "Pune HQ", lat: null, lng: null });
  });

  it.each([
    ["a missing name", { name: "" }, "name"],
    ["a name over 60 characters", { name: "x".repeat(61) }, "name"],
    ["a slave address of 0", { SlaveAddr: 0 }, "SlaveAddr"],
    ["a slave address over 247", { SlaveAddr: 248 }, "SlaveAddr"],
    ["a fractional slave address", { SlaveAddr: 1.5 }, "SlaveAddr"],
    ["a missing gateway", { GwySerNo: "" }, "GwySerNo"],
    ["a missing node", { NodeSerNo: " " }, "NodeSerNo"],
    ["a missing location label", { location: { label: "" } }, "location"],
    ["a location label over 120 characters", { location: { label: "y".repeat(121) } }, "location"],
    ["a latitude without a longitude", { location: { label: "A", lat: 10 } }, "location"],
    ["a latitude above 90", { location: { label: "A", lat: 91, lng: 10 } }, "latitude"],
    ["a longitude below -180", { location: { label: "A", lat: 10, lng: -181 } }, "longitude"],
  ])("rejects %s with a 400 that names the field", async (_label, overrides, field) => {
    const { service } = setup();
    const error = await rejection(service.create(admin, body(overrides)));
    expect(error.status).toBe(400);
    expect(error.message.toLowerCase()).toContain(field.toLowerCase());
  });

  it("rejects a body that is not an object", async () => {
    const { service } = setup();
    expect((await rejection(service.create(admin, "nope"))).status).toBe(400);
  });

  it("only lets platform and company admins register units", async () => {
    const { service } = setup();
    for (const claims of [manager, viewer]) {
      expect((await rejection(service.create(claims, body()))).status).toBe(403);
    }
    await expect(service.create(platform, body())).resolves.toMatchObject({ id: "ac-GWY00013-NODE00001-3" });
  });

  it("refuses a site the caller cannot see, including another company's site", async () => {
    const { service } = setup();
    for (const siteId of ["site-003", "site-404"]) {
      const error = await rejection(service.create(admin, body({ siteId })));
      expect(error.status).toBe(400);
      expect(error.message).toContain("site");
    }
  });

  it("refuses a gateway that is not registered to the company", async () => {
    const { service } = setup();
    const error = await rejection(service.create(admin, body({ GwySerNo: "GWY00099" })));
    expect(error.status).toBe(400);
    expect(error.message).toContain("Gateway");
  });

  it("refuses a gateway that belongs to a different site than the one chosen", async () => {
    const { service } = setup();
    const error = await rejection(service.create(admin, body({ siteId: "site-001", GwySerNo: "GWY00014" })));
    expect(error.status).toBe(400);
    expect(error.message).toContain("different site");
  });

  it("answers 409 when the same gateway, node and slave address is already registered", async () => {
    const { service } = setup();
    await service.create(admin, body());
    const error = await rejection(service.create(admin, body({ name: "Another" })));
    expect(error.status).toBe(409);
  });

  it("gives a removed unit's slot back: registering it again re-activates it with the new details", async () => {
    const { service } = setup();
    await service.create(admin, body());
    await service.remove(admin, "ac-GWY00013-NODE00001-3");
    const again = await service.create(admin, body({ name: "Renamed", location: { label: "New spot" } }));
    expect(again).toMatchObject({ id: "ac-GWY00013-NODE00001-3", name: "Renamed", location: { label: "New spot" } });
    expect(await service.list(admin)).toHaveLength(1);
  });
});

describe("listing and reading AC units", () => {
  async function withUnits() {
    const ctx = setup();
    await ctx.service.create(admin, body());
    await ctx.service.create(admin, body({ name: "Mall AC", siteId: "site-002", GwySerNo: "GWY00014", NodeSerNo: "NODE00002", SlaveAddr: 1 }));
    return ctx;
  }

  it("shows admins every unit in their company, newest-first by name order of creation", async () => {
    const { service } = await withUnits();
    expect((await service.list(admin)).map((unit) => unit.name)).toEqual(["Meeting room AC", "Mall AC"]);
  });

  it("shows managers and viewers only the units of their own sites", async () => {
    const { service } = await withUnits();
    for (const claims of [manager, viewer]) {
      expect((await service.list(claims)).map((unit) => unit.siteId)).toEqual(["site-001"]);
    }
  });

  it("never shows another company's units", async () => {
    const { service, store } = await withUnits();
    store.seedAcUnit({
      acId: "ac-other",
      tenantId: "tenant-002",
      siteId: "site-003",
      name: "Hidden",
      GwySerNo: "GWY00099",
      NodeSerNo: "N",
      SlaveAddr: 1,
      location: { label: "x", lat: null, lng: null },
      enabled: true,
      state: null,
      lastSeenAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect((await service.list(admin)).map((unit) => unit.id)).not.toContain("ac-other");
  });

  it("reads one unit, and hides units outside the caller's sites as not found", async () => {
    const { service } = await withUnits();
    expect((await service.get(viewer, "ac-GWY00013-NODE00001-3")).name).toBe("Meeting room AC");
    expect((await rejection(service.get(viewer, "ac-GWY00014-NODE00002-1"))).status).toBe(404);
    expect((await rejection(service.get(admin, "ac-missing"))).status).toBe(404);
  });
});

describe("the state an AC unit reports", () => {
  const reported = {
    Power: "ON",
    Mode: "COOL",
    SetTemperature: 23,
    RoomTemperature: 26.5,
    FanSpeed: "AUTO",
    AmbientTemperature: 28.5,
  };

  async function reporting(lastSeenAt: Date, state: Record<string, unknown> = reported) {
    const { service, store } = setup();
    await service.create(admin, body());
    store.recordAcState("tenant-001", "ac-GWY00013-NODE00001-3", state, lastSeenAt);
    return service;
  }

  it("shows the latest state and counts the unit as online when it was heard from recently", async () => {
    const service = await reporting(new Date(NOW.getTime() - 60_000));
    const [unit] = await service.list(admin);
    expect(unit?.online).toBe(true);
    expect(unit?.lastSeenAt).toBe("2026-11-23T06:29:00.000Z");
    expect(unit?.state).toEqual({
      power: "ON",
      mode: "COOL",
      setTemperature: 23,
      roomTemperature: 26.5,
      fanSpeed: "AUTO",
      ambientTemperature: 28.5,
    });
  });

  it("counts a unit as offline after three silent minutes, but keeps its last state", async () => {
    const service = await reporting(new Date(NOW.getTime() - 4 * 60_000));
    const [unit] = await service.list(admin);
    expect(unit?.online).toBe(false);
    expect(unit?.state?.power).toBe("ON");
  });

  it("turns values of the wrong type into null instead of passing them on", async () => {
    const service = await reporting(NOW, { Power: 1, SetTemperature: "hot", Mode: "HEAT" });
    const [unit] = await service.list(admin);
    expect(unit?.state).toEqual({
      power: null,
      mode: "HEAT",
      setTemperature: null,
      roomTemperature: null,
      fanSpeed: null,
      ambientTemperature: null,
    });
  });
});

describe("changing and removing an AC unit", () => {
  it("renames a unit and moves its location without touching its identity", async () => {
    const { service } = setup();
    await service.create(admin, body());
    const updated = await service.update(admin, "ac-GWY00013-NODE00001-3", {
      name: "Boardroom AC",
      location: { label: "Pune HQ, 3rd floor", lat: 18.53, lng: 73.86 },
    });
    expect(updated).toMatchObject({
      id: "ac-GWY00013-NODE00001-3",
      name: "Boardroom AC",
      gatewaySerial: "GWY00013",
      slaveAddress: 3,
      location: { label: "Pune HQ, 3rd floor", lat: 18.53, lng: 73.86 },
    });
  });

  it("validates an update the same way as a registration", async () => {
    const { service } = setup();
    await service.create(admin, body());
    const error = await rejection(service.update(admin, "ac-GWY00013-NODE00001-3", { name: "", location: { label: "A" } }));
    expect(error.status).toBe(400);
  });

  it("only lets admins update or remove, and answers 404 for unknown units", async () => {
    const { service } = setup();
    await service.create(admin, body());
    const change = { name: "X", location: { label: "Y" } };
    expect((await rejection(service.update(manager, "ac-GWY00013-NODE00001-3", change))).status).toBe(403);
    expect((await rejection(service.remove(viewer, "ac-GWY00013-NODE00001-3"))).status).toBe(403);
    expect((await rejection(service.update(admin, "ac-missing", change))).status).toBe(404);
    expect((await rejection(service.remove(admin, "ac-missing"))).status).toBe(404);
  });

  it("removes a unit from the list but keeps its record", async () => {
    const { service, store } = setup();
    await service.create(admin, body());
    await service.remove(admin, "ac-GWY00013-NODE00001-3");
    expect(await service.list(admin)).toEqual([]);
    expect(store.acUnits.get("ac-GWY00013-NODE00001-3")?.enabled).toBe(false);
  });
});
