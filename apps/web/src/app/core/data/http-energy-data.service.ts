import { HttpClient, HttpContext, HttpErrorResponse, HttpParams } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { catchError, map, Observable, of, throwError } from "rxjs";
import { environment } from "../../../environments/environment";
import { SUPPRESS_ERROR_TOAST } from "../http-error.interceptor";
import type {
  AcNodeOption,
  AcReport,
  AcUnit,
  AcUnitInput,
  FilterCleaning,
  FilterCleaningInput,
  ComparisonResult,
  SiteEnergy,
  SiteEnergyPeriod,
  TrendPeriod,
  SiteInput,
  AnalyticsData,
  AnalyticsFilters,
  AlertNotificationFeed,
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
  Site,
  SystemHealth
} from "../models";
import type { AlertQuery, EnergyDataPort } from "./energy-data.port";

const QUIET_CONTEXT = new HttpContext().set(SUPPRESS_ERROR_TOAST, true);

function isHealthReport(body: unknown): body is SystemHealth {
  return typeof body === "object" && body !== null && "status" in body && "mongo" in body && "mqtt" in body;
}

/** Turns an API error into the message the form shows: the API's own text when it sent one. */
function requestFailure(error: unknown): Observable<never> {
  if (error instanceof HttpErrorResponse) {
    const body: unknown = error.error;
    if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
      return throwError(() => new Error(body.error as string));
    }
    if (error.status === 0) {
      return throwError(() => new Error("The service is unavailable. Check your connection and try again."));
    }
  }
  return throwError(() => new Error("The request could not be completed. Try again."));
}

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

  saveSite(_scope: DataScope, input: SiteInput, siteId?: string): Observable<Site> {
    const body = {
      name: input.name,
      state: input.state,
      city: input.city,
      zone: input.zone,
      address: input.address,
      ...(input.lat !== null && input.lng !== null ? { lat: input.lat, lng: input.lng } : {})
    };
    const request$ =
      siteId === undefined
        ? this.http.post<Site>(`${this.baseUrl}/sites`, body, { context: QUIET_CONTEXT })
        : this.http.put<Site>(`${this.baseUrl}/sites/${encodeURIComponent(siteId)}`, body, { context: QUIET_CONTEXT });
    return request$.pipe(catchError(requestFailure));
  }

  removeSite(_scope: DataScope, siteId: string): Observable<void> {
    return this.http
      .delete(`${this.baseUrl}/sites/${encodeURIComponent(siteId)}`, { context: QUIET_CONTEXT })
      .pipe(
        map(() => undefined),
        catchError(requestFailure)
      );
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
        .set("siteId", filters.siteId)
    });
  }

  getSiteEnergy(_scope: DataScope, siteId: string, period: SiteEnergyPeriod): Observable<SiteEnergy> {
    return this.http
      .get<SiteEnergy>(`${this.baseUrl}/sites/${encodeURIComponent(siteId)}/energy`, {
        params: new HttpParams().set("period", period),
        context: QUIET_CONTEXT
      })
      .pipe(catchError(requestFailure));
  }

  getComparison(_scope: DataScope, siteA: string, siteB: string, period: TrendPeriod): Observable<ComparisonResult> {
    return this.http
      .get<ComparisonResult>(`${this.baseUrl}/analytics/comparison`, {
        params: new HttpParams().set("siteA", siteA).set("siteB", siteB).set("period", period),
        context: QUIET_CONTEXT
      })
      .pipe(catchError(requestFailure));
  }

  getAlerts(
    _scope: DataScope,
    query: AlertQuery
  ): Observable<readonly EnergyAlert[]> {
    return this.http.get<readonly EnergyAlert[]>(`${this.baseUrl}/alerts`, {
      params: new HttpParams().set("search", query.search).set("status", query.status)
    });
  }

  updateAlertStatus(_scope: DataScope, alertId: string, status: "acknowledged" | "resolved"): Observable<EnergyAlert> {
    return this.http
      .patch<EnergyAlert>(`${this.baseUrl}/alerts/${encodeURIComponent(alertId)}`, { status }, { context: QUIET_CONTEXT })
      .pipe(catchError(requestFailure));
  }

  getNotifications(_scope: DataScope): Observable<AlertNotificationFeed> {
    return this.http.get<AlertNotificationFeed>(`${this.baseUrl}/notifications`);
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

  getAcUnits(_scope: DataScope): Observable<readonly AcUnit[]> {
    return this.http.get<readonly AcUnit[]>(`${this.baseUrl}/ac-units`);
  }

  getAcReport(_scope: DataScope, acId: string, period: TrendPeriod): Observable<AcReport> {
    return this.http.get<AcReport>(`${this.baseUrl}/ac-units/${encodeURIComponent(acId)}/report`, {
      params: new HttpParams().set("period", period)
    });
  }

  getAvailableAcNodes(_scope: DataScope): Observable<readonly AcNodeOption[]> {
    return this.http
      .get<ReadonlyArray<{ GwySerNo: string; NodeSerNo: string | null; ElementAddr: number | null; NodeType: 0 | 1; siteId: string; siteName: string }>>(
        `${this.baseUrl}/ac-nodes/available`
      )
      .pipe(
        map((nodes) =>
          nodes.map((node) => ({
            gatewaySerial: node.GwySerNo,
            nodeSerial: node.NodeSerNo,
            elementAddress: node.ElementAddr,
            nodeType: node.NodeType,
            siteId: node.siteId,
            siteName: node.siteName
          }))
        )
      );
  }

  saveAcUnit(_scope: DataScope, input: AcUnitInput, acId?: string): Observable<AcUnit> {
    // Coordinates travel as a pair or not at all; the API rejects a lone latitude.
    const location = {
      label: input.location.label,
      ...(input.location.lat !== null && input.location.lng !== null
        ? { lat: input.location.lat, lng: input.location.lng }
        : {})
    };
    const request$ =
      acId === undefined
        ? this.http.post<AcUnit>(
            `${this.baseUrl}/ac-units`,
            {
              name: input.name,
              siteId: input.siteId,
              GwySerNo: input.gatewaySerial,
              ...(input.nodeSerial === null ? {} : { NodeSerNo: input.nodeSerial }),
              ...(input.slaveAddress === undefined ? {} : { SlaveAddr: input.slaveAddress }),
              location,
              details: input.details
            },
            { context: QUIET_CONTEXT }
          )
        : this.http.put<AcUnit>(
            `${this.baseUrl}/ac-units/${encodeURIComponent(acId)}`,
            { name: input.name, location, details: input.details },
            { context: QUIET_CONTEXT }
          );
    return request$.pipe(catchError(requestFailure));
  }

  removeAcUnit(_scope: DataScope, acId: string): Observable<void> {
    return this.http
      .delete(`${this.baseUrl}/ac-units/${encodeURIComponent(acId)}`, { context: QUIET_CONTEXT })
      .pipe(
        map(() => undefined),
        catchError(requestFailure)
      );
  }

  getFilterCleanings(_scope: DataScope, acId: string): Observable<readonly FilterCleaning[]> {
    return this.http.get<readonly FilterCleaning[]>(`${this.baseUrl}/ac-units/${encodeURIComponent(acId)}/filter-cleanings`);
  }

  recordFilterCleaning(_scope: DataScope, acId: string, input: FilterCleaningInput): Observable<AcUnit> {
    return this.http
      .post<AcUnit>(
        `${this.baseUrl}/ac-units/${encodeURIComponent(acId)}/filter-cleanings`,
        { cleanedOn: input.cleanedOn, technician: input.technician, remarks: input.remarks },
        { context: QUIET_CONTEXT }
      )
      .pipe(catchError(requestFailure));
  }

  /** 503 still carries a report ("degraded"); no answer at all means the API itself is down. */
  getHealth(): Observable<SystemHealth> {
    return this.http.get<SystemHealth>(`${this.baseUrl}/health`, { context: QUIET_CONTEXT }).pipe(
      catchError((error: unknown) =>
        of(
          error instanceof HttpErrorResponse && isHealthReport(error.error)
            ? error.error
            : {
                status: "unreachable" as const,
                mongo: "unknown" as const,
                mqtt: "unknown" as const,
                time: new Date().toISOString()
              }
        )
      )
    );
  }

  removeMeter(_scope: DataScope, meterId: string): Observable<MeterCommandResult> {
    return this.http
      .request<ApiCommandResult>("DELETE", `${this.baseUrl}/meters/${encodeURIComponent(meterId)}`, {
        context: COMMAND_CONTEXT
      })
      .pipe(map(toCommandResult), catchError(commandFailure));
  }
}
