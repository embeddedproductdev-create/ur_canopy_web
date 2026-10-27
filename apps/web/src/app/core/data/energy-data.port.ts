import type { Observable } from "rxjs";
import type {
  AlertStatus,
  DashboardData,
  DashboardFilters,
  DataScope,
  EnergyAlert,
  Meter,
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
  getAlerts(scope: DataScope, query: AlertQuery): Observable<readonly EnergyAlert[]>;
  getMeters(scope: DataScope): Observable<readonly Meter[]>;
  saveMeter(
    scope: DataScope,
    input: MeterInput,
    action: "ADD" | "UPDATE",
    meterId?: string
  ): Observable<MeterCommandResult>;
  removeMeter(scope: DataScope, meterId: string): Observable<MeterCommandResult>;
}
