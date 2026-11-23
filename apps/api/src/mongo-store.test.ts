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
