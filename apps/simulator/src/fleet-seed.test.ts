import type { Db, Document } from "mongodb";
import { describe, expect, it } from "vitest";
import { config } from "./config.js";
import { createFleet, ensureFleetInDatabase } from "./fleet.js";

// In-memory Db fake that enforces the parameter_catalog unique indexes from infra/mongo/setup.js.
function matches(row: Document, filter: Document): boolean {
  return Object.entries(filter).every(([field, condition]) => {
    if (field === "$or") return (condition as Document[]).some((branch) => matches(row, branch));
    if (condition !== null && typeof condition === "object" && !(condition instanceof Date)) {
      if ("$ne" in condition) return row[field] !== condition.$ne;
      if ("$in" in condition) return (condition.$in as unknown[]).includes(row[field]);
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

function fakeDb(initial: Record<string, Document[]>) {
  const data = new Map(Object.entries(initial).map(([name, rows]) => [name, [...rows]]));
  const rowsOf = (name: string) => {
    if (!data.has(name)) data.set(name, []);
    return data.get(name)!;
  };
  const assertUnique = (name: string, candidate: Document, except?: Document) => {
    for (const fields of uniqueIndexes[name] ?? []) {
      if (rowsOf(name).some((row) => row !== except && fields.every((f) => row[f] === candidate[f]))) {
        throw new Error(`E11000 duplicate key error collection: ${name} (${fields.join(",")})`);
      }
    }
  };
  const db = {
    collection: (name: string) => ({
      replaceOne: async (filter: Document, document: Document, options: { upsert?: boolean } = {}) => {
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
      // Only $setOnInsert upserts are used (AC units); an existing row is left untouched.
      updateOne: async (filter: Document, update: Document, options: { upsert?: boolean } = {}) => {
        const rows = rowsOf(name);
        if (!rows.some((row) => matches(row, filter)) && options.upsert) {
          rows.push({ ...filter, ...(update.$setOnInsert ?? {}) });
        }
      },
      deleteMany: async (filter: Document) => {
        const rows = rowsOf(name);
        const kept = rows.filter((row) => !matches(row, filter));
        data.set(name, kept);
        return { deletedCount: rows.length - kept.length };
      },
    }),
  };
  return { db: db as unknown as Db, rows: rowsOf };
}

describe("simulator fleet seeding: parameter catalog", () => {
  it("re-seeds a database whose catalog used the old 1-based ParamIdx numbering", async () => {
    const oldCatalog = config.parameters.map((parameter) => ({
      tenantId: "tenant-001",
      siteId: "site-001",
      key: parameter.key,
      ParamIdx: parameter.ParamIdx + 1,
    }));
    const fake = fakeDb({ parameter_catalog: oldCatalog });
    await ensureFleetInDatabase(fake.db, createFleet(10));
    const site001 = fake
      .rows("parameter_catalog")
      .filter((row) => row.tenantId === "tenant-001" && row.siteId === "site-001")
      .map((row) => ({ key: row.key, ParamIdx: row.ParamIdx }))
      .sort((a, b) => a.ParamIdx - b.ParamIdx);
    expect(site001).toEqual(config.parameters.map(({ key, ParamIdx }) => ({ key, ParamIdx })));
  });
});
