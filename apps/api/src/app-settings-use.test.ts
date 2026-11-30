import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAppSettings } from "@energy/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

// The API takes its key values from config/app-settings.json instead of fixed numbers in the code.
const settings = readAppSettings({});

describe("API values come from config/app-settings.json", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("uses the AC offline time, the meter offline time and the filter interval of the file", async () => {
    const { AC_ONLINE_WINDOW_MS } = await import("./ac-state.js");
    const { METER_SILENT_WINDOW_MS, FILTER_CLEANING_CYCLE_DAYS, ALERT_ENGINE_INTERVAL_MS } = await import("./alert-engine.js");
    const { ONLINE_WINDOW_MS, MAX_RANGE_DAYS } = await import("./insights.js");
    const { HAZARD_MIN, HAZARD_MAX } = await import("./ac-service.js");
    expect(AC_ONLINE_WINDOW_MS).toBe(settings.presence.acOfflineAfterSec * 1000);
    expect(METER_SILENT_WINDOW_MS).toBe(settings.presence.meterOfflineAfterSec * 1000);
    expect(ONLINE_WINDOW_MS).toBe(settings.presence.meterOfflineAfterSec * 1000);
    expect(FILTER_CLEANING_CYCLE_DAYS).toBe(settings.alerts.filterCleaningIntervalDays);
    expect(ALERT_ENGINE_INTERVAL_MS).toBe(settings.alerts.engineIntervalSec * 1000);
    expect(MAX_RANGE_DAYS).toBe(settings.reports.maxRangeDays);
    expect([HAZARD_MIN, HAZARD_MAX]).toEqual([settings.alerts.hazardTemperatureMinC, settings.alerts.hazardTemperatureMaxC]);
  });

  it("follows a changed file after a restart (APP_SETTINGS_FILE here)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "api-settings-"));
    const file = join(dir, "settings.json");
    writeFileSync(file, JSON.stringify({ ...settings, presence: { ...settings.presence, acOfflineAfterSec: 420 } }));
    vi.stubEnv("APP_SETTINGS_FILE", file);
    vi.resetModules();
    const { AC_ONLINE_WINDOW_MS } = await import("./ac-state.js");
    expect(AC_ONLINE_WINDOW_MS).toBe(420_000);
  });

  it("takes command retries, timeout and time zone from the file unless the environment overrides them", async () => {
    const { loadConfig } = await import("./config.js");
    const fromFile = loadConfig({ JWT_DEV_SECRET: "x".repeat(32) });
    expect(fromFile).toMatchObject({
      commandRetries: settings.commands.retries,
      commandTimeoutMs: settings.commands.timeoutMs,
      timeZone: settings.reports.timeZone,
    });
    const overridden = loadConfig({ JWT_DEV_SECRET: "x".repeat(32), COMMAND_RETRIES: "3", REPORT_TIME_ZONE: "Asia/Dubai" });
    expect(overridden).toMatchObject({ commandRetries: 3, timeZone: "Asia/Dubai" });
  });
});
