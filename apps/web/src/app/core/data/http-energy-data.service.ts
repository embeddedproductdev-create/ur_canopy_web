import { HttpClient, HttpContext, HttpErrorResponse, HttpParams } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { catchError, map, Observable, of, throwError } from "rxjs";
import { environment } from "../../../environments/environment";
import { SUPPRESS_ERROR_TOAST } from "../http-error.interceptor";
import type {
  AnalyticsData,
  AnalyticsFilters,
  DashboardData,
  DashboardFilters,
  DashboardOverview,
  DataScope,
  EnergyAlert,
  Meter,
  MeterCommandAction,
  MeterCommandRecord,
  MeterCommandResult,
  MeterCommandStatus,
  MeterInput,
  Site
} from "../models";
import type { AlertQuery, EnergyDataPort } from "./energy-data.port";

interface ApiCommandResult {
  readonly status: MeterCommandStatus;
  readonly action: MeterCommandAction;
  readonly message: string;
  readonly meter: Meter | null;
}

const COMMAND_CONTEXT = new HttpContext().set(SUPPRESS_ERROR_TOAST, true);

function toCommandResult(result: ApiCommandResult): MeterCommandResult {
  return {
    meter: result.meter,
    action: result.action,
    status: result.status,
    message: result.message
  };
}

function isCommandResult(body: unknown): body is ApiCommandResult {
  return typeof body === "object" && body !== null && "status" in body && "action" in body;
}

/** Device errors (422) and timeouts (504) are command outcomes; everything else is a failure. */
function commandFailure(error: unknown): Observable<MeterCommandResult> {
  if (error instanceof HttpErrorResponse) {
    if ((error.status === 422 || error.status === 504) && isCommandResult(error.error)) {
      return of(toCommandResult(error.error));
    }
    const body: unknown = error.error;
    if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
      return throwError(() => new Error(body.error as string));
    }
    if (error.status === 0) {
      return throwError(() => new Error("The service is unavailable. Check your connection and try again."));
    }
  }
  return throwError(() => (error instanceof Error ? error : new Error("The command could not be sent.")));
}

@Injectable()
export class HttpEnergyDataService implements EnergyDataPort {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = environment.apiBaseUrl;

  getSites(_scope: DataScope): Observable<readonly Site[]> {
    return this.http
      .get<ReadonlyArray<Partial<Site> & Pick<Site, "id" | "tenantId" | "name">>>(`${this.baseUrl}/sites`)
      .pipe(map((sites) => sites.map((site) => ({ state: "", city: "", zone: "", ...site }))));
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

  getDashboardOverview(_scope: DataScope): Observable<DashboardOverview> {
    return this.http.get<DashboardOverview>(`${this.baseUrl}/dashboard/overview`);
  }

  getAnalytics(_scope: DataScope, filters: AnalyticsFilters): Observable<AnalyticsData> {
    return this.http.get<AnalyticsData>(`${this.baseUrl}/analytics`, {
      params: new HttpParams()
        .set("startDate", filters.startDate)
        .set("endDate", filters.endDate)
        .set("state", filters.state)
        .set("city", filters.city)
        .set("store", filters.store)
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

  getMeterCommands(
    _scope: DataScope,
    meterId: string
  ): Observable<readonly MeterCommandRecord[]> {
    return this.http.get<readonly MeterCommandRecord[]>(
      `${this.baseUrl}/meters/${encodeURIComponent(meterId)}/commands`
    );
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
    return this.http
      .request<ApiCommandResult>(action === "ADD" ? "POST" : "PUT", endpoint, {
        body: {
          GwySerNo: input.gatewaySerial,
          NodeSerNo: input.nodeSerial,
          SlaveAddr: input.slaveAddress,
          Label: input.label,
          RegCount: input.registers.length,
          RegisterMap: input.registers
        },
        context: COMMAND_CONTEXT
      })
      .pipe(map(toCommandResult), catchError(commandFailure));
  }

  removeMeter(_scope: DataScope, meterId: string): Observable<MeterCommandResult> {
    return this.http
      .request<ApiCommandResult>("DELETE", `${this.baseUrl}/meters/${encodeURIComponent(meterId)}`, {
        context: COMMAND_CONTEXT
      })
      .pipe(map(toCommandResult), catchError(commandFailure));
  }
}
