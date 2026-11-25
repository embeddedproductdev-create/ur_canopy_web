import { acIsOn, acIsOnline } from "./ac-state.js";
import { ApiError } from "./meter-service.js";
import type { EnergyGrain, InsightsStore, SiteInfo } from "./ports.js";
import type { AlertSeverity, Claims } from "./types.js";

/** A meter counts as online when its last packet is newer than 3 publish periods (60 s default). */
export const ONLINE_WINDOW_MS = 3 * 60_000;
export const DEFAULT_TIME_ZONE = "Asia/Kolkata";
const MAX_RANGE_DAYS = 366;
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
  today: { hours: string[]; totalKw: number; deltaKwh: number; today: number[]; yesterday: number[] };
  energySaved: null;
  co2: null;
  temperature: null;
  efficacyRatioPct: null;
  siteBreakdown: Array<{ name: string; value: number }>;
  assetHealth: {
    highEnergySites: Array<{ name: string; value: string }>;
    highUtilization: null;
    filterCleaned: null;
    filterStatus: null;
  };
  roomVsOutside: null;
  kwhWeather: null;
  comparison: null;
  consumptionSummary: Array<{ location: string; consumptionKwh: number; efficiencyPct: null }>;
  sustainability: null;
}

export interface InsightsDeps {
  store: InsightsStore;
  now?: () => Date;
  timeZone?: string;
  onlineWindowMs?: number;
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
    const onlineAcs = acUnits.filter((unit) => acIsOnline(unit, current, onlineWindowMs));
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

    const [monthBuckets, hourBuckets] = siteIds.length === 0
      ? [[], []]
      : await Promise.all([
          store.energyBuckets({ tenantId: claims.tenantId, siteIds, from, to, grain: "month", timeZone }),
          store.energyBuckets({ tenantId: claims.tenantId, siteIds, from: yesterdayStart, to: current, grain: "hour", timeZone }),
        ]);

    const monthly = bucketDeltas(monthBuckets.filter((row) => activeIds.has(row.meterId)));
    const byMonth = sumBy(monthly, (row) => row.bucket, (row) => row.kwh);
    const monthKeys = [...byMonth.keys()].sort();
    const monthValues = monthKeys.map((key) => round(byMonth.get(key) ?? 0));
    const bySite = sumBy(monthly, (row) => row.siteId, (row) => row.kwh);
    const ranked = sites
      .filter((site) => bySite.has(site.id))
      .map((site) => ({ name: site.name, value: round(bySite.get(site.id) ?? 0) }))
      .sort((left, right) => right.value - left.value || left.name.localeCompare(right.name));
    const consumptionKwh = round(monthValues.reduce((sum, value) => sum + value, 0));

    const hourly = bucketDeltas(hourBuckets.filter((row) => activeIds.has(row.meterId)));
    const byHour = sumBy(hourly, (row) => row.bucket, (row) => row.kwh);
    const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
    const yesterdayDay = zonedDay(yesterdayStart, timeZone);
    const todaySeries = hours.map((hour) => round(byHour.get(`${todayDay}T${hour}`) ?? 0));
    const yesterdaySeries = hours.map((hour) => round(byHour.get(`${yesterdayDay}T${hour}`) ?? 0));
    const todayTotal = round(todaySeries.reduce((sum, value) => sum + value, 0));
    const yesterdayTotal = round(yesterdaySeries.reduce((sum, value) => sum + value, 0));
    const lastMonth = monthValues.at(-1) ?? 0;
    const previousMonth = monthValues.at(-2) ?? 0;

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
      },
      energySaved: null,
      co2: null,
      temperature: null,
      efficacyRatioPct: null,
      siteBreakdown: ranked,
      assetHealth: {
        highEnergySites: ranked.map((row) => ({ name: row.name, value: `${row.value.toLocaleString("en-IN")} kWh` })),
        highUtilization: null,
        filterCleaned: null,
        filterStatus: null,
      },
      roomVsOutside: null,
      kwhWeather: null,
      comparison: null,
      consumptionSummary: ranked.map((row) => ({ location: row.name, consumptionKwh: row.value, efficiencyPct: null })),
      sustainability: null,
    };
  }

  return { overview, analytics };
}

export type InsightsService = ReturnType<typeof createInsightsService>;
