import { MongoServerError, type Collection, type Document, type MongoClient } from "mongodb";
import { describe, expect, it } from "vitest";
import { MongoMeterStore } from "./mongo-store.js";
import type { AcUnitRecord, CommandRecord } from "./types.js";

// Records the meter upsert without a database. MongoDB rejects an update that names the
// same field in both $set and $setOnInsert ("would create a conflict"), so check for it here.
function storeWithRecordedMeters() {
  const updates: Document[] = [];
  const collection = (overrides: Partial<Record<string, unknown>> = {}) =>
    ({
      findOne: async () => null,
      updateOne: async (_filter: Document, update: Document) => {
        updates.push(update);
        return { acknowledged: true };
      },
      ...overrides,
    }) as unknown as Collection<Document>;
  const sites = collection({ findOne: async () => ({ name: "Sample Office" }) });
  const Store = MongoMeterStore as unknown as new (...args: unknown[]) => MongoMeterStore;
  const store = new Store(
    {} as MongoClient,
    collection(), // gateways
    collection(), // meters
    collection(), // commands
    collection(), // node_sequences
    collection(), // nodes
    sites,
    collection(), // alerts
    collection(), // readings_energy
    collection(), // meter_status
  );
  return { store, updates };
}

const command: CommandRecord = {
  commandId: "cmd-1",
  tenantId: "tenant-001",
  siteId: "site-001",
  meterId: "command-1",
  Action: "ADD",
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  ElementAddr: 5,
  NodeType: 1,
  SlaveAddr: 9,
  MsgSeqNo: 0,
  Label: "New meter",
  RegCount: 1,
  RegisterMap: [{ ParamIdx: 0, Available: 1, ModbusAddr: 0, DataType: "FLOAT" }],
  status: "acknowledged",
  createdAt: new Date("2026-11-21T06:00:00.000Z"),
  acknowledgedAt: new Date("2026-11-21T06:00:01.000Z"),
};

// Records the queries MongoMeterStore sends for AC units; the ac_units collection is the 10th argument.
function storeWithAcCollection(overrides: Record<string, unknown> = {}) {
  const calls = { find: [] as Document[], sort: [] as Document[], findOne: [] as Document[], insert: [] as Document[], update: [] as Array<{ filter: Document; update: Document }> };
  const stored: Document[] = [];
  const acUnits = {
    find: (filter: Document) => {
      calls.find.push(filter);
      return {
        sort: (sort: Document) => {
          calls.sort.push(sort);
          return { toArray: async () => stored };
        },
      };
    },
    findOne: async (filter: Document) => {
      calls.findOne.push(filter);
      return stored[0] ?? null;
    },
    insertOne: async (doc: Document) => {
      calls.insert.push(doc);
      return { acknowledged: true };
    },
    findOneAndUpdate: async (filter: Document, update: Document) => {
      calls.update.push({ filter, update });
      return stored[0] ?? null;
    },
    ...overrides,
  } as unknown as Collection<Document>;
  const none = {} as unknown as Collection<Document>;
  const Store = MongoMeterStore as unknown as new (...args: unknown[]) => MongoMeterStore;
  const store = new Store({} as MongoClient, none, none, none, none, none, none, none, none, none, acUnits);
  return { store, calls, stored };
}

describe("MongoMeterStore AC history", () => {
  it("reads one AC's reports in a time range, oldest first, from the state events", async () => {
    const calls: Array<{ filter: Document; sort?: Document }> = [];
    const acEvents = {
      find: (filter: Document) => {
        const call: { filter: Document; sort?: Document } = { filter };
        calls.push(call);
        return {
          sort: (sort: Document) => {
            call.sort = sort;
            return {
              toArray: async () => [
                { receivedAt: new Date("2026-11-20T01:00:00.000Z"), currACState: { Power: 1 } },
                { receivedAt: new Date("2026-11-20T01:01:00.000Z") },
              ],
            };
          },
        };
      },
    } as unknown as Collection<Document>;
    const none = {} as unknown as Collection<Document>;
    const Store = MongoMeterStore as unknown as new (...args: unknown[]) => MongoMeterStore;
    const store = new Store({} as MongoClient, none, none, none, none, none, none, none, none, none, none, acEvents);
    const from = new Date("2026-11-20T00:00:00.000Z");
    const to = new Date("2026-11-21T00:00:00.000Z");
    const history = await store.acHistory({ tenantId: "tenant-001", acId: "ac-1", from, to });
    expect(history).toEqual([
      { receivedAt: new Date("2026-11-20T01:00:00.000Z"), state: { Power: 1 } },
      { receivedAt: new Date("2026-11-20T01:01:00.000Z"), state: {} },
    ]);
    expect(calls[0]).toEqual({ filter: { tenantId: "tenant-001", acId: "ac-1", receivedAt: { $gte: from, $lt: to } }, sort: { receivedAt: 1 } });
  });
});

describe("MongoMeterStore AC nodes available for registration", () => {
  function storeWithNodes(nodes: Document[], units: Document[]) {
    const finds: Array<{ collection: string; filter: Document }> = [];
    const collection = (name: string, docs: Document[]) =>
      ({
        find: (filter: Document) => {
          finds.push({ collection: name, filter });
          return { sort: () => ({ toArray: async () => docs }), toArray: async () => docs };
        },
      }) as unknown as Collection<Document>;
    const none = {} as unknown as Collection<Document>;
    const Store = MongoMeterStore as unknown as new (...args: unknown[]) => MongoMeterStore;
    // client, gateways, meters, commands, nodeSequences, nodes, sites, alerts, readings, meterStatus, acUnits
    const store = new Store({} as MongoClient, none, none, none, none, collection("nodes", nodes), none, none, none, none, collection("ac_units", units));
    return { store, finds };
  }

  it("asks for provisioned IR AC (type 0) and RS485 (type 1) nodes of the company; drops IR nodes an enabled AC uses, keeps RS485 nodes", async () => {
    const { store, finds } = storeWithNodes(
      [
        { GwySerNo: "GWY00013", NodeSerNo: "NODE00001", ElementAddr: 5, NodeType: 0, siteId: "site-001" },
        { GwySerNo: "GWY00013", NodeSerNo: "NODE00002", ElementAddr: 7, NodeType: 0, siteId: "site-001" },
        { GwySerNo: "GWY00013", NodeSerNo: "NODE00021", ElementAddr: 21, NodeType: 1, siteId: "site-001" },
      ],
      [
        { GwySerNo: "GWY00013", NodeSerNo: "NODE00001" },
        { GwySerNo: "GWY00013", NodeSerNo: "NODE00021" },
      ],
    );
    expect(await store.listAvailableAcNodes("tenant-001", ["site-001"])).toEqual([
      { GwySerNo: "GWY00013", NodeSerNo: "NODE00002", ElementAddr: 7, NodeType: 0, siteId: "site-001" },
      { GwySerNo: "GWY00013", NodeSerNo: "NODE00021", ElementAddr: 21, NodeType: 1, siteId: "site-001" },
    ]);
    expect(finds.find((call) => call.collection === "nodes")?.filter).toEqual({
      tenantId: "tenant-001",
      NodeType: { $in: [0, 1] },
      provisioned: true,
      siteId: { $in: ["site-001"] },
    });
    expect(finds.find((call) => call.collection === "ac_units")?.filter).toEqual({ tenantId: "tenant-001", enabled: true });
  });
});

const acDocument = {
  acId: "ac-GWY00013-NODE00001-3",
  tenantId: "tenant-001",
  siteId: "site-001",
  name: "Meeting room AC",
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  SlaveAddr: 3,
  location: { label: "Pune HQ", lat: 18.52, lng: 73.85 },
  enabled: true,
  state: { Power: "ON" },
  lastSeenAt: new Date("2026-11-23T06:00:00.000Z"),
  createdAt: new Date("2026-11-22T06:00:00.000Z"),
  updatedAt: new Date("2026-11-23T06:00:00.000Z"),
};

describe("MongoMeterStore AC units", () => {
  it("lists a company's enabled units in creation order, and narrows to the allowed sites", async () => {
    const { store, calls, stored } = storeWithAcCollection();
    stored.push(acDocument);
    const all = await store.listAcUnits("tenant-001", null);
    expect(calls.find[0]).toEqual({ tenantId: "tenant-001", enabled: { $ne: false } });
    expect(calls.sort[0]).toEqual({ createdAt: 1, acId: 1 });
    expect(all).toEqual([{ ...acDocument }]);
    await store.listAcUnits("tenant-001", ["site-001"]);
    expect(calls.find[1]).toEqual({ tenantId: "tenant-001", enabled: { $ne: false }, siteId: { $in: ["site-001"] } });
  });

  it("fills in defaults for a unit that has never reported", async () => {
    const { store, stored } = storeWithAcCollection();
    stored.push({ ...acDocument, state: undefined, lastSeenAt: undefined, location: { label: "x" } });
    const [unit] = await store.listAcUnits("tenant-001", null);
    expect(unit).toMatchObject({ state: null, lastSeenAt: null, location: { label: "x", lat: null, lng: null } });
  });

  it("reads one enabled unit by id, but finds a removed unit by its slot so it can be re-activated", async () => {
    const { store, calls, stored } = storeWithAcCollection();
    stored.push(acDocument);
    await store.getAcUnit("tenant-001", "ac-GWY00013-NODE00001-3");
    expect(calls.findOne[0]).toEqual({ tenantId: "tenant-001", acId: "ac-GWY00013-NODE00001-3", enabled: { $ne: false } });
    await store.findAcUnitBySlot("tenant-001", "GWY00013", "NODE00001", 3);
    expect(calls.findOne[1]).toEqual({ tenantId: "tenant-001", GwySerNo: "GWY00013", NodeSerNo: "NODE00001", SlaveAddr: 3 });
  });

  it("inserts a unit and reports false instead of throwing when its identity already exists", async () => {
    const record = { ...acDocument } as AcUnitRecord;
    const first = storeWithAcCollection();
    expect(await first.store.insertAcUnit(record)).toBe(true);
    expect(first.calls.insert[0]).toMatchObject({ acId: record.acId, tenantId: "tenant-001", siteId: "site-001", enabled: true });
    const duplicate = storeWithAcCollection({
      insertOne: async () => {
        throw new MongoServerError({ message: "E11000 duplicate key", code: 11000 });
      },
    });
    expect(await duplicate.store.insertAcUnit(record)).toBe(false);
  });

  it("updates only the fields given, stamps updatedAt and returns null for an unknown unit", async () => {
    const { store, calls, stored } = storeWithAcCollection();
    stored.push(acDocument);
    const at = new Date("2026-11-23T07:00:00.000Z");
    await store.updateAcUnit("tenant-001", "ac-GWY00013-NODE00001-3", { name: "Boardroom AC", enabled: false }, at);
    expect(calls.update[0]?.filter).toEqual({ tenantId: "tenant-001", acId: "ac-GWY00013-NODE00001-3" });
    expect(calls.update[0]?.update).toEqual({ $set: { name: "Boardroom AC", enabled: false, updatedAt: at } });
    stored.length = 0;
    expect(await store.updateAcUnit("tenant-001", "ac-missing", { name: "x" }, at)).toBeNull();
  });
});

// Records the queries MongoMeterStore sends for sites; the sites collection is the 7th argument.
function storeWithSitesCollection(overrides: Record<string, unknown> = {}) {
  const calls = { find: [] as Document[], insert: [] as Document[], update: [] as Array<{ filter: Document; update: Document }>, delete: [] as Document[] };
  const stored: Document[] = [];
  const sites = {
    find: (filter: Document) => {
      calls.find.push(filter);
      return { sort: () => ({ toArray: async () => stored }) };
    },
    insertOne: async (doc: Document) => {
      calls.insert.push(doc);
      return { acknowledged: true };
    },
    findOneAndUpdate: async (filter: Document, update: Document) => {
      calls.update.push({ filter, update });
      return stored[0] ?? null;
    },
    deleteOne: async (filter: Document) => {
      calls.delete.push(filter);
      return { deletedCount: stored.length };
    },
    ...overrides,
  } as unknown as Collection<Document>;
  const none = {} as unknown as Collection<Document>;
  const Store = MongoMeterStore as unknown as new (...args: unknown[]) => MongoMeterStore;
  return { store: new Store({} as MongoClient, none, none, none, none, none, sites, none, none, none, none), calls, stored };
}

const siteDocument = {
  tenantId: "tenant-001",
  siteId: "site-001",
  name: "Sample Office",
  state: "Maharashtra",
  city: "Pune",
  zone: "West",
  address: "Hinjewadi, Pune",
  lat: 18.59,
  lng: 73.73,
};

describe("MongoMeterStore sites", () => {
  const claims = { tenantId: "tenant-001", role: "company_admin" as const, siteIds: [] };

  it("lists sites with their address and coordinates, defaulting both for older sites", async () => {
    const { store, stored } = storeWithSitesCollection();
    stored.push(siteDocument, { tenantId: "tenant-001", siteId: "site-002", name: "Old", state: "S", city: "C", zone: "Z" });
    const [first, second] = await store.listSites(claims);
    expect(first).toMatchObject({ id: "site-001", address: "Hinjewadi, Pune", lat: 18.59, lng: 73.73 });
    expect(second).toMatchObject({ id: "site-002", address: "", lat: null, lng: null });
  });

  it("inserts a site and reports false instead of throwing when its id already exists", async () => {
    const site = { id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "M", city: "P", zone: "W", address: "A", lat: null, lng: null };
    const first = storeWithSitesCollection();
    expect(await first.store.insertSite(site)).toBe(true);
    expect(first.calls.insert[0]).toMatchObject({ tenantId: "tenant-001", siteId: "site-001", name: "Sample Office", address: "A", lat: null, lng: null });
    const duplicate = storeWithSitesCollection({
      insertOne: async () => {
        throw new MongoServerError({ message: "E11000 duplicate key", code: 11000 });
      },
    });
    expect(await duplicate.store.insertSite(site)).toBe(false);
  });

  it("updates the editable fields, stamps updatedAt and returns null for an unknown site", async () => {
    const { store, calls, stored } = storeWithSitesCollection();
    stored.push(siteDocument);
    const at = new Date("2026-11-23T07:00:00.000Z");
    const patch = { name: "HQ", state: "M", city: "Pune", zone: "West", address: "New address", lat: null, lng: null };
    const updated = await store.updateSite("tenant-001", "site-001", patch, at);
    expect(calls.update[0]?.filter).toEqual({ tenantId: "tenant-001", siteId: "site-001" });
    expect(calls.update[0]?.update).toEqual({ $set: { ...patch, updatedAt: at } });
    expect(updated?.id).toBe("site-001");
    stored.length = 0;
    expect(await store.updateSite("tenant-001", "site-x", patch, at)).toBeNull();
  });

  it("deletes a site of the company and says whether anything was removed", async () => {
    const { store, calls, stored } = storeWithSitesCollection();
    stored.push(siteDocument);
    expect(await store.deleteSite("tenant-001", "site-001")).toBe(true);
    expect(calls.delete[0]).toEqual({ tenantId: "tenant-001", siteId: "site-001" });
    stored.length = 0;
    expect(await store.deleteSite("tenant-001", "site-x")).toBe(false);
  });
});

describe("MongoMeterStore AC temperature history", () => {
  function storeWithAcEvents(rows: Document[]) {
    const pipelines: Document[][] = [];
    const acEvents = {
      aggregate: (pipeline: Document[]) => {
        pipelines.push(pipeline);
        return { toArray: async () => rows };
      },
    } as unknown as Collection<Document>;
    const none = {} as unknown as Collection<Document>;
    const Store = MongoMeterStore as unknown as new (...args: unknown[]) => MongoMeterStore;
    return { store: new Store({} as MongoClient, none, none, none, none, none, none, none, none, none, none, acEvents), pipelines };
  }
  const query = {
    tenantId: "tenant-001",
    siteIds: ["site-001"],
    from: new Date("2026-11-01T00:00:00.000Z"),
    to: new Date("2026-11-22T00:00:00.000Z"),
    timeZone: "Asia/Kolkata",
  };

  it("averages set and room temperature per day for the company's sites in the range", async () => {
    const { store, pipelines } = storeWithAcEvents([
      { _id: "2026-11-20", set: 23, room: 26 },
      { _id: "2026-11-21", set: 22.5, room: null },
    ]);
    expect(await store.acTemperatureByDay(query)).toEqual([
      { bucket: "2026-11-20", set: 23, room: 26 },
      { bucket: "2026-11-21", set: 22.5, room: null },
    ]);
    const [match, group] = pipelines[0] ?? [];
    expect(match).toEqual({
      $match: { tenantId: "tenant-001", siteId: { $in: ["site-001"] }, receivedAt: { $gte: query.from, $lt: query.to } },
    });
    const grouped = JSON.stringify(group);
    expect(grouped).toContain("$currACState.Temperature");
    expect(grouped).toContain("AmbientTemperature(Analog)");
    expect(grouped).toContain("$currACState.SetTemperature");
    expect(grouped).toContain("$currACState.RoomTemperature");
    expect(JSON.stringify(group)).toContain("Asia/Kolkata");
  });

  it("does not query when there are no sites", async () => {
    const { store, pipelines } = storeWithAcEvents([]);
    expect(await store.acTemperatureByDay({ ...query, siteIds: [] })).toEqual([]);
    expect(pipelines).toHaveLength(0);
  });
});

describe("MongoMeterStore latest meter values", () => {
  function storeWithReadings(rows: Document[]) {
    const pipelines: Document[][] = [];
    const readings = {
      aggregate: (pipeline: Document[]) => {
        pipelines.push(pipeline);
        return { toArray: async () => rows };
      },
    } as unknown as Collection<Document>;
    const none = {} as unknown as Collection<Document>;
    const Store = MongoMeterStore as unknown as new (...args: unknown[]) => MongoMeterStore;
    return { store: new Store({} as MongoClient, none, none, none, none, none, none, none, readings), pipelines };
  }

  it("takes the newest reading of each meter at the company's sites", async () => {
    const at = new Date("2026-11-21T06:00:00.000Z");
    const { store, pipelines } = storeWithReadings([
      { _id: "meter-a", siteId: "site-001", receivedAt: at, values: { voltage_v: 231, power_factor: 0.92 } },
    ]);
    expect(await store.latestMeterValues("tenant-001", ["site-001"])).toEqual([
      { meterId: "meter-a", siteId: "site-001", receivedAt: at, values: { voltage_v: 231, power_factor: 0.92 } },
    ]);
    const [match, sort, group] = pipelines[0] ?? [];
    expect(match).toEqual({ $match: { tenantId: "tenant-001", siteId: { $in: ["site-001"] } } });
    expect(sort).toEqual({ $sort: { receivedAt: -1 } });
    expect(group).toMatchObject({ $group: { _id: "$meterId", values: { $first: "$values" } } });
  });

  it("does not query when there are no sites", async () => {
    const { store, pipelines } = storeWithReadings([]);
    expect(await store.latestMeterValues("tenant-001", [])).toEqual([]);
    expect(pipelines).toHaveLength(0);
  });
});

describe("MongoMeterStore.applyAcknowledged", () => {
  it("never names a field in both $set and $setOnInsert", async () => {
    const { store, updates } = storeWithRecordedMeters();
    await store.applyAcknowledged(command);
    const update = updates[0]!;
    const overlap = Object.keys(update.$set ?? {}).filter((field) => field in (update.$setOnInsert ?? {}));
    expect(overlap).toEqual([]);
  });

  it("still writes the node address and type for a newly added meter", async () => {
    const { store, updates } = storeWithRecordedMeters();
    await store.applyAcknowledged(command);
    const written = { ...updates[0]!.$setOnInsert, ...updates[0]!.$set };
    expect(written).toMatchObject({ ElementAddr: 5, NodeType: 1, SlaveAddr: 9, siteName: "Sample Office", enabled: true });
  });
});

describe("MongoMeterStore alert writes", () => {
  function storeWithAlerts(found: Document | null) {
    const calls = { insert: [] as Document[], update: [] as Array<{ filter: Document; update: Document }> };
    const alerts = {
      insertOne: async (doc: Document) => void calls.insert.push(doc),
      findOneAndUpdate: async (filter: Document, update: Document) => {
        calls.update.push({ filter, update });
        return found;
      },
    } as unknown as Collection<Document>;
    const sites = { findOne: async () => ({ name: "Poonam" }) } as unknown as Collection<Document>;
    const none = {} as unknown as Collection<Document>;
    const Store = MongoMeterStore as unknown as new (...args: unknown[]) => MongoMeterStore;
    return { store: new Store({} as MongoClient, none, none, none, none, none, sites, alerts), calls };
  }

  it("stores an alert with its rule and device", async () => {
    const { store, calls } = storeWithAlerts(null);
    await store.insertAlert({
      id: "ALR-1", tenantId: "t", siteId: "s", siteName: "Poonam", deviceName: "AC 01", deviceType: "AC", category: "Device offline",
      message: "m", severity: "warning", status: "open", createdAt: new Date(0), ruleKey: "device_offline", deviceId: "ac-1",
    });
    expect(calls.insert[0]).toMatchObject({ alertId: "ALR-1", ruleKey: "device_offline", deviceId: "ac-1", status: "open" });
  });

  it("changes the status inside the caller's company and sites, and records the time", async () => {
    const at = new Date("2026-11-26T10:00:00Z");
    const { store, calls } = storeWithAlerts({
      alertId: "ALR-1", tenantId: "t", siteId: "s", deviceName: "AC 01", deviceType: "AC", category: "c", message: "m",
      severity: "warning", status: "acknowledged", createdAt: new Date(0), acknowledgedAt: at,
    });
    const updated = await store.setAlertStatus("t", ["s"], "ALR-1", "acknowledged", at);
    expect(calls.update[0]?.filter).toMatchObject({ tenantId: "t", siteId: { $in: ["s"] } });
    expect(calls.update[0]?.update).toEqual({ $set: { status: "acknowledged", acknowledgedAt: at } });
    expect(updated).toMatchObject({ id: "ALR-1", siteName: "Poonam", acknowledgedAt: at });
  });

  it("returns null when no alert matches", async () => {
    const { store } = storeWithAlerts(null);
    expect(await store.setAlertStatus("t", null, "nope", "resolved", new Date())).toBeNull();
  });
});
