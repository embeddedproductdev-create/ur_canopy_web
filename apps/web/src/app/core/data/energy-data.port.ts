import type { Observable } from "rxjs";
import type {
  AcUnit,
  AcUnitInput,
  AlertStatus,
  AnalyticsData,
  AnalyticsFilters,
  ComparisonResult,
  AlertNotificationFeed,
  DashboardData,
  DashboardFilters,
  DashboardOverview,
  DataScope,
  EnergyAlert,
  Meter,
  MeterCommandRecord,
  MeterCommandResult,
  MeterInput,
  Site,
  SiteEnergy,
  SiteInput,
  SystemHealth,
  TrendPeriod
} from "../models";

export interface AlertQuery {
  readonly search: string;
  readonly status: AlertStatus | "all";
}

export interface EnergyDataPort {
  getSites(scope: DataScope): Observable<readonly Site[]>;
  /** Adds a site (no id) or changes one (with its id). Errors carry the API's message. */
  saveSite(scope: DataScope, input: SiteInput, siteId?: string): Observable<Site>;
  /** Refused with the API's message while the site still has AC units or meters. */
  removeSite(scope: DataScope, siteId: string): Observable<void>;
  getDashboard(
    scope: DataScope,
    filters: DashboardFilters
  ): Observable<DashboardData>;
  getDashboardOverview(scope: DataScope): Observable<DashboardOverview>;
  getAnalytics(scope: DataScope, filters: AnalyticsFilters): Observable<AnalyticsData>;
  /** Energy of two stores over a period. Errors carry the API's message. */
  getComparison(scope: DataScope, siteA: string, siteB: string, period: TrendPeriod): Observable<ComparisonResult>;
  /** One site's energy trend and electrical values. Errors carry the API's message. */
  getSiteEnergy(scope: DataScope, siteId: string, period: TrendPeriod): Observable<SiteEnergy>;
  getAlerts(scope: DataScope, query: AlertQuery): Observable<readonly EnergyAlert[]>;
  getNotifications(scope: DataScope): Observable<AlertNotificationFeed>;
  getMeters(scope: DataScope): Observable<readonly Meter[]>;
  getMeterCommands(scope: DataScope, meterId: string): Observable<readonly MeterCommandRecord[]>;
  saveMeter(
    scope: DataScope,
    input: MeterInput,
    action: "ADD" | "UPDATE",
    meterId?: string
  ): Observable<MeterCommandResult>;
  removeMeter(scope: DataScope, meterId: string): Observable<MeterCommandResult>;
  getAcUnits(scope: DataScope): Observable<readonly AcUnit[]>;
  /** Registers a unit (no id) or renames/moves one (with its id). Errors carry the API's message. */
  saveAcUnit(scope: DataScope, input: AcUnitInput, acId?: string): Observable<AcUnit>;
  removeAcUnit(scope: DataScope, acId: string): Observable<void>;
  /** Never errors: an unreachable API is reported as status "unreachable". */
  getHealth(): Observable<SystemHealth>;
}
