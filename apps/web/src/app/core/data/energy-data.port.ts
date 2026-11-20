import type { Observable } from "rxjs";
import type {
  AlertStatus,
  AnalyticsData,
  AnalyticsFilters,
  DashboardData,
  DashboardFilters,
  DashboardOverview,
  DataScope,
  EnergyAlert,
  Meter,
  MeterCommandRecord,
  MeterCommandResult,
  MeterInput,
  Site
} from "../models";

export interface AlertQuery {
  readonly search: string;
  readonly status: AlertStatus | "all";
}

export interface EnergyDataPort {
  getSites(scope: DataScope): Observable<readonly Site[]>;
  getDashboard(
    scope: DataScope,
    filters: DashboardFilters
  ): Observable<DashboardData>;
  getDashboardOverview(scope: DataScope): Observable<DashboardOverview>;
  getAnalytics(scope: DataScope, filters: AnalyticsFilters): Observable<AnalyticsData>;
  getAlerts(scope: DataScope, query: AlertQuery): Observable<readonly EnergyAlert[]>;
  getMeters(scope: DataScope): Observable<readonly Meter[]>;
  getMeterCommands(scope: DataScope, meterId: string): Observable<readonly MeterCommandRecord[]>;
  saveMeter(
    scope: DataScope,
    input: MeterInput,
    action: "ADD" | "UPDATE",
    meterId?: string
  ): Observable<MeterCommandResult>;
  removeMeter(scope: DataScope, meterId: string): Observable<MeterCommandResult>;
}
