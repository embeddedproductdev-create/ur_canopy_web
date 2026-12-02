import { appSettings, METER_PARAMETER } from "@energy/contracts";
import { runningMs } from "./ac-running-hours.js";
import { filterCleaningSchedule } from "./filter-cleaning.js";
import { AC_ONLINE_WINDOW_MS, acIsOn, acIsOnline } from "./ac-state.js";
import { ApiError } from "./meter-service.js";
import type { AcStore, AcTemperatureDay, EnergyGrain, InsightsStore, SiteInfo } from "./ports.js";
import type { AlertSeverity, Claims } from "./types.js";

/** A meter counts as online when its last packet is newer than presence.meterOfflineAfterSec (config/app-settings.json). */
export const ONLINE_WINDOW_MS = appSettings().presence.meterOfflineAfterSec * 1000;
export const DEFAULT_TIME_ZONE = appSettings().reports.timeZone;
/** Longest Analytics date range (reports.maxRangeDays). */
export const MAX_RANGE_DAYS = appSettings().reports.maxRangeDays;
const DAY_MS = 86_400_000;

export interface LocationSummaryView {
  id: string;
  name: string;
  city: string;
  state: string;
  /** Street address the map searches; empty for a site that has none. */
  address: string;
  meters: { total: number; online: number; offline: number };
  todayKwh: number;
  openAlerts: number;
  /** Newest packet from any active meter at the site (ISO time), or null when none has reported. */
  lastSeenAt: string | null;
  acs: { total: number; online: number };
}

export interface DashboardOverviewView {
  sites: number;
  meters: number;
  /** AC units in scope. `online`: heard from recently. `on`: online and switched on. */
  acs: { total: number; on: number; online: number; offline: number };
  severe: number;
  moderate: number;
  low: number;
  /** Newest packet from any active meter in scope (ISO time), or null. */
  lastSeenAt: string | null;
  locations: LocationSummaryView[];
}

export const COMPARISON_PERIODS = ["1d", "1w", "1m", "3m", "6m", "1y", "2y", "3y"] as const;
export type ComparisonPeriod = (typeof COMPARISON_PERIODS)[number];

export interface ComparisonQuery {
  siteA: string;
  siteB: string;
  period: string;
}

/** Energy of two stores over one period: hourly for a day, daily up to a month, monthly beyond. */
export interface ComparisonView {
  period: ComparisonPeriod;
  storeA: { id: string; name: string };
  storeB: { id: string; name: string };
  labels: string[];
  store1: number[];
  store2: number[];
}

/** One site's energy page: trend for a period, plus the latest electrical values of its meters. */
export interface SiteEnergyView {
  site: { id: string; name: string };
  period: ComparisonPeriod;
  labels: string[];
  kwh: number[];
  powerFactor: number | null;
  frequencyHz: number | null;
  voltages: Array<{ meterId: string; label: string; voltage: number | null }>;
  /** Energy of the site's active meters today, yesterday and so far this month (the Location page card). */
  totals: { todayKwh: number; yesterdayKwh: number; monthKwh: number };
}

export interface AnalyticsQuery {
  startDate: string;
  endDate: string;
  state?: string;
  city?: string;
  siteId?: string;
}

export interface AnalyticsView {
  totals: {
    consumptionKwh: number;
    energySavedKwh: null;
    moneySavedInr: null;
    co2KgMitigated: null;
  };
  months: string[];
  monthly: { storeLabel: string; totalKw: number; changeKwh: number; values: number[] };
  today: {
    hours: string[];
    totalKw: number;
    deltaKwh: number;
    today: number[];
    yesterday: number[];
    /** The same weekday one week ago, hour by hour, and today's total minus that day's total. */
    lastWeek: number[];
    deltaLastWeekKwh: number;
  };
  energySaved: null;
  co2: null;
  temperature: { labels: string[]; set: number[]; room: number[] } | null;
  efficacyRatioPct: null;
  siteBreakdown: Array<{ name: string; value: number }>;
  assetHealth: {
    highEnergySites: Array<{ name: string; value: string }>;
    /** ACs ranked by the hours they were on in the chosen dates; null when no AC has history. */
    highUtilization: Array<{ name: string; value: string }> | null;
    /** ACs ranked by the days since their filter was cleaned (manual date); null when no AC has a date. */
    filterCleaned: Array<{ name: string; value: string }> | null;
    /** Share of ACs by cleaning status as of today, in percent adding up to 100 (client answer C1); null when no AC has a cleaning date. */
    filterStatus: { onTime: number; delayed: number; missed: number } | null;
  };
  roomVsOutside: null;
  kwhWeather: null;
  comparison: null;
  consumptionSummary: Array<{ location: string; consumptionKwh: number; efficiencyPct: null }>;
  sustainability: null;
}

export interface InsightsDeps {
  store: InsightsStore & Pick<AcStore, "acHistory">;
  now?: () => Date;
  timeZone?: string;
  onlineWindowMs?: number;
  /** How long an AC may stay silent before it counts as offline (default six minutes). */
  acOnlineWindowMs?: number;
}

const SEVERITY_BUCKET: Record<AlertSeverity, "severe" | "moderate" | "low"> = {
  critical: "severe",
  warning: "moderate",
  info: "low",
};

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Calendar parts of an instant in the given time zone. */
function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

/** The instant at which the calendar day `YYYY-MM-DD` starts in the time zone. */
export function startOfZonedDay(day: string, timeZone: string): Date {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(year, month - 1, date);
  const parts = zonedParts(new Date(guess), timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return new Date(guess - (asUtc - guess));
}

/** Whole percentages of the counts that add up to 100 (largest remainder). */
function percentShares(counts: readonly [number, number, number]): { onTime: number; delayed: number; missed: number } {
  const total = counts[0] + counts[1] + counts[2];
  const exact = counts.map((count) => (count * 100) / total);
  const floors = exact.map(Math.floor);
  const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((left, right) => right.rest - left.rest || left.index - right.index);
  for (let left = 100 - floors.reduce((sum, value) => sum + value, 0), at = 0; left > 0; left -= 1, at += 1) {
    floors[order[at % 3]!.index]! += 1;
  }
  return { onTime: floors[0]!, delayed: floors[1]!, missed: floors[2]! };
}

function zonedDay(date: Date, timeZone: string): string {
  const { year, month, day } = zonedParts(date, timeZone);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Bucket key used by `InsightsStore.energyBuckets` (same format as Mongo `$dateToString`). */
export function energyBucketKey(date: Date, grain: EnergyGrain, timeZone: string): string {
  const { year, month, day, hour } = zonedParts(date, timeZone);
  const pad = (value: number) => String(value).padStart(2, "0");
  if (grain === "month") return `${year}-${pad(month)}`;
  if (grain === "day") return `${year}-${pad(month)}-${pad(day)}`;
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}`;
}

function isIsoDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

/** "2026-11-20" as "20 Nov". */
function dayLabel(bucket: string): string {
  const [year, month, day] = bucket.split("-").map(Number) as [number, number, number];
  const name = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, day)));
  return `${day} ${name}`;
}

/** Days that reported both temperatures; null when no day did. */
function temperatureView(days: readonly AcTemperatureDay[]): { labels: string[]; set: number[]; room: number[] } | null {
  const complete = days.filter((day) => day.set !== null && day.room !== null);
  if (complete.length === 0) return null;
  const round1 = (value: number | null) => Math.round((value ?? 0) * 10) / 10;
  return {
    labels: complete.map((day) => dayLabel(day.bucket)),
    set: complete.map((day) => round1(day.set)),
    room: complete.map((day) => round1(day.room)),
  };
}

function addDays(day: string, count: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + count)).toISOString().slice(0, 10);
}

/** "2026-11" moved by `count` months. */
function addMonths(yearMonth: string, count: number): string {
  const [year, month] = yearMonth.split("-").map(Number) as [number, number];
  const moved = new Date(Date.UTC(year, month - 1 + count, 1));
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(bucket: string): string {
  const [year, month] = bucket.split("-").map(Number) as [number, number];
  const name = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
  return `${name} ${year}`;
}

interface Bucket {
  meterId: string;
  siteId: string;
  bucket: string;
  first: number;
  last: number;
}

/**
 * Consumption per (meter, bucket) from cumulative energy counters: each bucket's last reading
 * minus the previous bucket's last reading (or this bucket's first reading when there is none).
 * A counter that goes backwards (meter reset or replaced) counts as zero.
 */
function bucketDeltas(buckets: readonly Bucket[]): Array<Bucket & { kwh: number }> {
  const sorted = [...buckets].sort(
    (left, right) => left.meterId.localeCompare(right.meterId) || left.bucket.localeCompare(right.bucket),
  );
  const previousLast = new Map<string, number>();
  return sorted.map((row) => {
    const base = previousLast.get(row.meterId) ?? row.first;
    previousLast.set(row.meterId, row.last);
    return { ...row, kwh: Math.max(0, row.last - base) };
  });
}

function sumBy<T>(rows: readonly T[], key: (row: T) => string, value: (row: T) => number): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(key(row), (totals.get(key(row)) ?? 0) + value(row));
  return totals;
}

export function createInsightsService(deps: InsightsDeps) {
  const now = deps.now ?? (() => new Date());
  const timeZone = deps.timeZone ?? DEFAULT_TIME_ZONE;
  const onlineWindowMs = deps.onlineWindowMs ?? ONLINE_WINDOW_MS;
  const { store } = deps;

  async function activeMeters(claims: Claims, siteIds: readonly string[]) {
    return (await store.listMeters(claims.tenantId, siteIds)).filter((meter) => meter.enabled !== false);
  }

  async function overview(claims: Claims): Promise<DashboardOverviewView> {
    const sites = await store.listSites(claims);
    const siteIds = sites.map((site) => site.id);
    const current = now();
    const today = startOfZonedDay(zonedDay(current, timeZone), timeZone);
    const [meters, statuses, buckets, alerts, acUnits] = await Promise.all([
      activeMeters(claims, siteIds),
      store.listMeterStatuses(claims.tenantId, siteIds),
      store.energyBuckets({ tenantId: claims.tenantId, siteIds, from: today, to: current, grain: "day", timeZone }),
      store.listAlerts(claims, { status: "open", search: "" }),
      store.listAcUnits(claims.tenantId, siteIds),
    ]);
    const onlineAcs = acUnits.filter((unit) => acIsOnline(unit, current, deps.acOnlineWindowMs ?? AC_ONLINE_WINDOW_MS));
    const activeIds = new Set(meters.map((meter) => meter.meterId));
    const onlineIds = new Set(
      statuses
        .filter(
          (status) =>
            status.status === "online" &&
            current.getTime() - status.lastCommunicationAt.getTime() <= onlineWindowMs,
        )
        .map((status) => status.meterId),
    );
    const todayBySite = sumBy(
      bucketDeltas(buckets.filter((row) => activeIds.has(row.meterId))),
      (row) => row.siteId,
      (row) => row.kwh,
    );
    const visibleAlerts = alerts.filter((alert) => siteIds.includes(alert.siteId));
    const severity = { severe: 0, moderate: 0, low: 0 };
    for (const alert of visibleAlerts) severity[SEVERITY_BUCKET[alert.severity]] += 1;

    const newest = (times: readonly Date[]): string | null =>
      times.length === 0 ? null : new Date(Math.max(...times.map((time) => time.getTime()))).toISOString();
    const activeStatuses = statuses.filter((status) => activeIds.has(status.meterId));

    const locations = [...sites]
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((site): LocationSummaryView => {
        const siteMeters = meters.filter((meter) => meter.siteId === site.id);
        const online = siteMeters.filter((meter) => onlineIds.has(meter.meterId)).length;
        return {
          id: site.id,
          name: site.name,
          city: site.city,
          state: site.state,
          address: site.address ?? "",
          meters: { total: siteMeters.length, online, offline: siteMeters.length - online },
          todayKwh: round(todayBySite.get(site.id) ?? 0),
          openAlerts: visibleAlerts.filter((alert) => alert.siteId === site.id).length,
          lastSeenAt: newest(
            activeStatuses.filter((status) => status.siteId === site.id).map((status) => status.lastCommunicationAt),
          ),
          acs: {
            total: acUnits.filter((unit) => unit.siteId === site.id).length,
            online: onlineAcs.filter((unit) => unit.siteId === site.id).length,
          },
        };
      });
    return {
      sites: sites.length,
      meters: meters.length,
      acs: {
        total: acUnits.length,
        on: onlineAcs.filter(acIsOn).length,
        online: onlineAcs.length,
        offline: acUnits.length - onlineAcs.length,
      },
      ...severity,
      lastSeenAt: newest(activeStatuses.map((status) => status.lastCommunicationAt)),
      locations,
    };
  }

  function validateRange(query: AnalyticsQuery): { from: Date; to: Date } {
    if (!isIsoDay(query.startDate) || !isIsoDay(query.endDate)) {
      throw new ApiError(400, "startDate and endDate must be dates in YYYY-MM-DD format.");
    }
    if (query.startDate > query.endDate) {
      throw new ApiError(400, "startDate must be on or before endDate.");
    }
    const from = startOfZonedDay(query.startDate, timeZone);
    const to = new Date(startOfZonedDay(query.endDate, timeZone).getTime() + DAY_MS);
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
      throw new ApiError(400, `The date range can be at most ${MAX_RANGE_DAYS} days.`);
    }
    return { from, to };
  }

  function matchesFilters(site: SiteInfo, query: AnalyticsQuery): boolean {
    return (
      (!query.state || site.state === query.state) &&
      (!query.city || site.city === query.city) &&
      (!query.siteId || site.id === query.siteId)
    );
  }

  /** The Asset Health lists that come from the ACs: running hours in the chosen dates and days since the filter was cleaned. */
  async function acAssetLists(claims: Claims, sites: readonly SiteInfo[], from: Date, to: Date, current: Date, today: string) {
    const siteName = new Map(sites.map((site) => [site.id, site.name]));
    const units = sites.length === 0 ? [] : await store.listAcUnits(claims.tenantId, sites.map((site) => site.id));
    const until = new Date(Math.min(to.getTime(), current.getTime()));
    const windowMs = deps.acOnlineWindowMs ?? AC_ONLINE_WINDOW_MS;
    const label = (unit: (typeof units)[number]) => `${unit.name} - ${siteName.get(unit.siteId) ?? unit.siteId}`;
    const hours = await Promise.all(
      units.map(async (unit) => {
        const history = [...(await store.acHistory({ tenantId: claims.tenantId, acId: unit.acId, from, to: until }))].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
        const ms = history.reduce((sum, sample, position) => sum + runningMs(sample.state, sample.receivedAt, history[position + 1]?.receivedAt ?? until, windowMs), 0);
        return { name: label(unit), hours: ms / 3_600_000 };
      }),
    );
    const running = hours
      .filter((row) => row.hours > 0)
      .sort((left, right) => right.hours - left.hours || left.name.localeCompare(right.name))
      .map((row) => ({ name: row.name, value: `${(Math.round(row.hours * 100) / 100).toLocaleString("en-IN")} Hrs` }));
    const todayMs = Date.parse(`${today}T00:00:00Z`);
    const cleaned = units
      .flatMap((unit) => {
        const date = unit.details?.filterCleaningDate;
        const cleanedMs = typeof date === "string" ? Date.parse(`${date}T00:00:00Z`) : Number.NaN;
        return Number.isNaN(cleanedMs) ? [] : [{ name: label(unit), days: Math.max(0, Math.round((todayMs - cleanedMs) / DAY_MS)) }];
      })
      .sort((left, right) => right.days - left.days || left.name.localeCompare(right.name))
      .map((row) => ({ name: row.name, value: `${row.days} days` }));
    const stages = units.flatMap((unit) => {
      const status = typeof unit.details?.filterCleaningDate === "string" ? filterCleaningSchedule(unit.details, today).status : null;
      return status === null ? [] : [status];
    });
    const filterStatus =
      stages.length === 0
        ? null
        : percentShares([
            stages.filter((status) => status === "completed" || status === "upcoming" || status === "due_today").length,
            stages.filter((status) => status === "delayed").length,
            stages.filter((status) => status === "missed").length,
          ]);
    return { highUtilization: running.length === 0 ? null : running, filterCleaned: cleaned.length === 0 ? null : cleaned, filterStatus };
  }

  async function analytics(claims: Claims, query: AnalyticsQuery): Promise<AnalyticsView> {
    const { from, to } = validateRange(query);
    const sites = (await store.listSites(claims)).filter((site) => matchesFilters(site, query));
    const siteIds = sites.map((site) => site.id);
    const meters = siteIds.length === 0 ? [] : await activeMeters(claims, siteIds);
    const activeIds = new Set(meters.map((meter) => meter.meterId));
    const current = now();
    const todayDay = zonedDay(current, timeZone);
    const todayStart = startOfZonedDay(todayDay, timeZone);
    const yesterdayStart = new Date(todayStart.getTime() - DAY_MS);
    const lastWeekStart = new Date(todayStart.getTime() - 7 * DAY_MS);

    // The Monthly Energy Consumption card shows the current calendar year, whatever the date filter says.
    const yearStart = startOfZonedDay(`${todayDay.slice(0, 4)}-01-01`, timeZone);
    const [monthBuckets, yearBuckets, hourBuckets, lastWeekBuckets, temperatureDays] = siteIds.length === 0
      ? [[], [], [], [], []]
      : await Promise.all([
          store.energyBuckets({ tenantId: claims.tenantId, siteIds, from, to, grain: "month", timeZone }),
          store.energyBuckets({ tenantId: claims.tenantId, siteIds, from: yearStart, to: current, grain: "month", timeZone }),
          store.energyBuckets({ tenantId: claims.tenantId, siteIds, from: yesterdayStart, to: current, grain: "hour", timeZone }),
          // From the day before, so the first hour of the day is measured against the reading before it.
          store.energyBuckets({ tenantId: claims.tenantId, siteIds, from: new Date(lastWeekStart.getTime() - DAY_MS), to: new Date(lastWeekStart.getTime() + DAY_MS), grain: "hour", timeZone }),
          store.acTemperatureByDay({ tenantId: claims.tenantId, siteIds, from, to, timeZone }),
        ]);

    const monthly = bucketDeltas(monthBuckets.filter((row) => activeIds.has(row.meterId)));
    const byYearMonth = sumBy(bucketDeltas(yearBuckets.filter((row) => activeIds.has(row.meterId))), (row) => row.bucket, (row) => row.kwh);
    const monthKeys = [...byYearMonth.keys()].sort();
    const monthValues = monthKeys.map((key) => round(byYearMonth.get(key) ?? 0));
    const thisMonthKey = todayDay.slice(0, 7);
    const bySite = sumBy(monthly, (row) => row.siteId, (row) => row.kwh);
    const ranked = sites
      .filter((site) => bySite.has(site.id))
      .map((site) => ({ name: site.name, value: round(bySite.get(site.id) ?? 0) }))
      .sort((left, right) => right.value - left.value || left.name.localeCompare(right.name));
    const consumptionKwh = round([...sumBy(monthly, (row) => row.bucket, (row) => row.kwh).values()].reduce((sum, value) => sum + value, 0));

    const hourly = bucketDeltas(hourBuckets.filter((row) => activeIds.has(row.meterId)));
    const byHour = sumBy(hourly, (row) => row.bucket, (row) => row.kwh);
    const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
    const yesterdayDay = zonedDay(yesterdayStart, timeZone);
    const todaySeries = hours.map((hour) => round(byHour.get(`${todayDay}T${hour}`) ?? 0));
    const yesterdaySeries = hours.map((hour) => round(byHour.get(`${yesterdayDay}T${hour}`) ?? 0));
    const todayTotal = round(todaySeries.reduce((sum, value) => sum + value, 0));
    const yesterdayTotal = round(yesterdaySeries.reduce((sum, value) => sum + value, 0));
    const byLastWeekHour = sumBy(bucketDeltas(lastWeekBuckets.filter((row) => activeIds.has(row.meterId))), (row) => row.bucket, (row) => row.kwh);
    const lastWeekDay = zonedDay(lastWeekStart, timeZone);
    const lastWeekSeries = hours.map((hour) => round(byLastWeekHour.get(`${lastWeekDay}T${hour}`) ?? 0));
    const lastWeekTotal = round(lastWeekSeries.reduce((sum, value) => sum + value, 0));
    const assetLists = await acAssetLists(claims, sites, from, to, current, todayDay);
    const lastMonth = round(byYearMonth.get(thisMonthKey) ?? 0);
    const previousMonth = round(byYearMonth.get(addMonths(thisMonthKey, -1)) ?? 0);

    return {
      totals: { consumptionKwh, energySavedKwh: null, moneySavedInr: null, co2KgMitigated: null },
      months: monthKeys.map(monthLabel),
      monthly: {
        storeLabel: sites.length === 1 ? sites[0]!.name : `All sites : ${sites.length}`,
        totalKw: lastMonth,
        changeKwh: round(lastMonth - previousMonth),
        values: monthValues,
      },
      today: {
        hours,
        totalKw: todayTotal,
        deltaKwh: round(todayTotal - yesterdayTotal),
        today: todaySeries,
        yesterday: yesterdaySeries,
        lastWeek: lastWeekSeries,
        deltaLastWeekKwh: round(todayTotal - lastWeekTotal),
      },
      energySaved: null,
      co2: null,
      temperature: temperatureView(temperatureDays),
      efficacyRatioPct: null,
      siteBreakdown: ranked,
      assetHealth: {
        highEnergySites: ranked.map((row) => ({ name: row.name, value: `${row.value.toLocaleString("en-IN")} kWh` })),
        highUtilization: assetLists.highUtilization,
        filterCleaned: assetLists.filterCleaned,
        filterStatus: assetLists.filterStatus,
      },
      roomVsOutside: null,
      kwhWeather: null,
      comparison: null,
      consumptionSummary: ranked.map((row) => ({ location: row.name, consumptionKwh: row.value, efficiencyPct: null })),
      sustainability: null,
    };
  }

  /** The buckets to show for a period, and the query window (one bucket earlier, so the first bar has a baseline). */
  function comparisonWindow(period: ComparisonPeriod, current: Date) {
    const today = zonedDay(current, timeZone);
    if (period === "1d") {
      const keys = Array.from({ length: 24 }, (_, hour) => `${today}T${String(hour).padStart(2, "0")}`);
      const start = startOfZonedDay(today, timeZone);
      return {
        grain: "hour" as const,
        keys,
        labels: keys.map((key) => key.slice(-2)),
        from: new Date(start.getTime() - 3_600_000),
        to: new Date(start.getTime() + DAY_MS),
      };
    }
    if (period === "1w" || period === "1m") {
      const length = period === "1w" ? 7 : 30;
      const keys = Array.from({ length }, (_, index) => addDays(today, index - (length - 1)));
      return {
        grain: "day" as const,
        keys,
        labels: keys.map(dayLabel),
        from: new Date(startOfZonedDay(keys[0]!, timeZone).getTime() - DAY_MS),
        to: new Date(startOfZonedDay(today, timeZone).getTime() + DAY_MS),
      };
    }
    const length = period === "3m" ? 3 : period === "6m" ? 6 : period === "1y" ? 12 : period === "2y" ? 24 : 36;
    const thisMonth = today.slice(0, 7);
    const keys = Array.from({ length }, (_, index) => addMonths(thisMonth, index - (length - 1)));
    return {
      grain: "month" as const,
      keys,
      labels: keys.map(monthLabel),
      from: startOfZonedDay(`${addMonths(keys[0]!, -1)}-01`, timeZone),
      to: startOfZonedDay(`${addMonths(thisMonth, 1)}-01`, timeZone),
    };
  }

  async function comparison(claims: Claims, query: ComparisonQuery): Promise<ComparisonView> {
    if (!COMPARISON_PERIODS.includes(query.period as ComparisonPeriod)) {
      throw new ApiError(400, "period must be one of 1d, 1w, 1m, 3m, 6m, 1y, 2y or 3y.");
    }
    if (!query.siteA || !query.siteB) throw new ApiError(400, "Choose two stores to compare (siteA and siteB).");
    const period = query.period as ComparisonPeriod;
    const sites = await store.listSites(claims);
    const storeA = sites.find((site) => site.id === query.siteA);
    const storeB = sites.find((site) => site.id === query.siteB);
    if (!storeA || !storeB) throw new ApiError(404, "Store not found.");

    const window = comparisonWindow(period, now());
    const siteIds = [...new Set([storeA.id, storeB.id])];
    const meters = await activeMeters(claims, siteIds);
    const activeIds = new Set(meters.map((meter) => meter.meterId));
    const buckets = await store.energyBuckets({
      tenantId: claims.tenantId,
      siteIds,
      from: window.from,
      to: window.to,
      grain: window.grain,
      timeZone,
    });
    const deltas = bucketDeltas(buckets.filter((row) => activeIds.has(row.meterId)));
    const bySiteBucket = sumBy(deltas, (row) => `${row.siteId}|${row.bucket}`, (row) => row.kwh);
    const series = (siteId: string) => window.keys.map((key) => round(bySiteBucket.get(`${siteId}|${key}`) ?? 0));
    return {
      period,
      storeA: { id: storeA.id, name: storeA.name },
      storeB: { id: storeB.id, name: storeB.name },
      labels: window.labels,
      store1: series(storeA.id),
      store2: series(storeB.id),
    };
  }

  /** Today, yesterday and this month's energy of a site, in the site time zone. */
  async function siteTotals(tenantId: string, siteId: string, activeIds: ReadonlySet<string>): Promise<SiteEnergyView["totals"]> {
    const today = energyBucketKey(now(), "day", timeZone);
    const yesterday = addDays(today, -1);
    const month = today.slice(0, 7);
    const [dayRows, monthRows] = await Promise.all([
      store.energyBuckets({ tenantId, siteIds: [siteId], from: startOfZonedDay(addDays(today, -3), timeZone), to: startOfZonedDay(addDays(today, 1), timeZone), grain: "day", timeZone }),
      store.energyBuckets({ tenantId, siteIds: [siteId], from: startOfZonedDay(`${addMonths(month, -1)}-01`, timeZone), to: startOfZonedDay(`${addMonths(month, 1)}-01`, timeZone), grain: "month", timeZone }),
    ]);
    const days = sumBy(bucketDeltas(dayRows.filter((row) => activeIds.has(row.meterId))), (row) => row.bucket, (row) => row.kwh);
    const months = sumBy(bucketDeltas(monthRows.filter((row) => activeIds.has(row.meterId))), (row) => row.bucket, (row) => row.kwh);
    return { todayKwh: round(days.get(today) ?? 0), yesterdayKwh: round(days.get(yesterday) ?? 0), monthKwh: round(months.get(month) ?? 0) };
  }

  async function siteEnergy(claims: Claims, siteId: string, periodText: string): Promise<SiteEnergyView> {
    if (!COMPARISON_PERIODS.includes(periodText as ComparisonPeriod)) {
      throw new ApiError(400, "period must be one of 1d, 1w, 1m, 3m, 6m, 1y, 2y or 3y.");
    }
    const period = periodText as ComparisonPeriod;
    const site = (await store.listSites(claims)).find((candidate) => candidate.id === siteId);
    if (!site) throw new ApiError(404, "Site not found.");

    const window = comparisonWindow(period, now());
    const meters = (await activeMeters(claims, [site.id])).sort((left, right) => left.meterId.localeCompare(right.meterId));
    const activeIds = new Set(meters.map((meter) => meter.meterId));
    const [buckets, latest] = await Promise.all([
      store.energyBuckets({ tenantId: claims.tenantId, siteIds: [site.id], from: window.from, to: window.to, grain: window.grain, timeZone }),
      store.latestMeterValues(claims.tenantId, [site.id]),
    ]);
    const deltas = bucketDeltas(buckets.filter((row) => activeIds.has(row.meterId)));
    const byBucket = sumBy(deltas, (row) => row.bucket, (row) => row.kwh);

    const totals = await siteTotals(claims.tenantId, site.id, activeIds);
    const valuesOf = new Map(latest.filter((row) => activeIds.has(row.meterId)).map((row) => [row.meterId, row.values]));
    const average = (key: string, digits: number): number | null => {
      const numbers = [...valuesOf.values()]
        .map((values) => values[key])
        .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
      if (numbers.length === 0) return null;
      const factor = 10 ** digits;
      return Math.round((numbers.reduce((sum, value) => sum + value, 0) / numbers.length) * factor) / factor;
    };
    return {
      site: { id: site.id, name: site.name },
      period,
      labels: window.labels,
      kwh: window.keys.map((key) => round(byBucket.get(key) ?? 0)),
      powerFactor: average(METER_PARAMETER.powerFactor, 2),
      frequencyHz: average(METER_PARAMETER.frequency, 2),
      totals,
      voltages: meters.map((meter) => {
        const values = valuesOf.get(meter.meterId);
        const phases = METER_PARAMETER.voltagePhases
          .map((key) => values?.[key])
          .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
        const voltage = phases.length === 0 ? null : Math.round((phases.reduce((sum, value) => sum + value, 0) / phases.length) * 100) / 100;
        return { meterId: meter.meterId, label: meter.label ?? meter.meterId, voltage };
      }),
    };
  }

  return { overview, analytics, comparison, siteEnergy };
}

export type InsightsService = ReturnType<typeof createInsightsService>;
