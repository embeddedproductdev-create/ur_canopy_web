import { Injectable } from "@angular/core";
import { BehaviorSubject, delay, map, Observable, of, tap, throwError } from "rxjs";
import {
  SAMPLE_SITES,
  type AnalyticsData,
  type AnalyticsFilters,
  type DashboardData,
  type DashboardFilters,
  type DashboardOverview,
  type DataScope,
  type EnergyAlert,
  type Meter,
  type MeterCommandRecord,
  type MeterCommandResult,
  type MeterInput,
  type Site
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
      { ParamIdx: 1, Available: 1, ModbusAddr: 4100, DataType: "FLOAT32" },
      { ParamIdx: 2, Available: 1, ModbusAddr: 4102, DataType: "UINT32" }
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
      { ParamIdx: 1, Available: 1, ModbusAddr: 4200, DataType: "FLOAT32" }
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
      { ParamIdx: 1, Available: 1, ModbusAddr: 4400, DataType: "FLOAT32" }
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
      { ParamIdx: 1, Available: 1, ModbusAddr: 4500, DataType: "FLOAT32" }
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

const SAMPLE_AC_COUNTS: Readonly<Record<string, number>> = {
  "site-pune": 4,
  "site-mumbai": 6,
  "site-bengaluru": 4
};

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

  getSites(scope: DataScope): Observable<readonly Site[]> {
    return of(this.scopeSites(scope)).pipe(delay(180));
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
    const locations = sites.map((site) => ({
      id: site.id,
      name: site.city,
      team: site.name,
      totalAcs: SAMPLE_AC_COUNTS[site.id] ?? 0
    }));
    return of({
      sites: sites.length,
      acs: locations.reduce((total, location) => total + location.totalAcs, 0),
      severe: open.filter((alert) => alert.severity === "critical").length,
      moderate: open.filter((alert) => alert.severity === "warning").length,
      low: open.filter((alert) => alert.severity === "info").length,
      locations
    }).pipe(delay(180));
  }

  getAnalytics(scope: DataScope, filters: AnalyticsFilters): Observable<AnalyticsData> {
    const matches = this.scopeSites(scope).filter(
      (site) =>
        (filters.state.length === 0 || site.state === filters.state) &&
        (filters.city.length === 0 || site.city === filters.city) &&
        (filters.store.length === 0 || site.name === filters.store)
    );
    return of(matches.length === 0 ? ANALYTICS_EMPTY : ANALYTICS_SAMPLE).pipe(delay(260));
  }

  getAlerts(scope: DataScope, query: AlertQuery): Observable<readonly EnergyAlert[]> {
    const term = query.search.trim().toLocaleLowerCase();
    return of(
      INITIAL_ALERTS.filter((alert) => this.isInScope(scope, alert.tenantId, alert.siteId))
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
      slaveAddress: input.slaveAddress,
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
    return SAMPLE_SITES.filter((site) => this.isInScope(scope, site.tenantId, site.id));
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
      scope.siteIds.includes(siteId)
    );
  }
}
