import { validatePacket } from "@energy/contracts";
import type { Db, Document } from "mongodb";
import { describe, expect, it } from "vitest";
import { acStateAt, createAcEvents } from "./ac-units.js";
import { config } from "./config.js";
import { createFleet, ensureFleetInDatabase } from "./fleet.js";

const fleet = createFleet(10);
const units = fleet.acUnits;
const midday = new Date("2026-11-23T09:00:00.000Z");
const night = new Date("2026-11-23T01:00:00.000Z");

describe("simulated AC units", () => {
  it("spreads several units over different locations and sites", () => {
    expect(units.length).toBeGreaterThanOrEqual(5);
    expect(new Set(units.map((unit) => unit.siteId)).size).toBeGreaterThanOrEqual(3);
    expect(new Set(units.map((unit) => unit.location.label)).size).toBe(units.length);
    for (const unit of units) {
      expect(unit.location.lat).toBeGreaterThanOrEqual(-90);
      expect(unit.location.lat).toBeLessThanOrEqual(90);
      expect(unit.location.lng).toBeGreaterThanOrEqual(-180);
      expect(unit.location.lng).toBeLessThanOrEqual(180);
    }
  });

  it("gives every unit its own gateway/node/slave identity and an id the API will derive", () => {
    const identities = units.map((unit) => `${unit.GwySerNo}|${unit.NodeSerNo}|${unit.SlaveAddr}`);
    expect(new Set(identities).size).toBe(units.length);
    for (const unit of units) {
      expect(unit.acId).toBe(`ac-${unit.GwySerNo}-${unit.NodeSerNo}-${unit.SlaveAddr}`);
      expect(unit.SlaveAddr).toBeGreaterThanOrEqual(1);
      expect(unit.SlaveAddr).toBeLessThanOrEqual(247);
    }
  });

  it("attaches each unit to a gateway of its own site, so the API accepts the same registration", () => {
    for (const unit of units) {
      const gateway = config.gateways.find((entry) => entry.GwySerNo === unit.GwySerNo);
      expect(gateway?.siteId).toBe(unit.siteId);
      expect(gateway?.tenantId).toBe(unit.tenantId);
    }
  });
});

describe("the state a simulated AC unit reports", () => {
  const unit = units[0]!;

  it("has the fields the dashboard shows, with the right types", () => {
    const state = acStateAt(unit, midday);
    expect(Object.keys(state).sort()).toEqual(
      ["AmbientTemperature", "FanSpeed", "Mode", "Power", "RoomTemperature", "SetTemperature"],
    );
    expect(typeof state.Power).toBe("string");
    expect(typeof state.Mode).toBe("string");
    expect(typeof state.FanSpeed).toBe("string");
    expect(typeof state.SetTemperature).toBe("number");
    expect(typeof state.RoomTemperature).toBe("number");
    expect(typeof state.AmbientTemperature).toBe("number");
  });

  it("is switched on during the day and off at night, and is the same every time for the same moment", () => {
    expect(acStateAt(unit, midday).Power).toBe("ON");
    expect(acStateAt(unit, night).Power).toBe("OFF");
    expect(acStateAt(unit, midday)).toEqual(acStateAt(unit, midday));
  });

  it("holds the room near the set temperature while on, and lets it drift up while off", () => {
    const on = acStateAt(unit, midday);
    expect(Math.abs(on.RoomTemperature - on.SetTemperature)).toBeLessThanOrEqual(2);
    const off = acStateAt(unit, night);
    expect(off.RoomTemperature).toBeGreaterThan(off.SetTemperature);
  });

  it("differs between units, so the screen shows more than one repeated row", () => {
    const set = new Set(units.map((entry) => acStateAt(entry, midday).SetTemperature));
    expect(set.size).toBeGreaterThan(1);
  });
});

describe("streaming AC state", () => {
  const startAt = Date.parse("2026-11-23T09:00:00.000Z");
  const endAt = startAt + 10 * 60_000;

  it("publishes one report per unit every interval, on that unit's gateway topic", () => {
    const events = createAcEvents(units, startAt, endAt, false);
    const intervalMs = config.simulation.intervalSeconds * 1000;
    const perUnit = Math.ceil((endAt - startAt) / intervalMs);
    expect(events).toHaveLength(units.length * perUnit);
    for (const unit of units) {
      const mine = events.filter((event) => JSON.parse(event.payloadText).SlaveAddr === unit.SlaveAddr && event.topic === `${unit.GwySerNo}/message`);
      expect(mine.length).toBeGreaterThanOrEqual(perUnit);
    }
    expect(events.every((event) => event.deliverAt >= startAt && event.deliverAt < endAt)).toBe(true);
  });

  it("staggers the units so they do not all publish in the same instant", () => {
    const events = createAcEvents(units, startAt, startAt + 60_000, false);
    expect(new Set(events.map((event) => event.deliverAt)).size).toBeGreaterThan(1);
  });

  it("sends packets the ingest contract accepts, naming the unit and its state", () => {
    const [event] = createAcEvents(units, startAt, endAt, false);
    const parsed = JSON.parse(event!.payloadText);
    const result = validatePacket(parsed);
    expect(result.valid).toBe(true);
    expect(parsed).toMatchObject({
      JsonPacketID: 4,
      GwySerNo: expect.any(String),
      NodeSerNo: expect.any(String),
      SlaveAddr: expect.any(Number),
      currACState: expect.objectContaining({ Power: expect.any(String) }),
    });
  });

  it("adds the simulated timestamp only when the simulated clock is on", () => {
    const plain = JSON.parse(createAcEvents(units, startAt, endAt, false)[0]!.payloadText);
    const stamped = JSON.parse(createAcEvents(units, startAt, endAt, true)[0]!.payloadText);
    expect(plain._simTs).toBeUndefined();
    expect(typeof stamped._simTs).toBe("string");
  });
});

// Minimal Db fake: records ac_units writes and applies $setOnInsert like MongoDB does.
function fakeDb() {
  const rows = new Map<string, Document[]>();
  const rowsOf = (name: string) => rows.get(name) ?? (rows.set(name, []), rows.get(name)!);
  const db = {
    collection: (name: string) => ({
      replaceOne: async (filter: Document, document: Document) => {
        const existing = rowsOf(name).find((row) => Object.entries(filter).every(([key, value]) => row[key] === value));
        if (existing) Object.assign(existing, document);
        else rowsOf(name).push({ ...filter, ...document });
      },
      deleteMany: async () => ({ deletedCount: 0 }),
      updateOne: async (filter: Document, update: Document, options: { upsert?: boolean } = {}) => {
        const existing = rowsOf(name).find((row) => Object.entries(filter).every(([key, value]) => row[key] === value));
        if (existing) {
          Object.assign(existing, update.$set ?? {});
        } else if (options.upsert) {
          rowsOf(name).push({ ...filter, ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) });
        }
      },
    }),
  };
  return { db: db as unknown as Db, rows: rowsOf };
}

describe("seeding AC units into MongoDB", () => {
  it("registers every simulated unit with its location, enabled and without a state yet", async () => {
    const fake = fakeDb();
    await ensureFleetInDatabase(fake.db, fleet);
    const stored = fake.rows("ac_units");
    expect(stored).toHaveLength(units.length);
    expect(stored[0]).toMatchObject({
      acId: units[0]!.acId,
      tenantId: units[0]!.tenantId,
      siteId: units[0]!.siteId,
      name: units[0]!.name,
      GwySerNo: units[0]!.GwySerNo,
      SlaveAddr: units[0]!.SlaveAddr,
      location: units[0]!.location,
      enabled: true,
      state: null,
      lastSeenAt: null,
    });
  });

  it("never overwrites what an administrator changed or what ingest recorded when the simulator restarts", async () => {
    const fake = fakeDb();
    await ensureFleetInDatabase(fake.db, fleet);
    const unit = fake.rows("ac_units")[0]!;
    unit.name = "Renamed by an admin";
    unit.enabled = false;
    unit.state = { Power: "ON" };
    unit.lastSeenAt = new Date("2026-11-23T08:00:00.000Z");
    await ensureFleetInDatabase(fake.db, fleet);
    expect(fake.rows("ac_units")).toHaveLength(units.length);
    expect(unit).toMatchObject({ name: "Renamed by an admin", enabled: false, state: { Power: "ON" } });
    expect(unit.lastSeenAt).toEqual(new Date("2026-11-23T08:00:00.000Z"));
  });
});
