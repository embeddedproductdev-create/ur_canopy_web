import { Injectable } from "@angular/core";
import { BehaviorSubject, delay, map, Observable, of, tap, throwError } from "rxjs";
import {
  SAMPLE_SITES,
  type AcNodeOption,
  type AcReport,
  type AcUnit,
  type AcUnitInput,
  type FilterCleaning,
  type FilterCleaningInput,
  type ComparisonResult,
  type SiteEnergy,
  type SiteEnergyPeriod,
  type TrendPeriod,
  type SiteInput,
  type AnalyticsData,
  type AnalyticsFilters,
  type AlertNotificationFeed,
  type DashboardData,
  type DashboardFilters,
  type DashboardOverview,
  type DataScope,
  type EnergyAlert,
  type Meter,
  type MeterCommandRecord,
  type MeterCommandResult,
  type MeterInput,
  type Site,
  type SystemHealth
} from "../models";
import { ANALYTICS_EMPTY, ANALYTICS_SAMPLE } from "./analytics-sample";
import type { AlertQuery, EnergyDataPort } from "./energy-data.port";

const INITIAL_METERS: readonly Meter[] = [
  {
    id: "meter-101",
    tenantId: "tenant-northstar",
    siteId: "site-pune",
    siteName: "Pune Technology Park",
    gatewaySerial: "GWY00013",
    nodeSerial: "NODE-001",
    slaveAddress: 1,
    label: "Main incomer",
    status: "online",
    lastSeen: "2026-10-27T06:20:00.000Z",
    registers: [
      { ParamIdx: 0, Available: 1, ModbusAddr: 4100, DataType: "FLOAT" },
      { ParamIdx: 1, Available: 1, ModbusAddr: 4102, DataType: "UINT32" }
    ]
  },
  {
    id: "meter-102",
    tenantId: "tenant-northstar",
    siteId: "site-pune",
    siteName: "Pune Technology Park",
    gatewaySerial: "GWY00013",
    nodeSerial: "NODE-002",
    slaveAddress: 2,
    label: "HVAC panel",
    status: "online",
    lastSeen: "2026-10-27T06:18:00.000Z",
    registers: [
      { ParamIdx: 0, Available: 1, ModbusAddr: 4200, DataType: "FLOAT" }
    ]
  },
  {
    id: "meter-103",
    tenantId: "tenant-northstar",
    siteId: "site-mumbai",
    siteName: "Mumbai Central Office",
    gatewaySerial: "GWY00022",
    nodeSerial: "NODE-011",
    slaveAddress: 1,
    label: "Floor 04 meter",
    status: "offline",
    lastSeen: "2026-10-26T22:45:00.000Z",
    registers: [
      { ParamIdx: 0, Available: 1, ModbusAddr: 4400, DataType: "FLOAT" }
    ]
  },
  {
    id: "meter-201",
    tenantId: "tenant-solaris",
    siteId: "site-bengaluru",
    siteName: "Bengaluru Innovation Campus",
    gatewaySerial: "GWY00031",
    nodeSerial: "NODE-021",
    slaveAddress: 3,
    label: "Lab wing meter",
    status: "maintenance",
    lastSeen: "2026-10-27T05:50:00.000Z",
    registers: [
      { ParamIdx: 0, Available: 1, ModbusAddr: 4500, DataType: "FLOAT" }
    ]
  }
];

const INITIAL_ALERTS: readonly EnergyAlert[] = [
  {
    id: "ALT-1048",
    tenantId: "tenant-northstar",
    siteId: "site-pune",
    siteName: "Pune Technology Park",
    deviceName: "AHU-03",
    deviceType: "Split AC",
    category: "Temperature",
    message: "Room temperature is above the comfort setpoint",
    severity: "critical",
    status: "open",
    createdAt: "2026-10-27T06:15:00.000Z"
  },
  {
    id: "ALT-1047",
    tenantId: "tenant-northstar",
    siteId: "site-pune",
    siteName: "Pune Technology Park",
    deviceName: "EM-102",
    deviceType: "Energy meter",
    category: "Connectivity",
    message: "Meter has not sent a reading for 20 minutes",
    severity: "warning",
    status: "acknowledged",
    createdAt: "2026-10-27T05:48:00.000Z"
  },
  {
    id: "ALT-1046",
    tenantId: "tenant-northstar",
    siteId: "site-mumbai",
    siteName: "Mumbai Central Office",
    deviceName: "AC-2F-08",
    deviceType: "Split AC",
    category: "Energy",
    message: "Energy use is 12% above the daily baseline",
    severity: "warning",
    status: "open",
    createdAt: "2026-10-27T05:20:00.000Z"
  },
  {
    id: "ALT-1045",
    tenantId: "tenant-northstar",
    siteId: "site-mumbai",
    siteName: "Mumbai Central Office",
    deviceName: "Gateway 22",
    deviceType: "Gateway",
    category: "Connectivity",
    message: "Gateway link restored",
    severity: "info",
    status: "resolved",
    createdAt: "2026-10-26T23:31:00.000Z"
  },
  {
    id: "ALT-1044",
    tenantId: "tenant-solaris",
    siteId: "site-bengaluru",
    siteName: "Bengaluru Innovation Campus",
    deviceName: "AC-LAB-02",
    deviceType: "Window AC",
    category: "Maintenance",
    message: "Filter inspection is due",
    severity: "info",
    status: "open",
    createdAt: "2026-10-26T21:07:00.000Z"
  },
  {
    id: "ALT-1043",
    tenantId: "tenant-solaris",
    siteId: "site-bengaluru",
    siteName: "Bengaluru Innovation Campus",
    deviceName: "EM-201",
    deviceType: "Energy meter",
    category: "Connectivity",
    message: "Meter is currently under maintenance",
    severity: "warning",
    status: "acknowledged",
    createdAt: "2026-10-26T19:02:00.000Z"
  },
  {
    id: "ALT-1042",
    tenantId: "tenant-northstar",
    siteId: "site-pune",
    siteName: "Pune Technology Park",
    deviceName: "AC-5F-12",
    deviceType: "Split AC",
    category: "Temperature",
    message: "Room temperature returned to normal range",
    severity: "info",
    status: "resolved",
    createdAt: "2026-10-26T17:40:00.000Z"
  }
];

/** Demo-only meter health and today's energy per sample site. */
const SAMPLE_SITE_METERS: Readonly<Record<string, { total: number; online: number; todayKwh: number }>> = {
  "site-pune": { total: 4, online: 3, todayKwh: 182.4 },
  "site-mumbai": { total: 6, online: 6, todayKwh: 264.75 },
  "site-bengaluru": { total: 4, online: 2, todayKwh: 96.2 }
};

/** Demo AC units: several locations, one switched off and one that stopped reporting. */
function sampleAcUnits(): AcUnit[] {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const unit = (
    siteId: string,
    name: string,
    gatewaySerial: string,
    nodeSerial: string,
    slaveAddress: number,
    location: AcUnit["location"],
    state: { power: string; setTemperature: number; roomTemperature: number },
    lastSeenMinutesAgo: number,
    online: boolean
  ): AcUnit => ({
    id: `ac-${gatewaySerial}-${nodeSerial}-${slaveAddress}`,
    name,
    siteId,
    siteName: SAMPLE_SITES.find((site) => site.id === siteId)?.name ?? siteId,
    gatewaySerial,
    nodeSerial,
    slaveAddress,
    location,
    online,
    lastSeenAt: minutesAgo(lastSeenMinutesAgo),
    state: { ...state, mode: "COOL", fanSpeed: "AUTO", ambientTemperature: 29.5 }
  });
  return [
    unit("site-pune", "Reception AC", "GWY00013", "NODE00021", 1, { label: "Pune Technology Park, ground floor", lat: 18.5204, lng: 73.8567 }, { power: "ON", setTemperature: 23, roomTemperature: 23.4 }, 1, true),
    unit("site-pune", "Meeting room AC", "GWY00013", "NODE00021", 2, { label: "Pune Technology Park, 2nd floor", lat: 18.5314, lng: 73.8446 }, { power: "OFF", setTemperature: 24, roomTemperature: 27.1 }, 1, true),
    unit("site-mumbai", "Food court AC", "GWY00014", "NODE00022", 1, { label: "Mumbai Central Office, level 3", lat: 19.076, lng: 72.8777 }, { power: "ON", setTemperature: 22, roomTemperature: 22.6 }, 1, true),
    unit("site-mumbai", "Atrium AC", "GWY00014", "NODE00022", 2, { label: "Mumbai Central Office, atrium", lat: 19.0896, lng: 72.8656 }, { power: "ON", setTemperature: 24, roomTemperature: 25.3 }, 30, false),
    unit("site-bengaluru", "Assembly line AC", "GWY00015", "NODE00023", 1, { label: "Bengaluru Innovation Campus, bay 2", lat: 12.9716, lng: 77.5946 }, { power: "ON", setTemperature: 21, roomTemperature: 21.4 }, 1, true)
  ];
}

/** Monthly sample series for the 2 and 3 year periods of the Energy Consumption page. */
function longSeries(period: "2y" | "3y"): { labels: string[]; store1: number[] } {
  const months = period === "2y" ? 24 : 36;
  const now = new Date();
  const labels = Array.from({ length: months }, (_, i) => {
    const month = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
    return `${MONTH_NAMES[month.getMonth()]} ${String(month.getFullYear()).slice(2)}`;
  });
  return { labels, store1: labels.map((_, i) => 400 + ((i * 37) % 300)) };
}

const AC_WRITER_ROLES: readonly string[] = ["platform_admin", "company_admin"];

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Bucket labels of a demo AC report: hours for a day, days up to a month, months beyond. */
function mockReportLabels(period: TrendPeriod): string[] {
  const now = new Date();
  if (period === "1d") return Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:00`);
  if (period === "1w" || period === "1m") {
    const count = period === "1w" ? 7 : 30;
    return Array.from({ length: count }, (_, i) => {
      const day = new Date(now.getTime() - (count - 1 - i) * 86_400_000);
      return `${day.getDate()} ${MONTH_NAMES[day.getMonth()]}`;
    });
  }
  const count = period === "3m" ? 3 : period === "6m" ? 6 : 12;
  return Array.from({ length: count }, (_, i) => MONTH_NAMES[(now.getMonth() - (count - 1 - i) + 120) % 12] ?? "");
}

/** Provisioned AC nodes the demo offers in the Serial No dropdown until an AC uses them. */
const MOCK_AC_NODES: ReadonlyArray<Omit<AcNodeOption, "siteName">> = [
  { gatewaySerial: "GWY00013", nodeSerial: "NODE00030", elementAddress: 7, nodeType: 0, siteId: "site-pune" },
  { gatewaySerial: "GWY00013", nodeSerial: "NODE00021", elementAddress: 21, nodeType: 1, siteId: "site-pune" },
  { gatewaySerial: "GWY00022", nodeSerial: "NODE00040", elementAddress: 5, nodeType: 0, siteId: "site-mumbai" },
  { gatewaySerial: "GWY00031", nodeSerial: "NODE00050", elementAddress: 9, nodeType: 0, siteId: "site-bengaluru" }
];

const DASHBOARD_SAMPLE: DashboardData = {
  kpis: [
    { label: "Total consumption", value: "24,680", unit: "kWh", detail: "Today · all selected sites", trend: "down" },
    { label: "Energy saved", value: "3,240", unit: "kWh", detail: "vs. baseline this month", trend: "up" },
    { label: "Cost savings", value: "₹ 27,540", unit: "INR", detail: "Estimated this month", trend: "up" },
    { label: "CO₂ mitigated", value: "2.18", unit: "t", detail: "Equivalent emissions avoided", trend: "up" },
    { label: "Efficacy ratio", value: "86.4", unit: "%", detail: "Target 82%", trend: "up" },
    { label: "Running hours", value: "1,842", unit: "hrs", detail: "Across connected equipment", trend: "neutral" }
  ],
  energy: [
    { period: "01", monthly: 58, today: 42 },
    { period: "05", monthly: 72, today: 55 },
    { period: "10", monthly: 67, today: 48 },
    { period: "15", monthly: 83, today: 61 },
    { period: "20", monthly: 74, today: 56 },
    { period: "25", monthly: 91, today: 69 },
    { period: "30", monthly: 78, today: 58 }
  ],
  temperature: [
    { time: "08:00", setTemperature: 23, roomTemperature: 25.1 },
    { time: "09:00", setTemperature: 23, roomTemperature: 24.4 },
    { time: "10:00", setTemperature: 23, roomTemperature: 23.8 },
    { time: "11:00", setTemperature: 23, roomTemperature: 23.4 },
    { time: "12:00", setTemperature: 23, roomTemperature: 23.2 },
    { time: "13:00", setTemperature: 23, roomTemperature: 23.5 },
    { time: "14:00", setTemperature: 23, roomTemperature: 23.1 },
    { time: "15:00", setTemperature: 23, roomTemperature: 22.9 }
  ]
};

@Injectable()
export class MockEnergyDataService implements EnergyDataPort {
  private readonly metersState = new BehaviorSubject<readonly Meter[]>(INITIAL_METERS);
  private nextMeterId = 1;
  private readonly commandHistory: MeterCommandRecord[] = [];
  private acUnits: AcUnit[] = sampleAcUnits();

  private sites: Site[] = [...SAMPLE_SITES];
  private nextSiteNumber = 1;

  getSites(scope: DataScope): Observable<readonly Site[]> {
    return of(this.scopeSites(scope)).pipe(delay(180));
  }

  saveSite(scope: DataScope, input: SiteInput, siteId?: string): Observable<Site> {
    if (!AC_WRITER_ROLES.includes(scope.role)) {
      return throwError(() => new Error("Your role cannot change sites."));
    }
    const clean = { ...input, name: input.name.trim(), address: input.address.trim() };
    if (siteId !== undefined) {
      const existing = this.scopeSites(scope).find((site) => site.id === siteId);
      if (existing === undefined) return throwError(() => new Error("Site not found."));
      const updated: Site = { ...existing, ...clean };
      this.sites = this.sites.map((site) => (site.id === siteId ? updated : site));
      return of(updated).pipe(delay(150));
    }
    const created: Site = {
      id: `site-new${this.nextSiteNumber++}`,
      tenantId: scope.tenantId === "platform" ? (SAMPLE_SITES[0]?.tenantId ?? scope.tenantId) : scope.tenantId,
      ...clean
    };
    this.sites = [...this.sites, created];
    return of(created).pipe(delay(150));
  }

  removeSite(scope: DataScope, siteId: string): Observable<void> {
    if (!AC_WRITER_ROLES.includes(scope.role)) {
      return throwError(() => new Error("Your role cannot change sites."));
    }
    if (!this.scopeSites(scope).some((site) => site.id === siteId)) {
      return throwError(() => new Error("Site not found."));
    }
    const units = this.acUnits.filter((unit) => unit.siteId === siteId).length;
    if (units > 0) {
      return throwError(() => new Error(`This site still has ${units} AC unit(s). Remove them first.`));
    }
    this.sites = this.sites.filter((site) => site.id !== siteId);
    return of(undefined).pipe(delay(150));
  }

  getSiteEnergy(scope: DataScope, siteId: string, period: SiteEnergyPeriod): Observable<SiteEnergy> {
    const site = this.scopeSites(scope).find((candidate) => candidate.id === siteId);
    const series = period === "2y" || period === "3y" ? longSeries(period) : ANALYTICS_SAMPLE.comparison?.[period];
    if (site === undefined || series === undefined) return throwError(() => new Error("Site not found."));
    return of({
      site: { id: site.id, name: site.name },
      period,
      labels: series.labels,
      kwh: series.store1,
      totals: { todayKwh: 1200, yesterdayKwh: 1500, monthKwh: 59500 },
      powerFactor: 0.92,
      frequencyHz: 50.01,
      voltages: [
        { meterId: `${site.id}-1`, label: "Main incomer", voltage: 245.85 },
        { meterId: `${site.id}-2`, label: "Chiller plant", voltage: 243.1 },
        { meterId: `${site.id}-3`, label: "Lighting", voltage: 246.4 }
      ]
    }).pipe(delay(200));
  }

  getComparison(scope: DataScope, siteA: string, siteB: string, period: TrendPeriod): Observable<ComparisonResult> {
    const sites = this.scopeSites(scope);
    const storeA = sites.find((site) => site.id === siteA);
    const storeB = sites.find((site) => site.id === siteB);
    const series = ANALYTICS_SAMPLE.comparison?.[period];
    if (storeA === undefined || storeB === undefined || series === undefined) {
      return throwError(() => new Error("Store not found."));
    }
    return of({
      period,
      storeA: { id: storeA.id, name: storeA.name },
      storeB: { id: storeB.id, name: storeB.name },
      ...series
    }).pipe(delay(200));
  }

  getAcUnits(scope: DataScope): Observable<readonly AcUnit[]> {
    return of(this.visibleAcUnits(scope)).pipe(delay(150));
  }

  getAcReport(scope: DataScope, acId: string, period: TrendPeriod): Observable<AcReport> {
    const unit = this.visibleAcUnits(scope).find((candidate) => candidate.id === acId);
    if (unit === undefined) return throwError(() => new Error("AC unit not found."));
    const labels = mockReportLabels(period);
    const base = unit.state?.setTemperature ?? 24;
    const perBucketHours = period === "1d" ? 0.6 : period === "1w" || period === "1m" ? 8 : 240;
    return of({
      period,
      unit: {
        id: unit.id,
        name: unit.name,
        siteName: unit.siteName,
        installedAt: unit.lastSeenAt ?? new Date(Date.now() - 45 * 86_400_000).toISOString(),
        make: unit.details?.make ?? null,
        type: unit.details?.type ?? null,
        deviceType: unit.details?.deviceType ?? null,
        tonnage: unit.details?.tonnage ?? null
      },
      temperature: {
        labels,
        set: labels.map(() => base),
        room: labels.map((_, index) => Math.round((base + Math.sin(index) * 1.4) * 10) / 10)
      },
      runningHours: { labels, hours: labels.map((_, index) => Math.round(perBucketHours * (0.5 + ((index * 7) % 10) / 10) * 100) / 100) },
      alerts: [],
      alertCount: { open: 0, total: 0 }
    } satisfies AcReport).pipe(delay(200));
  }

  getAvailableAcNodes(scope: DataScope): Observable<readonly AcNodeOption[]> {
    if (!AC_WRITER_ROLES.includes(scope.role)) {
      return throwError(() => new Error("Your role cannot change AC units."));
    }
    const siteIds = new Set(this.scopeSites(scope).map((site) => site.id));
    const used = new Set(this.acUnits.map((unit) => `${unit.gatewaySerial}|${unit.nodeSerial ?? ""}`));
    const siteName = (id: string) => this.scopeSites(scope).find((site) => site.id === id)?.name ?? id;
    return of(
      MOCK_AC_NODES.filter((node) => siteIds.has(node.siteId) && (node.nodeType === 1 || !used.has(`${node.gatewaySerial}|${node.nodeSerial}`))).map(
        (node) => ({ ...node, siteName: siteName(node.siteId) })
      )
    ).pipe(delay(150));
  }

  saveAcUnit(scope: DataScope, input: AcUnitInput, acId?: string): Observable<AcUnit> {
    if (!AC_WRITER_ROLES.includes(scope.role)) {
      return throwError(() => new Error("Your role cannot change AC units."));
    }
    if (acId !== undefined) {
      const existing = this.visibleAcUnits(scope).find((unit) => unit.id === acId);
      if (existing === undefined) return throwError(() => new Error("AC unit not found."));
      const updated: AcUnit = { ...existing, name: input.name.trim(), location: input.location, details: input.details };
      this.acUnits = this.acUnits.map((unit) => (unit.id === acId ? updated : unit));
      return of(updated).pipe(delay(150));
    }
    const site = this.scopeSites(scope).find((candidate) => candidate.id === input.siteId);
    if (site === undefined) return throwError(() => new Error("That site was not found among your sites."));
    const id =
      input.nodeSerial === null
        ? `ac-${input.gatewaySerial}-${input.slaveAddress ?? 1}`
        : `ac-${input.gatewaySerial}-${input.nodeSerial}-${input.slaveAddress ?? 1}`;
    if (this.acUnits.some((unit) => unit.id === id)) {
      return throwError(() => new Error("An AC unit with this gateway, node and slave address is already registered."));
    }
    const created: AcUnit = {
      id,
      name: input.name.trim(),
      siteId: site.id,
      siteName: site.name,
      gatewaySerial: input.gatewaySerial,
      nodeSerial: input.nodeSerial,
      slaveAddress: input.slaveAddress ?? 1,
      location: input.location,
      details: input.details,
      online: false,
      lastSeenAt: null,
      state: null
    };
    this.acUnits = [...this.acUnits, created];
    return of(created).pipe(delay(150));
  }

  private readonly cleanings = new Map<string, FilterCleaning[]>();

  getFilterCleanings(scope: DataScope, acId: string): Observable<readonly FilterCleaning[]> {
    if (!this.visibleAcUnits(scope).some((unit) => unit.id === acId)) return throwError(() => new Error("AC unit not found."));
    return of([...(this.cleanings.get(acId) ?? [])]).pipe(delay(100));
  }

  recordFilterCleaning(scope: DataScope, acId: string, input: FilterCleaningInput): Observable<AcUnit> {
    const unit = this.visibleAcUnits(scope).find((candidate) => candidate.id === acId);
    if (unit === undefined) return throwError(() => new Error("AC unit not found."));
    if (scope.role === "viewer") return throwError(() => new Error("Your role cannot record a filter cleaning."));
    this.cleanings.set(acId, [{ ...input, recordedAt: new Date().toISOString() }, ...(this.cleanings.get(acId) ?? [])]);
    const updated: AcUnit = { ...unit, details: { ...(unit.details as NonNullable<AcUnit["details"]>), filterCleaningDate: input.cleanedOn } };
    this.acUnits = this.acUnits.map((candidate) => (candidate.id === acId ? updated : candidate));
    return of(updated).pipe(delay(150));
  }

  removeAcUnit(scope: DataScope, acId: string): Observable<void> {
    if (!AC_WRITER_ROLES.includes(scope.role)) {
      return throwError(() => new Error("Your role cannot change AC units."));
    }
    if (!this.visibleAcUnits(scope).some((unit) => unit.id === acId)) {
      return throwError(() => new Error("AC unit not found."));
    }
    this.acUnits = this.acUnits.filter((unit) => unit.id !== acId);
    return of(undefined).pipe(delay(150));
  }

  private visibleAcUnits(scope: DataScope): AcUnit[] {
    const siteIds = new Set(this.scopeSites(scope).map((site) => site.id));
    return this.acUnits.filter((unit) => siteIds.has(unit.siteId));
  }

  getDashboard(scope: DataScope, filters: DashboardFilters): Observable<DashboardData> {
    const sites = this.filterSites(this.scopeSites(scope), filters);
    return of(sites.length === 0 ? { ...DASHBOARD_SAMPLE, kpis: [] } : DASHBOARD_SAMPLE).pipe(
      delay(260)
    );
  }

  getDashboardOverview(scope: DataScope): Observable<DashboardOverview> {
    const sites = this.scopeSites(scope);
    const open = INITIAL_ALERTS.filter(
      (alert) => alert.status === "open" && this.isInScope(scope, alert.tenantId, alert.siteId)
    );
    // Demo data: pretend every site reported about a minute ago so the sample dashboard looks live.
    const lastSeenAt = new Date(Date.now() - 60_000).toISOString();
    const acUnits = this.visibleAcUnits(scope);
    const locations = sites.map((site) => {
      const meters = SAMPLE_SITE_METERS[site.id] ?? { total: 0, online: 0, todayKwh: 0 };
      return {
        id: site.id,
        name: site.name,
        city: site.city,
        state: site.state,
        meters: { total: meters.total, online: meters.online, offline: meters.total - meters.online },
        todayKwh: meters.todayKwh,
        openAlerts: open.filter((alert) => alert.siteId === site.id).length,
        lastSeenAt,
        acs: {
          total: acUnits.filter((unit) => unit.siteId === site.id).length,
          online: acUnits.filter((unit) => unit.siteId === site.id && unit.online).length
        }
      };
    });
    const onlineAcs = acUnits.filter((unit) => unit.online);
    return of({
      sites: sites.length,
      meters: locations.reduce((total, location) => total + location.meters.total, 0),
      acs: {
        total: acUnits.length,
        on: onlineAcs.filter((unit) => unit.state?.power === "ON").length,
        online: onlineAcs.length,
        offline: acUnits.length - onlineAcs.length
      },
      severe: open.filter((alert) => alert.severity === "critical").length,
      moderate: open.filter((alert) => alert.severity === "warning").length,
      low: open.filter((alert) => alert.severity === "info").length,
      lastSeenAt,
      locations
    }).pipe(delay(180));
  }

  getHealth(): Observable<SystemHealth> {
    return of({
      status: "ok" as const,
      mongo: "up" as const,
      mqtt: "connected" as const,
      time: new Date().toISOString()
    });
  }

  getAnalytics(scope: DataScope, filters: AnalyticsFilters): Observable<AnalyticsData> {
    const matches = this.scopeSites(scope).filter(
      (site) =>
        (filters.state.length === 0 || site.state === filters.state) &&
        (filters.city.length === 0 || site.city === filters.city) &&
        (filters.siteId.length === 0 || site.id === filters.siteId)
    );
    return of(matches.length === 0 ? ANALYTICS_EMPTY : ANALYTICS_SAMPLE).pipe(delay(260));
  }

  private alerts: EnergyAlert[] = [...INITIAL_ALERTS];

  updateAlertStatus(scope: DataScope, alertId: string, status: "acknowledged" | "resolved"): Observable<EnergyAlert> {
    const current = this.alerts.find((alert) => alert.id === alertId && this.isInScope(scope, alert.tenantId, alert.siteId));
    if (current === undefined) return throwError(() => new Error("Alert not found."));
    const at = new Date().toISOString();
    const updated: EnergyAlert = { ...current, status, ...(status === "acknowledged" ? { acknowledgedAt: at } : { resolvedAt: at }) };
    this.alerts = this.alerts.map((alert) => (alert.id === alertId ? updated : alert));
    return of(updated).pipe(delay(150));
  }

  getAlerts(scope: DataScope, query: AlertQuery): Observable<readonly EnergyAlert[]> {
    const term = query.search.trim().toLocaleLowerCase();
    return of(
      this.alerts.filter((alert) => this.isInScope(scope, alert.tenantId, alert.siteId))
        .filter((alert) => query.status === "all" || alert.status === query.status)
        .filter((alert) =>
          term.length === 0
            ? true
            : `${alert.id} ${alert.siteName} ${alert.deviceName} ${alert.category} ${alert.message}`
                .toLocaleLowerCase()
                .includes(term)
        )
    ).pipe(delay(260));
  }

  getNotifications(scope: DataScope): Observable<AlertNotificationFeed> {
    const openAlerts = this.alerts
      .filter(
        (alert) =>
          alert.status === "open" &&
          this.isInScope(scope, alert.tenantId, alert.siteId)
      );
    return of({ count: openAlerts.length, items: openAlerts.slice(0, 5) }).pipe(delay(180));
  }

  getMeters(scope: DataScope): Observable<readonly Meter[]> {
    return this.metersState.pipe(
      map((meters) =>
        meters.filter((meter) => this.isInScope(scope, meter.tenantId, meter.siteId))
      ),
      delay(220)
    );
  }

  getMeterCommands(_scope: DataScope, meterId: string): Observable<readonly MeterCommandRecord[]> {
    return of(this.commandHistory.filter((command) => command.meterId === meterId).reverse()).pipe(delay(120));
  }

  saveMeter(
    scope: DataScope,
    input: MeterInput,
    action: "ADD" | "UPDATE",
    meterId?: string
  ): Observable<MeterCommandResult> {
    const site = this.scopeSites(scope).find((item) => item.id === input.siteId);
    if (site === undefined) {
      return throwError(() => new Error("The selected site is not in the current user's scope."));
    }
    const existing = meterId === undefined
      ? undefined
      : this.metersState.value.find((meter) => meter.id === meterId);
    const meter: Meter = {
      id: existing?.id ?? `meter-demo-${this.nextMeterId++}`,
      tenantId: site.tenantId,
      siteId: site.id,
      siteName: site.name,
      gatewaySerial: input.gatewaySerial.trim(),
      nodeSerial: input.nodeSerial.trim(),
      slaveAddress: input.slaveAddress ?? 1,
      label: input.label.trim(),
      status: existing?.status ?? "online",
      lastSeen: existing?.lastSeen ?? new Date().toISOString(),
      registers: input.registers.map((register) => ({ ...register }))
    };
    return of({ meter, action, status: "success" as const }).pipe(
      delay(1250),
      tap(() => {
        this.recordCommand(meter.id, action);
        const updated = existing === undefined
          ? [...this.metersState.value, meter]
          : this.metersState.value.map((item) => item.id === existing.id ? meter : item);
        this.metersState.next(updated);
      })
    );
  }

  removeMeter(scope: DataScope, meterId: string): Observable<MeterCommandResult> {
    const meter = this.metersState.value.find(
      (candidate) =>
        candidate.id === meterId &&
        this.isInScope(scope, candidate.tenantId, candidate.siteId)
    );
    if (meter === undefined) {
      return throwError(() => new Error("The selected meter is not in the current user's scope."));
    }
    return of({ meter, action: "REMOVE" as const, status: "success" as const }).pipe(
      delay(900),
      tap(() => {
        this.recordCommand(meterId, "REMOVE");
        this.metersState.next(this.metersState.value.filter((item) => item.id !== meterId));
      })
    );
  }

  private recordCommand(meterId: string, action: MeterCommandRecord["action"]): void {
    const now = new Date().toISOString();
    this.commandHistory.push({
      id: `mock-cmd-${this.commandHistory.length + 1}`,
      meterId,
      action,
      status: "success",
      message: `${action} acknowledged by the device.`,
      msgSeqNo: this.commandHistory.length,
      createdAt: now,
      acknowledgedAt: now,
      errorSource: null,
      errorCode: null
    });
  }

  private scopeSites(scope: DataScope): readonly Site[] {
    return this.sites.filter((site) => this.isInScope(scope, site.tenantId, site.id));
  }

  private filterSites(sites: readonly Site[], filters: DashboardFilters): readonly Site[] {
    return sites.filter((site) =>
      (filters.state.length === 0 || site.state === filters.state) &&
      (filters.city.length === 0 || site.city === filters.city) &&
      (filters.zone.length === 0 || site.zone === filters.zone)
    );
  }

  private isInScope(scope: DataScope, tenantId: string, siteId: string): boolean {
    return (
      (scope.tenantId === "platform" || scope.tenantId === tenantId) &&
      (AC_WRITER_ROLES.includes(scope.role) || scope.siteIds.includes(siteId))
    );
  }
}
