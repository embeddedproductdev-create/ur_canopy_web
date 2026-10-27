import { HttpClient, HttpParams } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { Observable } from "rxjs";
import { environment } from "../../../environments/environment";
import type {
  DashboardData,
  DashboardFilters,
  DataScope,
  EnergyAlert,
  Meter,
  MeterCommandResult,
  MeterInput,
  Site
} from "../models";
import type { AlertQuery, EnergyDataPort } from "./energy-data.port";

@Injectable()
export class HttpEnergyDataService implements EnergyDataPort {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = environment.apiBaseUrl;

  getSites(_scope: DataScope): Observable<readonly Site[]> {
    return this.http.get<readonly Site[]>(`${this.baseUrl}/sites`);
  }

  getDashboard(
    _scope: DataScope,
    filters: DashboardFilters
  ): Observable<DashboardData> {
    return this.http.get<DashboardData>(`${this.baseUrl}/dashboard`, {
      params: new HttpParams()
        .set("startDate", filters.startDate)
        .set("endDate", filters.endDate)
        .set("state", filters.state)
        .set("city", filters.city)
        .set("zone", filters.zone)
    });
  }

  getAlerts(
    _scope: DataScope,
    query: AlertQuery
  ): Observable<readonly EnergyAlert[]> {
    return this.http.get<readonly EnergyAlert[]>(`${this.baseUrl}/alerts`, {
      params: new HttpParams().set("search", query.search).set("status", query.status)
    });
  }

  getMeters(_scope: DataScope): Observable<readonly Meter[]> {
    return this.http.get<readonly Meter[]>(`${this.baseUrl}/meters`);
  }

  saveMeter(
    _scope: DataScope,
    input: MeterInput,
    action: "ADD" | "UPDATE",
    meterId?: string
  ): Observable<MeterCommandResult> {
    const endpoint = meterId === undefined
      ? `${this.baseUrl}/meters`
      : `${this.baseUrl}/meters/${encodeURIComponent(meterId)}`;
    return this.http.request<MeterCommandResult>(
      meterId === undefined ? "POST" : "PUT",
      endpoint,
      { body: { ...input, action } }
    );
  }

  removeMeter(_scope: DataScope, meterId: string): Observable<MeterCommandResult> {
    return this.http.request<MeterCommandResult>(
      "DELETE",
      `${this.baseUrl}/meters/${encodeURIComponent(meterId)}`
    );
  }
}
