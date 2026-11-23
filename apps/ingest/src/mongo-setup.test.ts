import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Runs infra/mongo/setup.js against a recording fake of the mongosh `db` object.
interface IndexCall {
  collection: string;
  keys: Record<string, unknown>;
  options: Record<string, unknown>;
}

function runSetup(existing: Record<string, string[]> = {}) {
  const created: IndexCall[] = [];
  const dropped: Array<{ collection: string; name: string }> = [];
  const collection = (name: string) => ({
    createIndex: (keys: Record<string, unknown>, options: Record<string, unknown> = {}) => {
      created.push({ collection: name, keys, options });
    },
    getIndexes: () => (existing[name] ?? []).map((indexName) => ({ name: indexName })),
    dropIndex: (indexName: string) => {
      dropped.push({ collection: name, name: indexName });
    },
  });
  const database = new Proxy(
    {
      getCollectionNames: () => Object.keys(existing),
      runCommand: () => ({ ok: 1 }),
      createCollection: () => ({ ok: 1 }),
      getCollection: collection,
    } as Record<string, unknown>,
    {
      get: (target, property: string) =>
        property in target ? target[property] : collection(property),
    },
  );
  const db = { getSiblingDB: () => database };
  const source = readFileSync(
    fileURLToPath(new URL("../../../infra/mongo/setup.js", import.meta.url)),
    "utf8",
  );
  new Function("db", "print", source)(db, () => undefined);
  return { created, dropped };
}

describe("MongoDB setup script AC units", () => {
  it("makes a unit's gateway, node and slave address unique within a tenant", () => {
    const { created } = runSetup();
    const identity = created.find(
      (call) => call.collection === "ac_units" && call.options.name === "ac_unit_device_identity",
    );
    expect(identity?.keys).toEqual({ tenantId: 1, GwySerNo: 1, NodeSerNo: 1, SlaveAddr: 1 });
    expect(identity?.options.unique).toBe(true);
  });

  it("gives every unit a unique id within its tenant", () => {
    const { created } = runSetup();
    const id = created.find((call) => call.collection === "ac_units" && call.options.name === "ac_unit_id");
    expect(id?.keys).toEqual({ tenantId: 1, acId: 1 });
    expect(id?.options.unique).toBe(true);
  });

  it("keeps AC state history forever: no TTL on ac_state_events", () => {
    const { created } = runSetup();
    expect(
      created.filter((call) => call.collection === "ac_state_events" && "expireAfterSeconds" in call.options),
    ).toEqual([]);
  });
});

describe("MongoDB setup script retention", () => {
  it("keeps raw packets forever: no TTL index on raw_packets", () => {
    const { created } = runSetup();
    const rawTtl = created.filter(
      (call) => call.collection === "raw_packets" && "expireAfterSeconds" in call.options,
    );
    expect(rawTtl).toEqual([]);
  });

  it("drops the old 7-day raw_packets TTL index on an existing database", () => {
    const { dropped } = runSetup({ raw_packets: ["_id_", "raw_packets_ttl_7d"] });
    expect(dropped).toEqual([{ collection: "raw_packets", name: "raw_packets_ttl_7d" }]);
  });

  it("keeps the 24 h duplicate-detection TTL", () => {
    const { created } = runSetup();
    expect(
      created.some(
        (call) =>
          call.collection === "packet_dedup" &&
          call.options.name === "duplicate_packet_ttl_24h" &&
          call.options.expireAfterSeconds === 0,
      ),
    ).toBe(true);
  });
});
