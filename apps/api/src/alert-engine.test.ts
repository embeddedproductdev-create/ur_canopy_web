import { describe, expect, it } from "vitest";
import { createAlertEngine } from "./alert-engine.js";
import { MemoryMeterStore } from "./memory-store.js";
import type { AcUnitRecord, CommandRecord } from "./types.js";

const NOW = new Date("2026-11-26T10:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

function setup() {
  const store = new MemoryMeterStore();
  store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Poonam", state: "Maharashtra", city: "Pune", zone: "West" });
  let counter = 0;
  const engine = createAlertEngine({ store, now: () => NOW, newId: () => `ALR-${(counter += 1)}` });
  return { store, engine };
}

function unit(overrides: Partial<AcUnitRecord> = {}): AcUnitRecord {
  return {
    acId: "ac-1",
    tenantId: "tenant-001",
    siteId: "site-001",
    name: "AC 01",
    GwySerNo: "GWY-1",
    NodeSerNo: "NODE-1",
    SlaveAddr: 1,
    location: { label: "Hall", lat: null, lng: null },
    enabled: true,
    state: { Power: 1, "AmbientTemperature(Analog)": 24 },
    lastSeenAt: minutesAgo(1),
    createdAt: minutesAgo(1000),
    updatedAt: minutesAgo(1000),
    ...overrides,
  };
}

const open = (store: MemoryMeterStore) => store.alerts.filter((alert) => alert.status !== "resolved");

describe("alert engine", () => {
  it("raises nothing for healthy devices", async () => {
    const { store, engine } = setup();
    store.acUnits.set("ac-1", unit());
    expect(await engine.run()).toEqual({ created: 0, resolved: 0 });
    expect(store.alerts).toHaveLength(0);
  });

  it("raises a device offline alert for an AC silent beyond the online window, once", async () => {
    const { store, engine } = setup();
    store.acUnits.set("ac-1", unit({ lastSeenAt: minutesAgo(20) }));
    await engine.run();
    await engine.run();
    expect(store.alerts).toHaveLength(1);
    expect(store.alerts[0]).toMatchObject({
      tenantId: "tenant-001",
      siteId: "site-001",
      siteName: "Poonam",
      deviceName: "AC 01",
      deviceType: "AC",
      deviceId: "ac-1",
      ruleKey: "device_offline",
      status: "open",
    });
  });

  it("ignores an AC that never reported", async () => {
    const { store, engine } = setup();
    store.acUnits.set("ac-1", unit({ lastSeenAt: null, state: null }));
    await engine.run();
    expect(store.alerts).toHaveLength(0);
  });

  it("resolves the offline alert by itself once the AC reports again", async () => {
    const { store, engine } = setup();
    store.acUnits.set("ac-1", unit({ lastSeenAt: minutesAgo(20) }));
    await engine.run();
    store.acUnits.set("ac-1", unit({ lastSeenAt: minutesAgo(1) }));
    expect(await engine.run()).toEqual({ created: 0, resolved: 1 });
    expect(store.alerts[0]).toMatchObject({ status: "resolved", resolvedAt: NOW });
  });

  it("raises device offline for a meter silent beyond three publish periods", async () => {
    const { store, engine } = setup();
    store.seedMeter({ meterId: "meter-a", tenantId: "tenant-001", siteId: "site-001", GwySerNo: "G", NodeSerNo: "N", SlaveAddr: 1, label: "Main meter", registerTemplate: [], enabled: true });
    store.seedMeterStatus({ tenantId: "tenant-001", meterId: "meter-a", siteId: "site-001", status: "online", lastCommunicationAt: minutesAgo(10) });
    await engine.run();
    expect(store.alerts).toHaveLength(1);
    expect(store.alerts[0]).toMatchObject({ ruleKey: "device_offline", deviceType: "Meter", deviceName: "Main meter", deviceId: "meter-a" });
  });

  it("raises meter communication lost when the meter reports a read error", async () => {
    const { store, engine } = setup();
    store.seedMeter({ meterId: "meter-a", tenantId: "tenant-001", siteId: "site-001", GwySerNo: "G", NodeSerNo: "N", SlaveAddr: 1, registerTemplate: [], enabled: true });
    store.seedMeterStatus({ tenantId: "tenant-001", meterId: "meter-a", siteId: "site-001", status: "communication_lost", lastCommunicationAt: minutesAgo(1) });
    await engine.run();
    expect(open(store).map((alert) => alert.ruleKey)).toEqual(["meter_communication_lost"]);
  });

  it("raises a hazard temperature alert when the room is outside the AC's limits", async () => {
    const { store, engine } = setup();
    store.acUnits.set("ac-1", unit({ details: { hazardMinTemp: 18, hazardMaxTemp: 30 }, state: { Power: 1, "AmbientTemperature(Analog)": 33 } }));
    await engine.run();
    expect(open(store)).toHaveLength(1);
    expect(open(store)[0]).toMatchObject({ ruleKey: "hazard_temperature", severity: "critical", deviceId: "ac-1" });
  });

  it("raises no hazard alert without limits, or while the room is inside them", async () => {
    const { store, engine } = setup();
    store.acUnits.set("ac-1", unit({ state: { Power: 1, "AmbientTemperature(Analog)": 45 } }));
    store.acUnits.set("ac-2", unit({ acId: "ac-2", name: "AC 02", SlaveAddr: 2, details: { hazardMinTemp: 18, hazardMaxTemp: 30 } }));
    await engine.run();
    expect(store.alerts).toHaveLength(0);
  });

  describe("filter cleaning (client answer C1: Upcoming, Due Today, Delayed, Missed)", () => {
    // 26 November 2026, 30-day default interval unless the unit has its own.
    const cleaned = (acId: string, date: string, intervalDays?: number) =>
      unit({
        acId,
        name: acId.toUpperCase(),
        SlaveAddr: Number(acId.slice(-1)),
        details: { filterCleaningDate: date, ...(intervalDays === undefined ? {} : { filterCleaningIntervalDays: intervalDays }) },
      });

    it("raises one alert per stage, with a severity that grows: upcoming info, due today and delayed warning, missed critical", async () => {
      const { store, engine } = setup();
      store.acUnits.set("ac-1", cleaned("ac-1", "2026-10-28")); // due 27 Nov: Upcoming
      store.acUnits.set("ac-2", cleaned("ac-2", "2026-10-27")); // due 26 Nov: Due Today
      store.acUnits.set("ac-3", cleaned("ac-3", "2026-10-22")); // due 21 Nov: Delayed (5 days)
      store.acUnits.set("ac-4", cleaned("ac-4", "2026-10-01")); // due 31 Oct: Missed
      store.acUnits.set("ac-5", cleaned("ac-5", "2026-11-20")); // due 20 Dec: Completed, no alert
      store.acUnits.set("ac-6", cleaned("ac-6", "2026-11-10", 10)); // own interval, due 20 Nov: Delayed (6 days)
      await engine.run();
      expect(open(store).map((alert) => [alert.deviceId, alert.ruleKey, alert.severity]).sort()).toEqual([
        ["ac-1", "filter_cleaning_upcoming", "info"],
        ["ac-2", "filter_cleaning_due_today", "warning"],
        ["ac-3", "filter_cleaning_delayed", "warning"],
        ["ac-4", "filter_cleaning_missed", "critical"],
        ["ac-6", "filter_cleaning_delayed", "warning"],
      ]);
      expect(open(store).find((alert) => alert.deviceId === "ac-1")?.message).toContain("27 Nov");
    });

    it("moves an alert to the next stage as the days pass: the old stage resolves, the new one opens", async () => {
      const store = new MemoryMeterStore();
      store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Poonam", state: "Maharashtra", city: "Pune", zone: "West" });
      store.acUnits.set("ac-1", { ...cleaned("ac-1", "2026-10-28"), lastSeenAt: null });
      let counter = 0;
      const engineOn = (iso: string) => createAlertEngine({ store, now: () => new Date(iso), newId: () => `ALR-${(counter += 1)}` });
      await engineOn("2026-11-26T10:00:00.000Z").run(); // Upcoming
      await engineOn("2026-11-26T10:05:00.000Z").run(); // nothing new
      expect(store.alerts).toHaveLength(1);
      await engineOn("2026-11-27T10:00:00.000Z").run(); // Due Today
      expect(store.alerts.map((alert) => [alert.ruleKey, alert.status])).toEqual([
        ["filter_cleaning_upcoming", "resolved"],
        ["filter_cleaning_due_today", "open"],
      ]);
    });

    it("resolves the alert once a cleaning is recorded, and raises nothing for an AC without a cleaning date", async () => {
      const { store, engine } = setup();
      store.acUnits.set("ac-1", cleaned("ac-1", "2026-10-01"));
      store.acUnits.set("ac-2", unit({ acId: "ac-2", name: "AC 02", SlaveAddr: 2 }));
      await engine.run();
      expect(open(store).map((alert) => alert.ruleKey)).toEqual(["filter_cleaning_missed"]);
      store.acUnits.set("ac-1", cleaned("ac-1", "2026-11-25"));
      await engine.run();
      expect(open(store)).toEqual([]);
    });
  });

  it("raises one alert for a command that failed after its retries, and marks the command", async () => {
    const { store, engine } = setup();
    const command = { commandId: "cmd-1", tenantId: "tenant-001", siteId: "site-001", meterId: "meter-a", Action: "ADD", Label: "Main meter", status: "timeout", createdAt: minutesAgo(5) } as unknown as CommandRecord;
    store.commands.set("cmd-1", command);
    await engine.run();
    await engine.run();
    expect(store.alerts).toHaveLength(1);
    expect(store.alerts[0]).toMatchObject({ ruleKey: "command_failed", deviceId: "meter-a", severity: "critical" });
    expect(store.commands.get("cmd-1")?.alertId).toBe(store.alerts[0]?.id);
  });

  it("does not resolve a command failure by itself", async () => {
    const { store, engine } = setup();
    store.commands.set("cmd-1", { commandId: "cmd-1", tenantId: "tenant-001", siteId: "site-001", meterId: "meter-a", Action: "ADD", status: "failed", createdAt: minutesAgo(5) } as unknown as CommandRecord);
    await engine.run();
    await engine.run();
    expect(open(store)).toHaveLength(1);
  });

  it("raises a new alert when a condition returns after it was resolved", async () => {
    const { store, engine } = setup();
    store.acUnits.set("ac-1", unit({ lastSeenAt: minutesAgo(20) }));
    await engine.run();
    store.acUnits.set("ac-1", unit());
    await engine.run();
    store.acUnits.set("ac-1", unit({ lastSeenAt: minutesAgo(20) }));
    await engine.run();
    expect(store.alerts.map((alert) => alert.status)).toEqual(["resolved", "open"]);
  });
});
