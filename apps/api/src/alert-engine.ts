import { randomUUID } from "node:crypto";
import { appSettings } from "@energy/contracts";
import { AC_ONLINE_WINDOW_MS, acIsOnline, toAcStateView } from "./ac-state.js";
import type { AlertStore, InsightsStore } from "./ports.js";
import type { AcUnitRecord, AlertRecord, AlertRuleKey, AlertSeverity, Claims } from "./types.js";

// Values from config/app-settings.json.
/** A meter is silent after presence.meterOfflineAfterSec (three publish periods). */
export const METER_SILENT_WINDOW_MS = appSettings().presence.meterOfflineAfterSec * 1000;
/** "Filter cleaning due" is raised this many days after the last cleaning (alerts.filterCleaningIntervalDays). */
export const FILTER_CLEANING_CYCLE_DAYS = appSettings().alerts.filterCleaningIntervalDays;
/** How often the rules are checked (alerts.engineIntervalSec). */
export const ALERT_ENGINE_INTERVAL_MS = appSettings().alerts.engineIntervalSec * 1000;

const DAY_MS = 86_400_000;

export type AlertEngineStore = Pick<InsightsStore, "listSites" | "listAcUnits" | "listMeters" | "listMeterStatuses" | "listAlerts"> & AlertStore;

export interface AlertEngineDeps {
  store: AlertEngineStore;
  now?: () => Date;
  newId?: () => string;
}

/** A condition that is true right now; one alert is kept open for it. */
interface Finding {
  ruleKey: AlertRuleKey;
  deviceId: string;
  siteId: string;
  deviceName: string;
  deviceType: string;
  category: string;
  message: string;
  severity: AlertSeverity;
}

/** Rules whose alert closes itself when the condition clears. A command failure is an event: it stays until handled. */
const SELF_RESOLVING: readonly AlertRuleKey[] = ["device_offline", "meter_communication_lost", "hazard_temperature", "filter_cleaning_due"];

export interface AlertEngine {
  /** One pass over every company: raises alerts for new conditions and resolves the ones that cleared. */
  run(): Promise<{ created: number; resolved: number }>;
  /** Runs once a minute until the returned function is called. */
  start(intervalMs?: number): () => void;
}

export function createAlertEngine(deps: AlertEngineDeps): AlertEngine {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => `ALR-${randomUUID().slice(0, 8).toUpperCase()}`);

  function acFindings(unit: AcUnitRecord, at: Date): Finding[] {
    const base = { deviceId: unit.acId, siteId: unit.siteId, deviceName: unit.name, deviceType: "AC" };
    const findings: Finding[] = [];
    const online = acIsOnline(unit, at, AC_ONLINE_WINDOW_MS);
    if (unit.lastSeenAt !== null && !online) {
      const minutes = Math.round((at.getTime() - unit.lastSeenAt.getTime()) / 60_000);
      findings.push({ ...base, ruleKey: "device_offline", category: "Device offline", severity: "warning", message: `${unit.name} has not reported for ${minutes} minutes.` });
    }
    const room = toAcStateView(unit.state)?.roomTemperature ?? null;
    const { hazardMinTemp, hazardMaxTemp, filterCleaningDate } = unit.details ?? {};
    if (online && room !== null) {
      if (typeof hazardMaxTemp === "number" && room > hazardMaxTemp) {
        findings.push({ ...base, ruleKey: "hazard_temperature", category: "Hazard temperature", severity: "critical", message: `${unit.name} room temperature ${room} °C is above the hazard limit of ${hazardMaxTemp} °C.` });
      } else if (typeof hazardMinTemp === "number" && room < hazardMinTemp) {
        findings.push({ ...base, ruleKey: "hazard_temperature", category: "Hazard temperature", severity: "critical", message: `${unit.name} room temperature ${room} °C is below the hazard limit of ${hazardMinTemp} °C.` });
      }
    }
    if (typeof filterCleaningDate === "string") {
      const cleaned = Date.parse(`${filterCleaningDate}T00:00:00Z`);
      if (!Number.isNaN(cleaned) && at.getTime() - cleaned > FILTER_CLEANING_CYCLE_DAYS * DAY_MS) {
        findings.push({ ...base, ruleKey: "filter_cleaning_due", category: "Filter cleaning due", severity: "warning", message: `${unit.name} filter was last cleaned on ${filterCleaningDate}; cleaning is due.` });
      }
    }
    return findings;
  }

  async function runTenant(tenantId: string, at: Date): Promise<{ created: number; resolved: number }> {
    const claims: Claims = { tenantId, role: "company_admin", siteIds: [] };
    const sites = await store.listSites(claims);
    const siteIds = sites.map((site) => site.id);
    const siteName = new Map(sites.map((site) => [site.id, site.name]));
    const [units, meters, statuses, existing, commands] = await Promise.all([
      store.listAcUnits(tenantId, null),
      store.listMeters(tenantId, null),
      store.listMeterStatuses(tenantId, siteIds),
      store.listAlerts(claims, { status: "all", search: "" }),
      store.listUnalertedFailedCommands(tenantId),
    ]);

    const findings: Finding[] = units.flatMap((unit) => acFindings(unit, at));
    const meterById = new Map(meters.map((meter) => [meter.meterId, meter]));
    for (const status of statuses) {
      const meter = meterById.get(status.meterId);
      if (meter === undefined || !meter.enabled) continue;
      const base = { deviceId: meter.meterId, siteId: meter.siteId, deviceName: meter.label ?? meter.meterId, deviceType: "Meter" };
      if (status.status === "communication_lost") {
        findings.push({ ...base, ruleKey: "meter_communication_lost", category: "Meter communication lost", severity: "critical", message: `${base.deviceName} reported a communication error; the last values are kept.` });
      } else if (at.getTime() - status.lastCommunicationAt.getTime() > METER_SILENT_WINDOW_MS) {
        const minutes = Math.round((at.getTime() - status.lastCommunicationAt.getTime()) / 60_000);
        findings.push({ ...base, ruleKey: "device_offline", category: "Device offline", severity: "warning", message: `${base.deviceName} has not reported for ${minutes} minutes.` });
      }
    }

    const active = existing.filter((alert) => alert.status !== "resolved" && alert.ruleKey !== undefined);
    const key = (ruleKey: string, deviceId: string | undefined) => `${ruleKey}|${deviceId ?? ""}`;
    const activeKeys = new Set(active.map((alert) => key(alert.ruleKey as string, alert.deviceId)));
    let created = 0;
    let resolved = 0;

    const raise = async (finding: Finding): Promise<AlertRecord> => {
      const alert: AlertRecord = {
        id: newId(),
        tenantId,
        siteId: finding.siteId,
        siteName: siteName.get(finding.siteId) ?? finding.siteId,
        deviceName: finding.deviceName,
        deviceType: finding.deviceType,
        category: finding.category,
        message: finding.message,
        severity: finding.severity,
        status: "open",
        createdAt: at,
        ruleKey: finding.ruleKey,
        deviceId: finding.deviceId,
      };
      await store.insertAlert(alert);
      created += 1;
      return alert;
    };

    for (const finding of findings) {
      if (!activeKeys.has(key(finding.ruleKey, finding.deviceId))) await raise(finding);
    }

    const stillTrue = new Set(findings.map((finding) => key(finding.ruleKey, finding.deviceId)));
    for (const alert of active) {
      const ruleKey = alert.ruleKey as AlertRuleKey;
      if (SELF_RESOLVING.includes(ruleKey) && !stillTrue.has(key(ruleKey, alert.deviceId))) {
        await store.setAlertStatus(tenantId, null, alert.id, "resolved", at);
        resolved += 1;
      }
    }

    for (const command of commands) {
      const label = meterById.get(command.meterId)?.label ?? command.meterId;
      const alert = await raise({
        ruleKey: "command_failed",
        deviceId: command.meterId,
        siteId: command.siteId,
        deviceName: label,
        deviceType: "Meter",
        category: "Command failed",
        message: `Command ${command.Action ?? ""} for ${label} ${command.status === "timeout" ? "timed out" : "failed"} after all retries${command.errorMsg ? `: ${command.errorMsg}` : "."}`,
        severity: "critical",
      });
      await store.markCommandAlerted(command.commandId, alert.id);
    }
    return { created, resolved };
  }

  async function run(): Promise<{ created: number; resolved: number }> {
    const at = now();
    let created = 0;
    let resolved = 0;
    for (const tenantId of await store.listTenantIds()) {
      const result = await runTenant(tenantId, at);
      created += result.created;
      resolved += result.resolved;
    }
    return { created, resolved };
  }

  function start(intervalMs = ALERT_ENGINE_INTERVAL_MS): () => void {
    let running = false;
    const tick = () => {
      if (running) return;
      running = true;
      run()
        .catch((error: unknown) => console.error("alert engine pass failed", error))
        .finally(() => {
          running = false;
        });
    };
    tick();
    const timer = setInterval(tick, intervalMs);
    return () => clearInterval(timer);
  }

  return { run, start };
}
