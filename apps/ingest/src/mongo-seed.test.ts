import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Runs infra/mongo/seed.js against an in-memory fake of the mongosh `db` object that
// enforces the parameter_catalog unique indexes created by infra/mongo/setup.js.
type Row = Record<string, unknown>;

function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([field, condition]) => {
    if (field === "$or") return (condition as Row[]).some((branch) => matches(row, branch));
    if (condition !== null && typeof condition === "object" && !(condition instanceof Date)) {
      const operators = condition as Row;
      if ("$ne" in operators) return row[field] !== operators.$ne;
      if ("$in" in operators) return (operators.$in as unknown[]).includes(row[field]);
    }
    return row[field] === condition;
  });
}

const uniqueIndexes: Record<string, string[][]> = {
  parameter_catalog: [
    ["tenantId", "siteId", "key"],
    ["tenantId", "siteId", "ParamIdx"],
  ],
};

function fakeDatabase(initial: Record<string, Row[]>) {
  const data = new Map<string, Row[]>(
    Object.entries(initial).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]),
  );
  const rowsOf = (name: string) => {
    if (!data.has(name)) data.set(name, []);
    return data.get(name)!;
  };
  const assertUnique = (name: string, candidate: Row, except?: Row) => {
    for (const fields of uniqueIndexes[name] ?? []) {
      const clash = rowsOf(name).find(
        (row) => row !== except && fields.every((field) => row[field] === candidate[field]),
      );
      if (clash) throw new Error(`E11000 duplicate key error collection: ${name} (${fields.join(",")})`);
    }
  };
  const collection = (name: string) => ({
    replaceOne: (filter: Row, document: Row, options: { upsert?: boolean } = {}) => {
      const rows = rowsOf(name);
      const existing = rows.find((row) => matches(row, filter));
      if (existing) {
        assertUnique(name, document, existing);
        rows[rows.indexOf(existing)] = { ...document };
      } else if (options.upsert) {
        const inserted = { ...filter, ...document };
        assertUnique(name, inserted);
        rows.push(inserted);
      }
    },
    updateOne: (filter: Row, update: { $setOnInsert?: Row }, options: { upsert?: boolean } = {}) => {
      const rows = rowsOf(name);
      if (rows.some((row) => matches(row, filter)) || !options.upsert) return;
      const inserted = { ...filter, ...update.$setOnInsert };
      assertUnique(name, inserted);
      rows.push(inserted);
    },
    deleteMany: (filter: Row) => {
      const rows = rowsOf(name);
      const kept = rows.filter((row) => !matches(row, filter));
      data.set(name, kept);
      return { deletedCount: rows.length - kept.length };
    },
  });
  const database = new Proxy({ getCollection: collection } as Record<string, unknown>, {
    get: (target, property: string) => (property in target ? target[property] : collection(property)),
  });
  return { db: { getSiblingDB: () => database }, rows: rowsOf };
}

const repoFile = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");

function runSeed(initial: Record<string, Row[]> = {}) {
  const fake = fakeDatabase(initial);
  const fs = { readFileSync: () => repoFile("infra/mongo/fleet.json") };
  new Function("db", "fs", "print", repoFile("infra/mongo/seed.js"))(fake.db, fs, () => undefined);
  return fake;
}

const fleet = JSON.parse(repoFile("infra/mongo/fleet.json")) as {
  parameters: Array<{ ParamIdx: number; key: string }>;
};

describe("MongoDB seed script: parameter catalog", () => {
  it("re-seeds a database whose catalog used the old 1-based ParamIdx numbering", () => {
    const oldCatalog = fleet.parameters.map((parameter) => ({
      tenantId: "tenant-001",
      siteId: "site-001",
      key: parameter.key,
      ParamIdx: parameter.ParamIdx + 1,
    }));
    const fake = runSeed({ parameter_catalog: oldCatalog });
    const site001 = fake
      .rows("parameter_catalog")
      .filter((row) => row.tenantId === "tenant-001" && row.siteId === "site-001")
      .map((row) => ({ key: row.key, ParamIdx: row.ParamIdx }))
      .sort((a, b) => (a.ParamIdx as number) - (b.ParamIdx as number));
    expect(site001).toEqual(fleet.parameters.map(({ key, ParamIdx }) => ({ key, ParamIdx })));
  });

  it("is idempotent when run twice", () => {
    const fake = runSeed();
    const first = fake.rows("parameter_catalog").length;
    const again = runSeed({ parameter_catalog: fake.rows("parameter_catalog") });
    expect(again.rows("parameter_catalog")).toHaveLength(first);
  });

  it("keeps catalog rows that do not clash with the configured parameters", () => {
    const custom = { tenantId: "tenant-001", siteId: "site-001", key: "custom_param", ParamIdx: 40 };
    const fake = runSeed({ parameter_catalog: [custom] });
    expect(fake.rows("parameter_catalog")).toContainEqual(custom);
  });
});

describe("MongoDB seed script: sites", () => {
  it("gives every demo site an address for the map", () => {
    const sites = runSeed().rows("sites");
    expect(sites.length).toBeGreaterThan(0);
    for (const site of sites) expect(String(site.address ?? "").length, String(site.siteId)).toBeGreaterThan(0);
  });

  it("does not overwrite a site an administrator has edited", () => {
    const edited = { tenantId: "tenant-001", siteId: "site-001", name: "Renamed", address: "Edited address" };
    const sites = runSeed({ sites: [edited] }).rows("sites");
    expect(sites.find((site) => site.siteId === "site-001")).toEqual(edited);
  });
});

describe("MongoDB seed script: only what the application uses", () => {
  it("seeds no tenants and no meter brands: nothing reads those collections", () => {
    const fake = runSeed();
    expect(fake.rows("tenants")).toEqual([]);
    expect(fake.rows("energy_meter_brands")).toEqual([]);
  });

  it("seeds the catalog with the Energy Meter Parameter List and no placeholder", () => {
    const keys = runSeed().rows("parameter_catalog").map((row) => row.key);
    expect(keys).toContain("active_energy");
    expect(keys).toContain("voltage_thd_L3");
    expect(JSON.stringify(keys)).not.toMatch(/placeholder/);
  });
});

describe("MongoDB seed script: meter documents", () => {
  it("stores each meter without the simulator-only fields siteType, brandKey and siteName", () => {
    const meters = runSeed().rows("energy_meters");
    expect(meters.length).toBeGreaterThan(0);
    for (const meter of meters) {
      for (const extra of ["siteType", "brandKey", "siteName", "readingPacketId"]) {
        expect(meter, `${String(meter.meterId)} has ${extra}`).not.toHaveProperty(extra);
      }
    }
  });
});

describe("MongoDB seed script: AC units", () => {
  it("registers every AC unit of the fleet, so its status packets are accepted without the simulator", () => {
    const units = runSeed().rows("ac_units");
    expect(units.map((unit) => unit.acId)).toEqual([
      "ac-GWY00013-NODE00021-1",
      "ac-GWY00013-NODE00021-2",
      "ac-GWY00014-NODE00022-1",
      "ac-GWY00014-NODE00022-2",
      "ac-GWY00015-NODE00023-1",
    ]);
    expect(units[0]).toMatchObject({
      tenantId: "tenant-001",
      siteId: "site-001",
      name: "Reception AC",
      GwySerNo: "GWY00013",
      NodeSerNo: "NODE00021",
      SlaveAddr: 1,
      enabled: true,
      state: null,
      lastSeenAt: null,
    });
  });

  it("does not overwrite an AC unit an administrator has edited", () => {
    const edited = { tenantId: "tenant-001", GwySerNo: "GWY00013", NodeSerNo: "NODE00021", SlaveAddr: 1, acId: "ac-GWY00013-NODE00021-1", name: "Renamed AC" };
    const units = runSeed({ ac_units: [edited] }).rows("ac_units");
    expect(units.find((unit) => unit.acId === edited.acId)).toEqual(edited);
  });
});

describe("MongoDB seed script: meter label and node type", () => {
  it("gives each meter the label its readings carry and the RS485 node type", () => {
    const meter = runSeed().rows("energy_meters").find((row) => row.meterId === "meter-00001");
    expect(meter).toMatchObject({ label: "Sample meter 00001", NodeType: 1 });
  });
});

describe("MongoDB seed script: only documented fields", () => {
  it("stores each catalog row as the Parameter List has it: ParamIdx, key, unit and description", () => {
    const rows = runSeed().rows("parameter_catalog");
    const allowed = new Set(["tenantId", "siteId", "ParamIdx", "key", "unit", "description", "createdAt", "updatedAt"]);
    for (const row of rows) {
      expect(Object.keys(row).filter((key) => !allowed.has(key)), String(row.key)).toEqual([]);
      expect(String(row.description ?? "").length, String(row.key)).toBeGreaterThan(0);
    }
  });

  it("stores sites without the simulator's siteType", () => {
    for (const site of runSeed().rows("sites")) expect(site, String(site.siteId)).not.toHaveProperty("siteType");
  });
});

describe("seed data file", () => {
  it("lives with the database scripts and holds only what the seed stores", () => {
    const data = JSON.parse(repoFile("infra/mongo/fleet.json")) as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(["acUnits", "gateways", "meterDefaults", "nodes", "parameters", "sites"]);
    expect(JSON.stringify(data)).not.toMatch(/semantic|siteType|readingPacketId|brandKey/);
  });
});
