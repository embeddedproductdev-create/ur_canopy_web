import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAppSettings, readAppSettings } from "./app-settings.js";

describe("application settings (config/app-settings.json)", () => {
  it("reads the checked-in file with today's values", () => {
    const settings = readAppSettings({});
    expect(settings.presence).toEqual({
      acHeartbeatSec: 300,
      acOfflineAfterSec: 360,
      meterPublishPeriodSec: 60,
      meterOfflineAfterSec: 180,
      siteStaleAfterSec: 600,
      packetFreshSec: 600,
    });
    expect(settings.commands).toEqual({ retries: 0, timeoutMs: 30000 });
    expect(settings.alerts).toEqual({
      engineIntervalSec: 60,
      hazardTemperatureMinC: 10,
      hazardTemperatureMaxC: 40,
    });
    // Client answer C1: default 30 days, Upcoming within 7 days, Delayed up to 7 days late, then Missed.
    expect(settings.filterCleaning).toEqual({ defaultIntervalDays: 30, upcomingWithinDays: 7, missedAfterDaysLate: 7 });
    expect(settings.ingest).toEqual({ duplicateWindowHours: 24 });
    expect(settings.autoTraffic).toEqual({ faultsEnabled: true, meterFaultEveryMin: 7, silentDeviceEveryMin: 25, hazardEveryMin: 17, malformedEveryMin: 11 });
    expect(settings.reports).toEqual({ timeZone: "Asia/Kolkata", maxRangeDays: 366 });
  });

  it("lets the deployment override the command and time-zone values through environment variables", () => {
    const settings = readAppSettings({ COMMAND_RETRIES: "3", COMMAND_TIMEOUT_MS: "45000", REPORT_TIME_ZONE: "Asia/Dubai" });
    expect(settings.commands).toEqual({ retries: 3, timeoutMs: 45000 });
    expect(settings.reports.timeZone).toBe("Asia/Dubai");
  });

  it("reads another file when APP_SETTINGS_FILE names one", () => {
    const base = readAppSettings({});
    const dir = mkdtempSync(join(tmpdir(), "settings-"));
    const file = join(dir, "custom.json");
    writeFileSync(file, JSON.stringify({ ...base, presence: { ...base.presence, acOfflineAfterSec: 420 } }));
    expect(readAppSettings({ APP_SETTINGS_FILE: file }).presence.acOfflineAfterSec).toBe(420);
  });

  it("refuses a missing or invalid value and names it", () => {
    const base = readAppSettings({});
    expect(() => parseAppSettings({ ...base, presence: { ...base.presence, acOfflineAfterSec: -1 } })).toThrow(/presence.acOfflineAfterSec/);
    expect(() => parseAppSettings({ ...base, commands: { retries: 1 } })).toThrow(/commands.timeoutMs/);
    expect(() => parseAppSettings({ ...base, reports: { ...base.reports, timeZone: "" } })).toThrow(/reports.timeZone/);
    expect(() => readAppSettings({ COMMAND_RETRIES: "many" })).toThrow(/COMMAND_RETRIES/);
    expect(() => parseAppSettings({ ...base, autoTraffic: { ...base.autoTraffic, malformedEveryMin: 0 } })).toThrow(/autoTraffic.malformedEveryMin/);
    expect(() => parseAppSettings({ ...base, autoTraffic: { ...base.autoTraffic, faultsEnabled: "yes" } })).toThrow(/autoTraffic.faultsEnabled/);
    expect(() => parseAppSettings({ ...base, filterCleaning: { ...base.filterCleaning, defaultIntervalDays: 0 } })).toThrow(/filterCleaning.defaultIntervalDays/);
  });

  it("refuses an AC offline time that is not longer than the heartbeat", () => {
    const base = readAppSettings({});
    expect(() => parseAppSettings({ ...base, presence: { ...base.presence, acOfflineAfterSec: 300 } })).toThrow(/acOfflineAfterSec/);
  });

  it("keeps the values the client gave for modules not built yet, clearly apart", () => {
    const planned = readAppSettings({}).planned;
    expect(planned).not.toHaveProperty("filterCleaning");
    expect(planned.co2).toEqual({ emissionFactorKgPerKwh: 0.716, source: "CEA grid emission factor (provisional, to be validated)" });
    expect(planned.abnormalConsumptionDeviationPercent).toEqual({ warning: 10, high: 20, critical: 30 });
  });
});
