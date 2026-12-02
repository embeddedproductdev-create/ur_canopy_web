import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The key values of config/app-settings.json (described in config/app-settings.schema.json). */
export interface AppSettings {
  presence: {
    acHeartbeatSec: number;
    acOfflineAfterSec: number;
    meterPublishPeriodSec: number;
    meterOfflineAfterSec: number;
    siteStaleAfterSec: number;
    packetFreshSec: number;
  };
  commands: { retries: number; timeoutMs: number };
  alerts: {
    engineIntervalSec: number;
    hazardTemperatureMinC: number;
    hazardTemperatureMaxC: number;
  };
  /** Filter cleaning schedule (client answer C1). */
  filterCleaning: { defaultIntervalDays: number; upcomingWithinDays: number; missedAfterDaysLate: number };
  ingest: { duplicateWindowHours: number };
  /** Node-RED "Auto traffic" tab: how often it plays a fault (local test data). */
  autoTraffic: {
    faultsEnabled: boolean;
    meterFaultEveryMin: number;
    silentDeviceEveryMin: number;
    hazardEveryMin: number;
    malformedEveryMin: number;
  };
  reports: { timeZone: string; maxRangeDays: number };
  ui: { alertsPageSize: number; locationRefreshSec: number; frequencyGaugeMinHz: number; frequencyGaugeMaxHz: number };
  planned: {
    co2: { emissionFactorKgPerKwh: number; source: string };
    abnormalConsumptionDeviationPercent: { warning: number; high: number; critical: number };
  };
}

/** config/app-settings.json at the repository root (two levels above packages/contracts/src or dist). */
const DEFAULT_FILE = fileURLToPath(new URL("../../../config/app-settings.json", import.meta.url));

type Path = string;

function section(value: unknown, path: Path): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`App settings: ${path} must be an object`);
  }
  return value as Record<string, unknown>;
}

function count(parent: Record<string, unknown>, key: string, path: Path, minimum: number): number {
  const value = parent[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    throw new Error(`App settings: ${path}.${key} must be a whole number of at least ${minimum}`);
  }
  return value;
}

function decimal(parent: Record<string, unknown>, key: string, path: Path): number {
  const value = parent[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`App settings: ${path}.${key} must be a number`);
  }
  return value;
}

function flag(parent: Record<string, unknown>, key: string, path: Path): boolean {
  const value = parent[key];
  if (typeof value !== "boolean") throw new Error(`App settings: ${path}.${key} must be true or false`);
  return value;
}

function text(parent: Record<string, unknown>, key: string, path: Path): string {
  const value = parent[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`App settings: ${path}.${key} must be a non-empty text`);
  }
  return value;
}

/** Checks a settings object and returns it typed; the error names the first wrong value. */
export function parseAppSettings(raw: unknown): AppSettings {
  const root = section(raw, "settings");
  const presence = section(root.presence, "presence");
  const commands = section(root.commands, "commands");
  const alerts = section(root.alerts, "alerts");
  const ingest = section(root.ingest, "ingest");
  const reports = section(root.reports, "reports");
  const ui = section(root.ui, "ui");
  const auto = section(root.autoTraffic, "autoTraffic");
  const filter = section(root.filterCleaning, "filterCleaning");
  const planned = section(root.planned, "planned");
  const co2 = section(planned.co2, "planned.co2");
  const abnormal = section(planned.abnormalConsumptionDeviationPercent, "planned.abnormalConsumptionDeviationPercent");

  const settings: AppSettings = {
    presence: {
      acHeartbeatSec: count(presence, "acHeartbeatSec", "presence", 1),
      acOfflineAfterSec: count(presence, "acOfflineAfterSec", "presence", 1),
      meterPublishPeriodSec: count(presence, "meterPublishPeriodSec", "presence", 10),
      meterOfflineAfterSec: count(presence, "meterOfflineAfterSec", "presence", 1),
      siteStaleAfterSec: count(presence, "siteStaleAfterSec", "presence", 1),
      packetFreshSec: count(presence, "packetFreshSec", "presence", 1),
    },
    commands: {
      retries: count(commands, "retries", "commands", 0),
      timeoutMs: count(commands, "timeoutMs", "commands", 1),
    },
    alerts: {
      engineIntervalSec: count(alerts, "engineIntervalSec", "alerts", 1),
      hazardTemperatureMinC: decimal(alerts, "hazardTemperatureMinC", "alerts"),
      hazardTemperatureMaxC: decimal(alerts, "hazardTemperatureMaxC", "alerts"),
    },
    filterCleaning: {
      defaultIntervalDays: count(filter, "defaultIntervalDays", "filterCleaning", 1),
      upcomingWithinDays: count(filter, "upcomingWithinDays", "filterCleaning", 0),
      missedAfterDaysLate: count(filter, "missedAfterDaysLate", "filterCleaning", 0),
    },
    ingest: { duplicateWindowHours: count(ingest, "duplicateWindowHours", "ingest", 1) },
    reports: {
      timeZone: text(reports, "timeZone", "reports"),
      maxRangeDays: count(reports, "maxRangeDays", "reports", 1),
    },
    autoTraffic: {
      faultsEnabled: flag(auto, "faultsEnabled", "autoTraffic"),
      meterFaultEveryMin: count(auto, "meterFaultEveryMin", "autoTraffic", 1),
      silentDeviceEveryMin: count(auto, "silentDeviceEveryMin", "autoTraffic", 1),
      hazardEveryMin: count(auto, "hazardEveryMin", "autoTraffic", 1),
      malformedEveryMin: count(auto, "malformedEveryMin", "autoTraffic", 1),
    },
    ui: {
      alertsPageSize: count(ui, "alertsPageSize", "ui", 1),
      locationRefreshSec: count(ui, "locationRefreshSec", "ui", 1),
      frequencyGaugeMinHz: decimal(ui, "frequencyGaugeMinHz", "ui"),
      frequencyGaugeMaxHz: decimal(ui, "frequencyGaugeMaxHz", "ui"),
    },
    planned: {
      co2: {
        emissionFactorKgPerKwh: decimal(co2, "emissionFactorKgPerKwh", "planned.co2"),
        source: text(co2, "source", "planned.co2"),
      },
      abnormalConsumptionDeviationPercent: {
        warning: decimal(abnormal, "warning", "planned.abnormalConsumptionDeviationPercent"),
        high: decimal(abnormal, "high", "planned.abnormalConsumptionDeviationPercent"),
        critical: decimal(abnormal, "critical", "planned.abnormalConsumptionDeviationPercent"),
      },
    },
  };
  if (settings.presence.acOfflineAfterSec <= settings.presence.acHeartbeatSec) {
    throw new Error("App settings: presence.acOfflineAfterSec must be longer than presence.acHeartbeatSec");
  }
  if (settings.alerts.hazardTemperatureMinC >= settings.alerts.hazardTemperatureMaxC) {
    throw new Error("App settings: alerts.hazardTemperatureMinC must be below alerts.hazardTemperatureMaxC");
  }
  return settings;
}

function envCount(env: Record<string, string | undefined>, name: string, minimum: number): number | undefined {
  const value = env[name];
  if (value === undefined || value.trim() === "") return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum) {
    throw new Error(`${name} must be a whole number of at least ${minimum} (got "${value}")`);
  }
  return parsed;
}

/**
 * Reads config/app-settings.json (or APP_SETTINGS_FILE) and applies the deployment overrides from the
 * environment: COMMAND_RETRIES, COMMAND_TIMEOUT_MS and REPORT_TIME_ZONE.
 */
export function readAppSettings(env: Record<string, string | undefined> = process.env): AppSettings {
  const file = env.APP_SETTINGS_FILE?.trim() || DEFAULT_FILE;
  const settings = parseAppSettings(JSON.parse(readFileSync(file, "utf8")) as unknown);
  const retries = envCount(env, "COMMAND_RETRIES", 0);
  const timeoutMs = envCount(env, "COMMAND_TIMEOUT_MS", 1);
  const timeZone = env.REPORT_TIME_ZONE?.trim();
  return {
    ...settings,
    commands: {
      retries: retries ?? settings.commands.retries,
      timeoutMs: timeoutMs ?? settings.commands.timeoutMs,
    },
    reports: { ...settings.reports, ...(timeZone ? { timeZone } : {}) },
  };
}

let cached: AppSettings | undefined;

/** The settings of this process, read once (restart the service after changing the file). */
export function appSettings(): AppSettings {
  cached ??= readAppSettings();
  return cached;
}
