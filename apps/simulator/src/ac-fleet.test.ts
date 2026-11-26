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

  it("has the fields of the MQTT AC control specification, with the right types", () => {
    const state = acStateAt(unit, midday);
    expect(Object.keys(state).sort()).toEqual(
      [
        "AmbientTemperature(Analog)",
        "FanSpeed",
        "Locking",
        "Mode",
        "OffTimer",
        "OnTimer",
        "Power",
        "SwingH",
        "SwingV",
        "Temperature",
        "TempLockLowLimit",
        "TempLockUpLimit",
      ].sort(),
    );
    expect([0, 1]).toContain(state.Power);
    expect(["Cool", "Hot", "Auto", "Dry", "Fan"]).toContain(state.Mode);
    expect(Number.isInteger(state.FanSpeed)).toBe(true);
    expect(typeof state.Temperature).toBe("number");
    expect(typeof state["AmbientTemperature(Analog)"]).toBe("number");
  });

  it("is switched on during the day and off at night, and is the same every time for the same moment", () => {
    expect(acStateAt(unit, midday).Power).toBe(1);
    expect(acStateAt(unit, night).Power).toBe(0);
    expect(acStateAt(unit, midday)).toEqual(acStateAt(unit, midday));
  });

  it("holds the room near the set temperature while on, and lets it drift up while off", () => {
    const on = acStateAt(unit, midday);
    expect(Math.abs(on["AmbientTemperature(Analog)"] - on.Temperature)).toBeLessThanOrEqual(2);
    const off = acStateAt(unit, night);
    expect(off["AmbientTemperature(Analog)"]).toBeGreaterThan(off.Temperature);
  });

  it("differs between units, so the screen shows more than one repeated row", () => {
    const set = new Set(units.map((entry) => acStateAt(entry, midday).Temperature));
    expect(set.size).toBeGreaterThan(1);
  });
});

describe("streaming AC state", () => {
  const startAt = Date.parse("2026-11-23T09:00:00.000Z");
  const endAt = startAt + 10 * 60_000;

  it("publishes a status per unit every publish period (60 s by default), on that unit's gateway topic", () => {
    expect(config.simulation.intervalSeconds).toBe(60);
    const events = createAcEvents(units, startAt, endAt, false);
    const intervalMs = config.simulation.intervalSeconds * 1000;
    const perUnit = Math.ceil((endAt - startAt) / intervalMs);
    expect(events.length).toBeGreaterThanOrEqual(units.length * perUnit);
    for (const unit of units) {
      const mine = events.filter((event) => JSON.parse(event.payloadText).SlaveAddr === unit.SlaveAddr && event.topic === `${unit.GwySerNo}/message`);
      expect(mine.length).toBeGreaterThanOrEqual(perUnit);
    }
    expect(events.every((event) => event.deliverAt >= startAt && event.deliverAt < endAt)).toBe(true);
  });

  it("also publishes at the minute a unit switches on or off, with the new power state", () => {
    const unit = units[0]!;
    const minute = 60_000;
    const dayStart = Date.parse("2026-11-23T00:00:00.000Z");
    let flipAt = -1;
    for (let at = dayStart + minute; at < dayStart + 24 * 60 * minute; at += minute) {
      if (acStateAt(unit, new Date(at)).Power !== acStateAt(unit, new Date(at - minute)).Power) {
        flipAt = at;
        break;
      }
    }
    expect(flipAt).toBeGreaterThan(0);
    const events = createAcEvents([unit], flipAt - 30 * minute, flipAt + 30 * minute, false);
    const atFlip = events.filter((event) => event.deliverAt === flipAt);
    expect(atFlip).toHaveLength(1);
    const power = acStateAt(unit, new Date(flipAt)).Power;
    const packet = JSON.parse(atFlip[0]!.payloadText);
    expect(packet.FanStatus).toBe(power);
    expect(packet.CompressorStatus).toBe(power);
  });

  it("staggers the units so they do not all publish in the same instant", () => {
    const events = createAcEvents(units, startAt, startAt + 5 * 60_000, false);
    expect(new Set(events.map((event) => event.deliverAt)).size).toBeGreaterThan(1);
  });

  it("sends packets the ingest contract accepts, naming the unit and its state", () => {
    const [event] = createAcEvents(units, startAt, endAt, false);
    const parsed = JSON.parse(event!.payloadText);
    const result = validatePacket(parsed);
    expect(result.valid).toBe(true);
    expect(parsed).toMatchObject({
      JsonPacketID: 157,
      NodeType: 1,
      GwySerNo: expect.any(String),
      NodeSerNo: expect.any(String),
      ElementAddr: expect.any(Number),
      SlaveAddr: expect.any(Number),
      Label: expect.any(String),
      IsEventDriven: expect.any(Boolean),
      CtrlSetTemp: expect.any(Number),
      ReturnAirTemp: expect.any(Number),
      CompressorStatus: expect.any(Number),
      FanStatus: expect.any(Number),
      Comp1RunHours: expect.any(Number),
      ErrorCode: 0,
    });
    expect(parsed.currACState).toBeUndefined();
  });

  it("reports temperatures the way a Suman controller does: tenths of a degree Celsius", () => {
    const unit = units[0]!;
    const [event] = createAcEvents([unit], startAt, startAt + 60_000, false);
    const packet = JSON.parse(event!.payloadText);
    const state = acStateAt(unit, new Date(event!.deliverAt));
    expect(packet.CtrlSetTemp).toBe(Math.round(state.Temperature * 10));
    expect(packet.ReturnAirTemp).toBe(Math.round(state["AmbientTemperature(Analog)"] * 10));
  });

  it("keeps the label within the 19 characters the device allows", () => {
    for (const unit of units) {
      const [event] = createAcEvents([unit], startAt, startAt + 60_000, false);
      expect(JSON.parse(event!.payloadText).Label.length).toBeLessThanOrEqual(19);
    }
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
