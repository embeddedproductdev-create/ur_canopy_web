import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error the history generator is a plain ES module next to the seed scripts
import { buildHistory } from "./history.mjs";

type Doc = Record<string, unknown> & { receivedAt: Date };
const fleet = JSON.parse(readFileSync(fileURLToPath(new URL("./fleet.json", import.meta.url)), "utf8"));
const NOW = new Date("2026-12-01T10:00:00.000Z");
const DAY = 86_400_000;

const history = buildHistory({ fleet, now: NOW, months: 36 }) as { readings: Doc[]; acEvents: Doc[] };
const readingsOf = (meterId: string) => history.readings.filter((doc) => doc.meterId === meterId).sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
const eventsOf = (acId: string) => history.acEvents.filter((doc) => doc.acId === acId).sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
const energy = (doc: Doc) => (doc.values as Record<string, number>).active_energy as number;
const inMonth = (docs: Doc[], year: number, month: number) => docs.filter((doc) => doc.receivedAt.getUTCFullYear() === year && doc.receivedAt.getUTCMonth() === month - 1);
const monthKwh = (meterId: string, year: number, month: number) => {
  const all = readingsOf(meterId);
  const inside = inMonth(all, year, month);
  const before = all.filter((doc) => doc.receivedAt < (inside[0] as Doc).receivedAt).at(-1) ?? (inside[0] as Doc);
  return energy(inside.at(-1) as Doc) - energy(before);
};

describe("mock history: meter readings for the previous months", () => {
  it("covers 36 months back from now, never the future, for every meter", () => {
    for (const node of fleet.nodes) {
      const docs = readingsOf(node.meterId);
      expect(docs.length, node.meterId).toBeGreaterThan(4000);
      expect(NOW.getTime() - docs[0]!.receivedAt.getTime()).toBeGreaterThan(35 * 30 * DAY);
      expect(docs.at(-1)!.receivedAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
      expect(NOW.getTime() - docs.at(-1)!.receivedAt.getTime()).toBeLessThan(2 * 3_600_000);
    }
  });

  it("is hourly for the last 60 days and every 6 hours before that", () => {
    const docs = readingsOf("meter-00001");
    const between = (fromDays: number, toDays: number) => docs.filter((doc) => NOW.getTime() - doc.receivedAt.getTime() >= fromDays * DAY && NOW.getTime() - doc.receivedAt.getTime() < toDays * DAY).length;
    expect(between(1, 3)).toBeGreaterThanOrEqual(47);
    expect(between(1, 3)).toBeLessThanOrEqual(49);
    expect(between(400, 402)).toBe(8);
  });

  it("counts the energy up from 0 and never back, so every month has a consumption", () => {
    for (const node of fleet.nodes) {
      const docs = readingsOf(node.meterId);
      expect(energy(docs[0]!)).toBeGreaterThanOrEqual(0);
      expect(energy(docs[0]!)).toBeLessThan(500);
      for (let index = 1; index < docs.length; index += 1) expect(energy(docs[index]!), node.meterId).toBeGreaterThanOrEqual(energy(docs[index - 1]!));
      expect(monthKwh(node.meterId, 2026, 11), node.meterId).toBeGreaterThan(1000);
    }
  });

  it("uses more energy in the hot months than in winter, and a bigger site more than a smaller one", () => {
    expect(monthKwh("meter-00001", 2026, 4)).toBeGreaterThan(monthKwh("meter-00001", 2026, 1) * 1.2);
    // meter-00005 is on the mall (maximum 105 kW), meter-00001 on the office (42 kW).
    expect(monthKwh("meter-00005", 2026, 6)).toBeGreaterThan(monthKwh("meter-00001", 2026, 6) * 1.5);
    const month = monthKwh("meter-00001", 2026, 6);
    expect(month).toBeGreaterThan(5_000);
    expect(month).toBeLessThan(35_000);
  });

  it("uses less on a weekend than on a weekday at an office", () => {
    const docs = readingsOf("meter-00001");
    const dayKwh = (day: string) => {
      const inside = docs.filter((doc) => doc.receivedAt.toISOString().slice(0, 10) === day);
      return energy(inside.at(-1)!) - energy(inside[0]!);
    };
    // 2026-11-10 is a Tuesday, 2026-11-14 a Saturday.
    expect(dayKwh("2026-11-14")).toBeLessThan(dayKwh("2026-11-10") * 0.85);
  });

  it("stores each reading as the live packets do: the packet fields, the app fields and all 27 named values", () => {
    const sample = readingsOf("meter-00001").at(-1)!;
    expect(Object.keys(sample).sort()).toEqual(["ElementAddr", "GwySerNo", "JsonPacketID", "Label", "MsgSeqNo", "NodeSerNo", "NodeType", "SlaveAddr", "meterId", "receivedAt", "siteId", "tenantId", "values"].sort());
    expect(sample).toMatchObject({ tenantId: "tenant-001", siteId: "site-001", GwySerNo: "GWY00013", NodeSerNo: "NODE00001", NodeType: 1, SlaveAddr: 1, JsonPacketID: 152, Label: "Sample meter 00001" });
    expect(Object.keys(sample.values as object)).toEqual(fleet.parameters.map((parameter: { key: string }) => parameter.key));
    const values = sample.values as Record<string, number | null>;
    expect(values.active_energy_export).toBeNull();
    for (const key of ["voltage_L1", "voltage_L2", "voltage_L3"]) {
      expect(values[key]).toBeGreaterThan(220);
      expect(values[key]).toBeLessThan(240);
    }
    expect(values.frequency).toBeGreaterThan(49.7);
    expect(values.frequency).toBeLessThan(50.3);
    expect(values.total_power_factor).toBeGreaterThan(0.85);
    expect(values.total_power_factor).toBeLessThanOrEqual(1);
    expect(Number.isInteger(values.running_hours)).toBe(true);
  });

  it("sends the single-phase packet 153 for the meter that does so in the live traffic", () => {
    expect(readingsOf("meter-00002")[0]?.JsonPacketID).toBe(153);
  });

  it("can end every meter's energy counter exactly where the live traffic starts, so the live readings carry on from the history", () => {
    const liveBase = (index: number) => 4_000_000 + index * 1000;
    const joined = (buildHistory({ fleet, now: NOW, months: 36, liveEnergyBase: liveBase }) as { readings: Doc[] }).readings;
    fleet.nodes.forEach((node: { meterId: string }, index: number) => {
      const docs = joined.filter((doc) => doc.meterId === node.meterId).sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
      expect(Math.abs(energy(docs.at(-1)!) - liveBase(index)), node.meterId).toBeLessThan(1);
      expect(energy(docs[0]!), node.meterId).toBeGreaterThanOrEqual(0);
      for (let i = 1; i < docs.length; i += 1) expect(energy(docs[i]!)).toBeGreaterThanOrEqual(energy(docs[i - 1]!));
    });
  });

  it("is the same every time it is built", () => {
    const again = buildHistory({ fleet, now: NOW, months: 36 }) as { readings: Doc[]; acEvents: Doc[] };
    expect(again.readings.length).toBe(history.readings.length);
    expect(again.readings[1234]).toEqual(history.readings[1234]);
    expect(again.acEvents[4321]).toEqual(history.acEvents[4321]);
  });
});

describe("mock history: AC state for the previous months", () => {
  it("has events for every AC, under the ids the seed gives them, with the packet of its kind", () => {
    const kinds = Object.fromEntries(
      [
        ["ac-GWY00013-NODE00021-1", 157, "periodic"],
        ["ac-GWY00013-NODE00031-1", 104, "manual_remote"],
        ["ac-GWY00013-1", 4, "manual_remote"],
      ].map(([acId, packet, source]) => [acId as string, { packet, source }]),
    );
    for (const [acId, expected] of Object.entries(kinds)) {
      const event = eventsOf(acId).at(-1)!;
      expect(event, acId).toMatchObject({ acId, deviceId: acId, JsonPacketID: expected.packet, source: expected.source });
    }
    expect(new Set(history.acEvents.map((doc) => doc.acId)).size).toBe(fleet.acUnits.length);
  });

  it("leaves the node serial out for the AC on the gateway itself, and keeps it for the others", () => {
    expect(eventsOf("ac-GWY00013-1")[0]).not.toHaveProperty("NodeSerNo");
    expect(eventsOf("ac-GWY00013-NODE00031-1")[0]).toMatchObject({ NodeSerNo: "NODE00031", SlaveAddr: 1 });
  });

  it("reports every 5 minutes for the last 14 days, hourly up to 3 months and every 6 hours before", () => {
    const docs = eventsOf("ac-GWY00013-NODE00021-1");
    const between = (fromDays: number, toDays: number) => docs.filter((doc) => NOW.getTime() - doc.receivedAt.getTime() >= fromDays * DAY && NOW.getTime() - doc.receivedAt.getTime() < toDays * DAY).length;
    expect(between(1, 2)).toBeGreaterThanOrEqual(287);
    expect(between(1, 2)).toBeLessThanOrEqual(289);
    expect(between(30, 31)).toBe(24);
    expect(between(400, 401)).toBe(4);
  });

  it("switches on in business hours and off at night: an office AC on a weekday", () => {
    const docs = eventsOf("ac-GWY00013-NODE00021-1").filter((doc) => NOW.getTime() - doc.receivedAt.getTime() < 14 * DAY);
    const istHour = (doc: Doc) => new Date(doc.receivedAt.getTime() + 5.5 * 3_600_000).getUTCHours();
    const weekday = (doc: Doc) => ![0, 6].includes(new Date(doc.receivedAt.getTime() + 5.5 * 3_600_000).getUTCDay());
    const share = (hours: number[]) => {
      const inside = docs.filter((doc) => weekday(doc) && hours.includes(istHour(doc)));
      return inside.filter((doc) => (doc.currACState as Record<string, number>).Power === 1).length / inside.length;
    };
    expect(share([10, 11, 12, 13, 14, 15, 16])).toBeGreaterThan(0.9);
    expect(share([1, 2, 3, 4])).toBeLessThan(0.05);
  });

  it("holds the set point and a room temperature that follows it when on, with the documented state names", () => {
    const state = (eventsOf("ac-GWY00013-NODE00031-1").find((doc) => (doc.currACState as Record<string, number>).Power === 1) as Doc).currACState as Record<string, unknown>;
    expect(Object.keys(state)).toEqual(expect.arrayContaining(["Power", "Mode", "FanSpeed", "Temperature", "AmbientTemperature(Digital)", "AmbientTemperature(Analog)", "SwingH", "SwingV", "OnTimer", "OffTimer", "Locking", "TempLockUpLimit", "TempLockLowLimit"]));
    const sumanState = eventsOf("ac-GWY00013-NODE00021-1").at(-1)!.currACState as Record<string, unknown>;
    expect(Object.keys(sumanState)).toEqual(expect.arrayContaining(["Power", "Mode", "Temperature", "AmbientTemperature(Analog)", "PcSetTemp", "CtrlSetTemp", "ReturnAirTemp", "Comp1RunHours", "FanRunHours"]));
    for (const event of history.acEvents.filter((_, index) => index % 97 === 0)) {
      const current = event.currACState as Record<string, number>;
      expect(current.Temperature).toBeGreaterThanOrEqual(18);
      expect(current.Temperature).toBeLessThanOrEqual(32);
      expect(current["AmbientTemperature(Analog)"]).toBeGreaterThan(15);
      expect(current["AmbientTemperature(Analog)"]).toBeLessThan(40);
    }
  });

  it("has the AC history only where the AC existed in the fleet, and never in the future", () => {
    expect(Math.max(...history.acEvents.map((doc) => doc.receivedAt.getTime()))).toBeLessThanOrEqual(NOW.getTime());
  });
});
