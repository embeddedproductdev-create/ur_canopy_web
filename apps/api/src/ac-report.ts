import { runningMs } from "./ac-running-hours.js";
import { AC_ONLINE_WINDOW_MS, toAcStateView } from "./ac-state.js";
import { energyBucketKey } from "./insights.js";
import { ApiError } from "./meter-service.js";
import type { AcHistorySample, AcStore, EnergyGrain, InsightsStore } from "./ports.js";
import type { Claims } from "./types.js";

/** Periods of the AC report: hourly for a day, daily up to a month, monthly beyond. */
export const AC_REPORT_PERIODS = ["1d", "1w", "1m", "3m", "6m", "1y"] as const;
export type AcReportPeriod = (typeof AC_REPORT_PERIODS)[number];

const PERIOD_SETUP: Readonly<Record<AcReportPeriod, { grain: EnergyGrain; count: number }>> = {
  "1d": { grain: "hour", count: 24 },
  "1w": { grain: "day", count: 7 },
  "1m": { grain: "day", count: 30 },
  "3m": { grain: "month", count: 3 },
  "6m": { grain: "month", count: 6 },
  "1y": { grain: "month", count: 12 },
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const ALERT_LIMIT = 200;

export interface AcReportView {
  period: AcReportPeriod;
  unit: {
    id: string;
    name: string;
    siteName: string;
    installedAt: string;
    make: string | null;
    type: string | null;
    deviceType: string | null;
    tonnage: number | null;
  };
  /** Average set and room temperature per bucket; null where the AC did not report. */
  temperature: { labels: string[]; set: Array<number | null>; room: Array<number | null> };
  /** Hours the AC reported itself on, per bucket (assumption A11 in docs/open-questions.md). */
  runningHours: { labels: string[]; hours: number[] };
  alerts: Array<{ date: string; ac: string; error: string; type: string; location: string; fixed: boolean }>;
  alertCount: { open: number; total: number };
}

export type AcReportStore = Pick<AcStore, "getAcUnit" | "acHistory"> & Pick<InsightsStore, "listAlerts" | "listSites">;

export interface AcReportDeps {
  store: AcReportStore;
  now?: () => Date;
  timeZone: string;
  /** How long an AC may stay silent before running time stops counting (default: the AC online window). */
  windowMs?: number;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function bucketLabel(bucket: string, grain: EnergyGrain): string {
  if (grain === "hour") return `${bucket.slice(11, 13)}:00`;
  if (grain === "day") return `${Number(bucket.slice(8, 10))} ${MONTHS[Number(bucket.slice(5, 7)) - 1]}`;
  return MONTHS[Number(bucket.slice(5, 7)) - 1] ?? bucket;
}

/** The bucket keys of the period ending now, oldest first. */
function bucketKeys(now: Date, grain: EnergyGrain, count: number, timeZone: string): string[] {
  if (grain === "month") {
    const [year, month] = energyBucketKey(now, "month", timeZone).split("-").map(Number) as [number, number];
    const keys: string[] = [];
    for (let back = count - 1; back >= 0; back -= 1) {
      const index = year * 12 + (month - 1) - back;
      keys.push(`${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`);
    }
    return keys;
  }
  const step = grain === "hour" ? HOUR_MS : DAY_MS;
  return Array.from({ length: count }, (_, i) => energyBucketKey(new Date(now.getTime() - (count - 1 - i) * step), grain, timeZone));
}

const average = (values: readonly number[]): number | null =>
  values.length === 0 ? null : Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;

export function createAcReportService(deps: AcReportDeps) {
  const { store, timeZone } = deps;
  const now = deps.now ?? (() => new Date());
  const windowMs = deps.windowMs ?? AC_ONLINE_WINDOW_MS;

  async function report(claims: Claims, acId: string, periodText: string): Promise<AcReportView> {
    if (!AC_REPORT_PERIODS.includes(periodText as AcReportPeriod)) {
      throw new ApiError(400, `period must be one of ${AC_REPORT_PERIODS.join(", ")}.`);
    }
    const period = periodText as AcReportPeriod;
    const unit = await store.getAcUnit(claims.tenantId, acId);
    const scoped = claims.role === "site_manager" || claims.role === "viewer" ? claims.siteIds : null;
    if (!unit || (scoped !== null && !scoped.includes(unit.siteId))) throw new ApiError(404, "AC unit not found.");

    const current = now();
    const { grain, count } = PERIOD_SETUP[period];
    const keys = bucketKeys(current, grain, count, timeZone);
    const labels = keys.map((key) => bucketLabel(key, grain));
    const index = new Map(keys.map((key, i) => [key, i]));
    // History starts a little before the first bucket; the silence window caps what an earlier report can add.
    const from = new Date(current.getTime() - (grain === "hour" ? count * HOUR_MS : grain === "day" ? count * DAY_MS : (count + 1) * 31 * DAY_MS));
    const [history, sites, alerts] = await Promise.all([
      store.acHistory({ tenantId: claims.tenantId, acId, from, to: new Date(current.getTime() + 1) }),
      store.listSites(claims),
      store.listAlerts(claims, { status: "all", search: unit.name, limit: ALERT_LIMIT }),
    ]);

    const sets: number[][] = keys.map(() => []);
    const rooms: number[][] = keys.map(() => []);
    const hours = keys.map(() => 0);
    const samples: AcHistorySample[] = [...history].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
    samples.forEach((sample, position) => {
      const slot = index.get(energyBucketKey(sample.receivedAt, grain, timeZone));
      const view = toAcStateView(sample.state);
      if (slot !== undefined && view !== null) {
        if (view.setTemperature !== null) sets[slot]!.push(view.setTemperature);
        if (view.roomTemperature !== null) rooms[slot]!.push(view.roomTemperature);
      }
      if (slot !== undefined) {
        hours[slot]! += runningMs(sample.state, sample.receivedAt, samples[position + 1]?.receivedAt ?? current, windowMs);
      }
    });

    const siteName = sites.find((site) => site.id === unit.siteId)?.name ?? unit.siteId;
    const mine = alerts.filter((alert) => alert.siteId === unit.siteId && alert.deviceName === unit.name);
    return {
      period,
      unit: {
        id: unit.acId,
        name: unit.name,
        siteName,
        installedAt: unit.createdAt.toISOString(),
        make: unit.details?.make ?? null,
        type: unit.details?.type ?? null,
        deviceType: unit.details?.deviceType ?? null,
        tonnage: unit.details?.tonnage ?? null,
      },
      temperature: { labels, set: sets.map(average), room: rooms.map(average) },
      runningHours: { labels, hours: hours.map((ms) => Math.round((ms / HOUR_MS) * 100) / 100) },
      alerts: mine.map((alert) => ({
        date: alert.createdAt.toISOString(),
        ac: alert.deviceName,
        error: alert.message,
        type: alert.deviceType,
        location: alert.siteName,
        fixed: alert.status === "resolved",
      })),
      alertCount: { open: mine.filter((alert) => alert.status === "open").length, total: mine.length },
    };
  }

  return { report };
}

export type AcReportService = ReturnType<typeof createAcReportService>;
