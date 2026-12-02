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
  const collectionsCreated: string[] = [];
  const droppedCollections: string[] = [];
  const dropped: Array<{ collection: string; name: string }> = [];
  const collection = (name: string) => ({
    createIndex: (keys: Record<string, unknown>, options: Record<string, unknown> = {}) => {
      created.push({ collection: name, keys, options });
    },
    getIndexes: () => (existing[name] ?? []).map((indexName) => ({ name: indexName })),
    drop: () => {
      droppedCollections.push(name);
      return true;
    },
    dropIndex: (indexName: string) => {
      dropped.push({ collection: name, name: indexName });
    },
  });
  const database = new Proxy(
    {
      getCollectionNames: () => Object.keys(existing),
      runCommand: () => ({ ok: 1 }),
      createCollection: (name: string) => {
        collectionsCreated.push(name);
        return { ok: 1 };
      },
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
  return { created, dropped, collectionsCreated, droppedCollections };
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
  it("no longer keeps a copy of every packet: raw_packets is neither created nor indexed", () => {
    const { created, collectionsCreated } = runSetup();
    expect(collectionsCreated).not.toContain("raw_packets");
    expect(created.filter((call) => call.collection === "raw_packets")).toEqual([]);
  });

  it("drops the raw_packets collection of an existing database", () => {
    const { droppedCollections } = runSetup({ raw_packets: ["_id_"] });
    expect(droppedCollections).toEqual(["raw_packets"]);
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

describe("MongoDB setup script collections", () => {
  it("creates only collections the application reads or writes", () => {
    const { collectionsCreated } = runSetup();
    for (const unused of ["tenants", "energy_meter_brands", "kpi_settings", "alert_rules", "rollups_hourly", "rollups_daily", "rollups_monthly"]) {
      expect(collectionsCreated).not.toContain(unused);
    }
    expect(collectionsCreated).toEqual(
      expect.arrayContaining(["sites", "gateways", "energy_meters", "parameter_catalog", "meter_commands", "readings_energy", "ac_units", "ac_state_events", "alerts", "dead_letters", "packet_dedup", "filter_cleanings"]),
    );
  });
});

describe("MongoDB setup script filter cleanings", () => {
  it("keeps the history of an AC's filter cleanings, indexed by AC and cleaning day", () => {
    const { created } = runSetup();
    const history = created.find((call) => call.collection === "filter_cleanings" && call.options.name === "filter_cleaning_history");
    expect(history?.keys).toEqual({ tenantId: 1, acId: 1, cleanedOn: -1 });
  });
});
