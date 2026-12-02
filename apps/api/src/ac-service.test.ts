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

const NO_DETAILS = {
  make: null,
  type: null,
  tonnage: null,
  deviceType: null,
  hazardMinTemp: null,
  hazardMaxTemp: null,
  tempLock: false,
  filterCleaningDate: null,
  filterCleaningIntervalDays: null,
};

const FULL_DETAILS = {
  make: "Samsung",
  type: "Ductable",
  tonnage: 1.5,
  deviceType: "Device 1",
  hazardMinTemp: 16,
  hazardMaxTemp: 32,
  tempLock: true,
  filterCleaningDate: "2026-11-01",
  filterCleaningIntervalDays: 45,
};

const body = (overrides: Record<string, unknown> = {}) => ({
  name: "Meeting room AC",
  siteId: "site-001",
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  SlaveAddr: 3,
  location: { label: "Pune HQ, 2nd floor", lat: 18.5204, lng: 73.8567 },
  ...overrides,
});

describe("registering an AC without a slave address (the Figma form picks a Serial No instead)", () => {
  it("accepts a registration that has no SlaveAddr and stores 1", async () => {
    const { service } = setup();
    const { SlaveAddr: _omitted, ...withoutSlave } = body();
    const view = await service.create(admin, withoutSlave);
    expect(view.id).toBe("ac-GWY00013-NODE00001-1");
    expect(view.slaveAddress).toBe(1);
  });
});

describe("an AC attached to the gateway itself (the node serial is optional, firmware answer F3)", () => {
  const gatewayAc = (overrides: Record<string, unknown> = {}) => {
    const { NodeSerNo: _omitted, SlaveAddr: _slave, ...rest } = body({ name: "Lobby AC", ...overrides });
    return rest;
  };

  it("registers without a node serial: no node in the id, nodeSerial null, slave address 1", async () => {
    const { service } = setup();
    const view = await service.create(admin, gatewayAc());
    expect(view).toMatchObject({ id: "ac-GWY00013-1", gatewaySerial: "GWY00013", nodeSerial: null, slaveAddress: 1 });
    expect((await service.list(admin)).map((unit) => unit.nodeSerial)).toEqual([null]);
  });

  it("treats an explicit null node serial like a missing one, but still refuses a blank text", async () => {
    const { service } = setup();
    await expect(service.create(admin, { ...gatewayAc(), NodeSerNo: null })).resolves.toMatchObject({ nodeSerial: null });
    const { service: other } = setup();
    expect((await rejection(other.create(admin, { ...gatewayAc(), NodeSerNo: "  " }))).message).toContain("NodeSerNo");
  });

  it("allows only one AC on the gateway itself per slave address (409)", async () => {
    const { service } = setup();
    await service.create(admin, gatewayAc());
    expect((await rejection(service.create(admin, gatewayAc({ name: "Second" })))).status).toBe(409);
    await expect(service.create(admin, gatewayAc({ name: "Other gateway", siteId: "site-002", GwySerNo: "GWY00014" }))).resolves.toMatchObject({ id: "ac-GWY00014-1" });
  });

  it("offers 'the gateway itself' for each gateway of the caller's sites, until an AC uses it", async () => {
    const { service } = setup();
    const offered = async (claims: Claims) =>
      (await service.availableNodes(claims)).filter((option) => option.NodeSerNo === null).map((option) => option.GwySerNo + "/" + option.NodeType + "/" + option.siteName);
    expect(await offered(admin)).toEqual(["GWY00013/0/Sample Office", "GWY00014/0/Sample Mall"]);
    await service.create(admin, gatewayAc());
    expect(await offered(admin)).toEqual(["GWY00014/0/Sample Mall"]);
  });
});

describe("AC nodes offered in the Serial No dropdown", () => {
  function withNodes() {
    const { store, service } = setup();
    const node = (overrides: Record<string, unknown>) =>
      store.seedAcNode({
        tenantId: "tenant-001",
        siteId: "site-001",
        GwySerNo: "GWY00013",
        NodeSerNo: "NODE00001",
        ElementAddr: 5,
        NodeType: 0,
        provisioned: true,
        ...overrides,
      });
    node({});
    node({ NodeSerNo: "NODE00002", ElementAddr: 7 });
    node({ NodeSerNo: "NODE00003", provisioned: false });
    node({ NodeSerNo: "METER-NODE", NodeType: 1 });
    node({ NodeSerNo: "NODE00004", siteId: "site-002", GwySerNo: "GWY00014", ElementAddr: 9 });
    node({ NodeSerNo: "FOREIGN", tenantId: "tenant-002", siteId: "site-003", GwySerNo: "GWY00099" });
    return { store, service };
  }

  it("lists provisioned IR AC nodes and RS485 nodes (for Suman controllers), not other companies, with type and address", async () => {
    const { service } = withNodes();
    const options = (await service.availableNodes(admin)).filter((option) => option.NodeSerNo !== null);
    expect(options.map((option) => option.NodeSerNo)).toEqual(["METER-NODE", "NODE00001", "NODE00002", "NODE00004"]);
    expect(options.find((option) => option.NodeSerNo === "NODE00001")).toEqual({
      GwySerNo: "GWY00013",
      NodeSerNo: "NODE00001",
      ElementAddr: 5,
      NodeType: 0,
      siteId: "site-001",
      siteName: "Sample Office",
    });
    expect(options.find((option) => option.NodeSerNo === "METER-NODE")?.NodeType).toBe(1);
  });

  it("stops offering an IR AC node once an enabled AC uses it", async () => {
    const { service } = withNodes();
    await service.create(admin, body({ NodeSerNo: "NODE00001" }));
    const options = (await service.availableNodes(admin)).filter((option) => option.NodeSerNo !== null);
    expect(options.map((option) => option.NodeSerNo)).toEqual(["METER-NODE", "NODE00002", "NODE00004"]);
  });

  it("keeps offering an RS485 node after a controller is registered on it: several devices share one node (slave addresses)", async () => {
    const { service } = withNodes();
    await service.create(admin, body({ NodeSerNo: "METER-NODE", SlaveAddr: 2 }));
    const options = await service.availableNodes(admin);
    expect(options.map((option) => option.NodeSerNo)).toContain("METER-NODE");
  });

  it("is only for the roles that may register ACs: site managers and viewers are refused", async () => {
    const { service } = withNodes();
    for (const claims of [manager, viewer]) {
      expect((await rejection(service.availableNodes(claims))).status).toBe(403);
    }
  });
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
      details: NO_DETAILS,
      filterCleaning: { intervalDays: 30, nextDue: null, status: null, daysUntilDue: null, daysLate: 0 },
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
    Power: 1,
    Mode: "Cool",
    Temperature: 23,
    "AmbientTemperature(Analog)": 26.5,
    FanSpeed: 0,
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
      mode: "Cool",
      setTemperature: 23,
      roomTemperature: 26.5,
      fanSpeed: "0",
      ambientTemperature: 26.5,
    });
  });

  it("still counts a unit as online after five silent minutes (it sends a heartbeat every five minutes)", async () => {
    const service = await reporting(new Date(NOW.getTime() - 5 * 60_000));
    const [unit] = await service.list(admin);
    expect(unit?.online).toBe(true);
  });

  it("counts a unit as offline after six silent minutes, but keeps its last state", async () => {
    const service = await reporting(new Date(NOW.getTime() - 7 * 60_000));
    const [unit] = await service.list(admin);
    expect(unit?.online).toBe(false);
    expect(unit?.state?.power).toBe("ON");
  });

  it("turns values of the wrong type into null instead of passing them on", async () => {
    const service = await reporting(NOW, { Power: 2, Temperature: "hot", Mode: "HEAT" });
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

describe("AC unit details", () => {
  it("keeps the make, type, tonnage, device type, hazard temperatures, temp lock and filter cleaning date", async () => {
    const { service } = setup();
    const unit = await service.create(admin, body({ details: FULL_DETAILS }));
    expect(unit.details).toEqual(FULL_DETAILS);
    expect((await service.list(admin))[0]?.details).toEqual(FULL_DETAILS);
  });

  it("treats every detail as optional and fills the missing ones with defaults", async () => {
    const { service } = setup();
    const unit = await service.create(admin, body({ details: { make: "Daikin" } }));
    expect(unit.details).toEqual({ ...NO_DETAILS, make: "Daikin" });
  });

  it.each([
    ["a make over 60 characters", { make: "m".repeat(61) }, "make"],
    ["an unknown AC type", { type: "Portable" }, "type"],
    ["a tonnage of 0", { tonnage: 0 }, "tonnage"],
    ["a tonnage over 100", { tonnage: 101 }, "tonnage"],
    ["a device type over 60 characters", { deviceType: "d".repeat(61) }, "deviceType"],
    ["a hazard minimum below 10", { hazardMinTemp: 9 }, "hazardMinTemp"],
    ["a hazard maximum above 40", { hazardMaxTemp: 41 }, "hazardMaxTemp"],
    ["a hazard minimum that is not below the maximum", { hazardMinTemp: 30, hazardMaxTemp: 30 }, "hazard"],
    ["a temp lock that is not true or false", { tempLock: "yes" }, "tempLock"],
    ["a filter cleaning date that is not a date", { filterCleaningDate: "2026-13-40" }, "filterCleaningDate"],
    ["a filter cleaning date in the future", { filterCleaningDate: "2026-12-01" }, "filterCleaningDate"],
  ])("rejects %s", async (_label, details, field) => {
    const { service } = setup();
    const error = await rejection(service.create(admin, body({ details })));
    expect(error.status).toBe(400);
    expect(error.message).toContain(field);
  });

  it("changes the details together with the name and location, and leaves them alone when not sent", async () => {
    const { service } = setup();
    const created = await service.create(admin, body({ details: FULL_DETAILS }));
    const renamed = await service.update(admin, created.id, { name: "Boardroom AC", location: { label: "3rd floor" } });
    expect(renamed.details).toEqual(FULL_DETAILS);
    const changed = await service.update(admin, created.id, {
      name: "Boardroom AC",
      location: { label: "3rd floor" },
      details: { ...FULL_DETAILS, make: "Voltas", tempLock: false },
    });
    expect(changed.details).toEqual({ ...FULL_DETAILS, make: "Voltas", tempLock: false });
  });
});

describe("filter cleaning schedule (client answer C1)", () => {
  async function withUnit(details: Record<string, unknown> = { filterCleaningDate: "2026-11-01" }) {
    const ctx = setup();
    const unit = await ctx.service.create(admin, body({ details }));
    return { ...ctx, unit };
  }

  it("shows the next due date and the status from the last cleaning and the default interval of 30 days", async () => {
    const { unit } = await withUnit();
    // Cleaned 1 November, every 30 days: due 1 December; on 23 November it is 8 days away, so Completed.
    expect(unit.filterCleaning).toEqual({ intervalDays: 30, nextDue: "2026-12-01", status: "completed", daysUntilDue: 8, daysLate: 0 });
  });

  it("uses the AC's own interval when one is set, and keeps it among the details", async () => {
    const { unit } = await withUnit({ filterCleaningDate: "2026-11-01", filterCleaningIntervalDays: 20 });
    expect(unit.details.filterCleaningIntervalDays).toBe(20);
    expect(unit.filterCleaning).toEqual({ intervalDays: 20, nextDue: "2026-11-21", status: "delayed", daysUntilDue: -2, daysLate: 2 });
  });

  it("has an interval but no due date or status until a cleaning is recorded", async () => {
    const { unit } = await withUnit({});
    expect(unit.filterCleaning).toEqual({ intervalDays: 30, nextDue: null, status: null, daysUntilDue: null, daysLate: 0 });
  });

  it.each([
    ["an interval of 0", { filterCleaningIntervalDays: 0 }],
    ["a fractional interval", { filterCleaningIntervalDays: 2.5 }],
    ["an interval over 3650 days", { filterCleaningIntervalDays: 4000 }],
  ])("rejects %s with a 400 that names the field", async (_label, details) => {
    const { service } = setup();
    const error = await rejection(service.create(admin, body({ details })));
    expect(error.status).toBe(400);
    expect(error.message).toContain("filterCleaningIntervalDays");
  });

  it("records a cleaning with its date, technician and remarks, moves the cleaning date and keeps the history, newest first", async () => {
    const { service, unit } = await withUnit();
    const first = await service.recordFilterCleaning(admin, unit.id, { cleanedOn: "2026-11-10", technician: "R. Kumar", remarks: "Washed and refitted" });
    expect(first.details.filterCleaningDate).toBe("2026-11-10");
    expect(first.filterCleaning).toMatchObject({ nextDue: "2026-12-10", status: "completed" });
    await service.recordFilterCleaning(admin, unit.id, { cleanedOn: "2026-11-20", technician: "S. Rao" });
    const history = await service.filterCleanings(admin, unit.id);
    expect(history.map((row) => [row.cleanedOn, row.technician, row.remarks])).toEqual([
      ["2026-11-20", "S. Rao", ""],
      ["2026-11-10", "R. Kumar", "Washed and refitted"],
    ]);
    expect((await service.get(admin, unit.id)).details.filterCleaningDate).toBe("2026-11-20");
  });

  it("never moves the cleaning date back when an older cleaning is entered late", async () => {
    const { service, unit } = await withUnit({ filterCleaningDate: "2026-11-15" });
    const view = await service.recordFilterCleaning(admin, unit.id, { cleanedOn: "2026-11-02", technician: "R. Kumar" });
    expect(view.details.filterCleaningDate).toBe("2026-11-15");
    expect((await service.filterCleanings(admin, unit.id)).map((row) => row.cleanedOn)).toEqual(["2026-11-02"]);
  });

  it.each([
    ["a missing technician", { cleanedOn: "2026-11-10", technician: " " }, "technician"],
    ["a technician name over 60 characters", { cleanedOn: "2026-11-10", technician: "t".repeat(61) }, "technician"],
    ["remarks over 300 characters", { cleanedOn: "2026-11-10", technician: "R", remarks: "r".repeat(301) }, "remarks"],
    ["a date in the future", { cleanedOn: "2026-11-24", technician: "R" }, "cleanedOn"],
    ["a date that is not YYYY-MM-DD", { cleanedOn: "10/11/2026", technician: "R" }, "cleanedOn"],
  ])("rejects a cleaning with %s", async (_label, record, field) => {
    const { service, unit } = await withUnit();
    const error = await rejection(service.recordFilterCleaning(admin, unit.id, record));
    expect(error.status).toBe(400);
    expect(error.message).toContain(field);
    expect(await service.filterCleanings(admin, unit.id)).toEqual([]);
  });

  it("lets site managers record for their own sites, not viewers, and hides other sites' units", async () => {
    const { service, unit } = await withUnit();
    const record = { cleanedOn: "2026-11-10", technician: "R. Kumar" };
    await expect(service.recordFilterCleaning(manager, unit.id, record)).resolves.toMatchObject({ id: unit.id });
    expect((await rejection(service.recordFilterCleaning(viewer, unit.id, record))).status).toBe(403);
    expect((await rejection(service.recordFilterCleaning(admin, "ac-missing", record))).status).toBe(404);
    const other = await service.create(admin, body({ siteId: "site-002", GwySerNo: "GWY00014", NodeSerNo: "NODE00002", SlaveAddr: 1 }));
    expect((await rejection(service.recordFilterCleaning(manager, other.id, record))).status).toBe(404);
  });
});
