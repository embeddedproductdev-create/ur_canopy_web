import type { Collection, Document, MongoClient } from "mongodb";
import { describe, expect, it } from "vitest";
import { MongoIngestStore } from "./mongo-store.js";

// Records the updates MongoIngestStore sends, without a database.
function storeWithRecordedNodes() {
  const updates: Array<{ filter: Document; update: Document }> = [];
  const many: Array<{ filter: Document; update: Document }> = [];
  const collection = {
    updateOne: async (filter: Document, update: Document) => {
      updates.push({ filter, update });
      return { acknowledged: true };
    },
    updateMany: async (filter: Document, update: Document) => {
      many.push({ filter, update });
      return { acknowledged: true };
    },
    insertMany: async () => ({ acknowledged: true }),
  } as unknown as Collection<Document>;
  const collections = new Proxy({} as Record<string, Collection<Document>>, { get: () => collection });
  const Store = MongoIngestStore as unknown as new (client: MongoClient, collections: unknown) => MongoIngestStore;
  return { store: new Store({} as MongoClient, collections), updates, many };
}

const heartbeat = (Provisioned: 0 | 1) => ({
  JsonPacketID: 106 as const,
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  ElementAddr: 5,
  NodeType: 1 as const,
  MsgSeqNo: 3,
  MajVersion: 2,
  MinVersion: 0,
  PatchVersion: 0,
  UptimeHrs: 12.5,
  PublishPeriodSec: 60,
  Provisioned,
  ErrorCode: 0,
  ErrorMsg: "SUCCESS",
});

// Records what MongoIngestStore writes for AC units, per collection.
function storeWithRecordedAc(existingUnit: Document | null = null, matching: Document[] = existingUnit ? [existingUnit] : []) {
  const inserted: Document[] = [];
  const updates: Array<{ filter: Document; update: Document }> = [];
  const finds: Document[] = [];
  const events = {
    insertOne: async (doc: Document) => {
      inserted.push(doc);
      return { acknowledged: true };
    },
  };
  const units = {
    findOne: async (filter: Document) => {
      finds.push(filter);
      return existingUnit;
    },
    find: (filter: Document) => {
      finds.push(filter);
      return { limit: () => ({ toArray: async () => matching }) };
    },
    updateOne: async (filter: Document, update: Document) => {
      updates.push({ filter, update });
      return { acknowledged: true };
    },
  };
  const none = {} as unknown as Collection<Document>;
  const collections = new Proxy({} as Record<string, unknown>, {
    get: (_target, key) => (key === "acUnits" ? units : key === "acEvents" ? events : none),
  });
  const Store = MongoIngestStore as unknown as new (client: MongoClient, collections: unknown) => MongoIngestStore;
  return { store: new Store({} as MongoClient, collections), inserted, updates, finds };
}

const acUnit = {
  tenantId: "tenant-001",
  siteId: "site-001",
  acId: "ac-GWY00013-NODE00001-3",
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  SlaveAddr: 3,
};

describe("MongoIngestStore AC units", () => {
  it("only matches enabled AC units by gateway, node and slave address", async () => {
    const { store, finds } = storeWithRecordedAc({ ...acUnit, enabled: true });
    const unit = await store.findAcUnit({ GwySerNo: "GWY00013", NodeSerNo: "NODE00001", SlaveAddr: 3 });
    expect(finds[0]).toEqual({ GwySerNo: "GWY00013", NodeSerNo: "NODE00001", SlaveAddr: 3, enabled: true });
    expect(unit).toEqual(acUnit);
  });

  it("matches on gateway and node alone when the packet has no slave address", async () => {
    const { store, finds } = storeWithRecordedAc({ ...acUnit, enabled: true });
    const unit = await store.findAcUnit({ GwySerNo: "GWY00013", NodeSerNo: "NODE00001" });
    expect(finds[0]).toEqual({ GwySerNo: "GWY00013", NodeSerNo: "NODE00001", enabled: true });
    expect(unit).toEqual(acUnit);
  });

  it("does not guess when two units share a gateway and node and the packet has no slave address", async () => {
    const other = { ...acUnit, acId: "ac-GWY00013-NODE00001-4", SlaveAddr: 4, enabled: true };
    const { store } = storeWithRecordedAc(null, [{ ...acUnit, enabled: true }, other]);
    expect(await store.findAcUnit({ GwySerNo: "GWY00013", NodeSerNo: "NODE00001" })).toBeNull();
  });

  it("returns null when no enabled unit matches", async () => {
    const { store } = storeWithRecordedAc(null);
    expect(await store.findAcUnit({ GwySerNo: "G", NodeSerNo: "N", SlaveAddr: 1 })).toBeNull();
  });

  it("appends an event and updates the unit's current state and last-seen time", async () => {
    const { store, inserted, updates } = storeWithRecordedAc();
    const receivedAt = new Date("2026-11-23T06:00:00.000Z");
    const state = { Power: "ON", SetTemperature: 23 };
    await store.recordAcState({ unit: acUnit, JsonPacketID: 4, source: "manual_remote", currACState: state, receivedAt });
    expect(inserted).toEqual([
      {
        tenantId: "tenant-001",
        siteId: "site-001",
        acId: "ac-GWY00013-NODE00001-3",
        deviceId: "ac-GWY00013-NODE00001-3",
        GwySerNo: "GWY00013",
        NodeSerNo: "NODE00001",
        SlaveAddr: 3,
        JsonPacketID: 4,
        source: "manual_remote",
        currACState: state,
        receivedAt,
      },
    ]);
    expect(updates).toHaveLength(1);
    expect(updates[0]?.update.$set).toMatchObject({ state, lastSeenAt: receivedAt, updatedAt: receivedAt });
  });

  it("does not let an older packet overwrite a newer state", async () => {
    const { store, updates } = storeWithRecordedAc();
    const receivedAt = new Date("2026-11-23T06:00:00.000Z");
    await store.recordAcState({ unit: acUnit, JsonPacketID: 13, source: "command_ack", currACState: {}, receivedAt });
    expect(updates[0]?.filter).toEqual({
      tenantId: "tenant-001",
      siteId: "site-001",
      acId: "ac-GWY00013-NODE00001-3",
      lastSeenAt: { $not: { $gt: receivedAt } },
    });
  });
});

describe("MongoIngestStore node heartbeat", () => {
  // The API only configures nodes stored with provisioned === true, so the heartbeat's
  // numeric Provisioned flag must be stored as a boolean.
  it.each([
    [1, true],
    [0, false],
  ] as const)("stores Provisioned %i as provisioned %s", async (flag, expected) => {
    const { store, updates } = storeWithRecordedNodes();
    await store.updateNodeHeartbeat({
      tenantId: "tenant-001",
      siteId: "site-001",
      heartbeat: heartbeat(flag),
      receivedAt: new Date("2026-11-21T06:00:00.000Z"),
    } as Parameters<MongoIngestStore["updateNodeHeartbeat"]>[0]);
    expect(updates[0]?.update.$set.provisioned).toBe(expected);
  });
});

describe("MongoIngestStore AC presence from the node heartbeat (firmware answer F1/F2)", () => {
  const receivedAt = new Date("2026-11-30T10:00:00.000Z");

  it("marks the enabled ACs on the node as seen, without touching their state and never moving the time back", async () => {
    const { store, many } = storeWithRecordedNodes();
    await store.updateNodeHeartbeat({ tenantId: "tenant-001", siteId: "site-001", heartbeat: heartbeat(1), receivedAt } as Parameters<MongoIngestStore["updateNodeHeartbeat"]>[0]);
    expect(many).toEqual([
      {
        filter: {
          tenantId: "tenant-001",
          siteId: "site-001",
          GwySerNo: "GWY00013",
          NodeSerNo: "NODE00001",
          enabled: true,
          lastSeenAt: { $not: { $gt: receivedAt } },
        },
        update: { $set: { lastSeenAt: receivedAt } },
      },
    ]);
  });
});
