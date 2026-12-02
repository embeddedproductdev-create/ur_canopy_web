import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { firstValueFrom } from "rxjs";
import { environment } from "../../../environments/environment";
import { SUPPRESS_ERROR_TOAST } from "../http-error.interceptor";
import type {
  AcUnit,
  AcUnitInput,
  AlertNotificationFeed,
  DataScope,
  MeterCommandRecord,
  MeterInput,
  SystemHealth
} from "../models";
import { HttpEnergyDataService } from "./http-energy-data.service";

const base = environment.apiBaseUrl;
const scope: DataScope = { tenantId: "tenant-001", role: "company_admin", siteIds: ["site-001"] };
const input: MeterInput = {
  siteId: "site-001",
  label: "Main incomer",
  gatewaySerial: "GWY00013",
  nodeSerial: "NODE-9",
  slaveAddress: 9,
  registers: [{ ParamIdx: 0, Available: 1, ModbusAddr: 0, DataType: "FLOAT" }]
};
const apiMeter = {
  id: "meter-1",
  tenantId: "tenant-001",
  siteId: "site-001",
  siteName: "Sample Office",
  gatewaySerial: "GWY00013",
  nodeSerial: "NODE-9",
  slaveAddress: 9,
  label: "Main incomer",
  status: "online",
  lastSeen: "2026-10-29T00:00:00.000Z",
  registers: input.registers
};
const apiCommand: MeterCommandRecord = {
  id: "cmd-1",
  meterId: "meter-1",
  action: "ADD",
  status: "success",
  message: "ADD acknowledged by the device.",
  msgSeqNo: 3,
  createdAt: "2026-10-29T00:00:00.000Z",
  acknowledgedAt: "2026-10-29T00:00:01.000Z",
  errorSource: null,
  errorCode: null
};

describe("HttpEnergyDataService meter commands", () => {
  let service: HttpEnergyDataService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), HttpEnergyDataService]
    });
    service = TestBed.inject(HttpEnergyDataService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it("POSTs an ADD with packet field names and returns the acknowledged result", async () => {
    const pending = firstValueFrom(service.saveMeter(scope, input, "ADD"));
    const request = http.expectOne(`${base}/meters`);
    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({
      GwySerNo: "GWY00013",
      NodeSerNo: "NODE-9",
      SlaveAddr: 9,
      Label: "Main incomer",
      RegCount: 1,
      RegisterMap: input.registers
    });
    expect(request.request.context.get(SUPPRESS_ERROR_TOAST)).toBeTrue();
    request.flush({ status: "success", action: "ADD", message: "ADD acknowledged by the device.", meter: apiMeter, command: apiCommand });

    const result = await pending;
    expect(result.status).toBe("success");
    expect(result.message).toContain("acknowledged");
    expect(result.meter?.id).toBe("meter-1");
  });

  it("PUTs an UPDATE to the meter", async () => {
    const pending = firstValueFrom(service.saveMeter(scope, input, "UPDATE", "meter-1"));
    const request = http.expectOne(`${base}/meters/meter-1`);
    expect(request.request.method).toBe("PUT");
    request.flush({ status: "success", action: "UPDATE", message: "ok", meter: apiMeter, command: apiCommand });
    expect((await pending).action).toBe("UPDATE");
  });

  it("returns a device rejection (422) as an error result with the mapped message", async () => {
    const pending = firstValueFrom(service.saveMeter(scope, input, "ADD"));
    http.expectOne(`${base}/meters`).flush(
      { status: "error", action: "ADD", message: "A meter already exists at this node and slave address.", meter: null, command: apiCommand },
      { status: 422, statusText: "Unprocessable Entity" }
    );
    const result = await pending;
    expect(result.status).toBe("error");
    expect(result.message).toContain("already exists");
    expect(result.meter).toBeNull();
  });

  it("returns a 504 as a timeout result", async () => {
    const pending = firstValueFrom(service.removeMeter(scope, "meter-1"));
    const request = http.expectOne(`${base}/meters/meter-1`);
    expect(request.request.method).toBe("DELETE");
    request.flush(
      { status: "timeout", action: "REMOVE", message: "The command timed out waiting for the device to respond.", meter: apiMeter, command: apiCommand },
      { status: 504, statusText: "Gateway Timeout" }
    );
    const result = await pending;
    expect(result.status).toBe("timeout");
    expect(result.message).toContain("timed out");
  });

  it("throws the API message when another command is pending (409)", async () => {
    const pending = firstValueFrom(service.saveMeter(scope, input, "UPDATE", "meter-1"));
    http.expectOne(`${base}/meters/meter-1`).flush(
      { error: "Another command for this meter is still pending." },
      { status: 409, statusText: "Conflict" }
    );
    await expectAsync(pending).toBeRejectedWithError("Another command for this meter is still pending.");
  });

  it("maps command history", async () => {
    const pending = firstValueFrom(service.getMeterCommands(scope, "meter-1"));
    http.expectOne(`${base}/meters/meter-1/commands`).flush([apiCommand]);
    const history = await pending;
    expect(history[0]).toEqual(apiCommand);
  });

  it("fills the site fields the API does not provide", async () => {
    const pending = firstValueFrom(service.getSites(scope));
    http.expectOne(`${base}/sites`).flush([{ id: "site-001", tenantId: "tenant-001", name: "Sample Office" }]);
    expect((await pending)[0]).toEqual({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "", city: "", zone: "" });
  });
});

describe("HttpEnergyDataService AC units", () => {
  let service: HttpEnergyDataService;
  let http: HttpTestingController;

  const unit: AcUnit = {
    id: "ac-GWY00013-NODE00021-1",
    name: "Reception AC",
    siteId: "site-001",
    siteName: "Sample Office",
    gatewaySerial: "GWY00013",
    nodeSerial: "NODE00021",
    slaveAddress: 1,
    location: { label: "Pune Office", lat: 18.52, lng: 73.85 },
    online: true,
    lastSeenAt: "2026-11-23T09:00:00.000Z",
    state: { power: "ON", mode: "COOL", setTemperature: 23, roomTemperature: 23.4, fanSpeed: "AUTO", ambientTemperature: 29 }
  };
  const input: AcUnitInput = {
    name: "Reception AC",
    siteId: "site-001",
    gatewaySerial: "GWY00013",
    nodeSerial: "NODE00021",
    slaveAddress: 1,
    location: { label: "Pune Office", lat: 18.52, lng: 73.85 },
    details: {
    make: "Samsung",
    type: "Ductable",
    tonnage: 1.5,
    deviceType: "Device 1",
    hazardMinTemp: 16,
    hazardMaxTemp: 32,
    tempLock: true,
    filterCleaningDate: "2026-11-01",
    filterCleaningIntervalDays: null
  }
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), HttpEnergyDataService]
    });
    service = TestBed.inject(HttpEnergyDataService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it("GETs the AC units", async () => {
    const pending = firstValueFrom(service.getAcUnits(scope));
    const request = http.expectOne(`${base}/ac-units`);
    expect(request.request.method).toBe("GET");
    request.flush([unit]);
    expect(await pending).toEqual([unit]);
  });

  it("GETs the AC nodes available for registration and maps the API's names", async () => {
    const pending = firstValueFrom(service.getAvailableAcNodes(scope));
    const request = http.expectOne(`${base}/ac-nodes/available`);
    expect(request.request.method).toBe("GET");
    request.flush([{ GwySerNo: "GWY00013", NodeSerNo: "NODE00030", ElementAddr: 7, NodeType: 1, siteId: "site-001", siteName: "Sample Office" }]);
    expect(await pending).toEqual([
      { gatewaySerial: "GWY00013", nodeSerial: "NODE00030", elementAddress: 7, nodeType: 1, siteId: "site-001", siteName: "Sample Office" }
    ]);
  });

  it("maps 'the gateway itself' (no node serial) from the AC nodes, and registers it without NodeSerNo", async () => {
    const nodes = firstValueFrom(service.getAvailableAcNodes(scope));
    http.expectOne(`${base}/ac-nodes/available`).flush([
      { GwySerNo: "GWY00013", NodeSerNo: null, ElementAddr: null, NodeType: 0, siteId: "site-001", siteName: "Sample Office" }
    ]);
    expect(await nodes).toEqual([
      { gatewaySerial: "GWY00013", nodeSerial: null, elementAddress: null, nodeType: 0, siteId: "site-001", siteName: "Sample Office" }
    ]);
    const pending = firstValueFrom(service.saveAcUnit(scope, { ...input, nodeSerial: null }));
    const request = http.expectOne(`${base}/ac-units`);
    expect("NodeSerNo" in request.request.body).toBeFalse();
    expect(request.request.body.GwySerNo).toBe("GWY00013");
    request.flush({ ...unit, nodeSerial: null });
    await pending;
  });

  it("records a filter cleaning with POST and reads the history with GET", async () => {
    const record = firstValueFrom(service.recordFilterCleaning(scope, "ac-1", { cleanedOn: "2026-11-10", technician: "R. Kumar", remarks: "Washed" }));
    const post = http.expectOne(`${base}/ac-units/ac-1/filter-cleanings`);
    expect(post.request.method).toBe("POST");
    expect(post.request.body).toEqual({ cleanedOn: "2026-11-10", technician: "R. Kumar", remarks: "Washed" });
    post.flush(unit, { status: 201, statusText: "Created" });
    expect(await record).toEqual(unit);

    const history = firstValueFrom(service.getFilterCleanings(scope, "ac-1"));
    const get = http.expectOne(`${base}/ac-units/ac-1/filter-cleanings`);
    expect(get.request.method).toBe("GET");
    get.flush([{ cleanedOn: "2026-11-10", technician: "R. Kumar", remarks: "Washed", recordedAt: "2026-11-10T04:00:00.000Z" }]);
    expect(await history).toEqual([{ cleanedOn: "2026-11-10", technician: "R. Kumar", remarks: "Washed", recordedAt: "2026-11-10T04:00:00.000Z" }]);
  });

  it("registers a unit with POST, using the packet field names the API expects", async () => {
    const pending = firstValueFrom(service.saveAcUnit(scope, input));
    const request = http.expectOne(`${base}/ac-units`);
    expect(request.request.method).toBe("POST");
    expect(request.request.context.get(SUPPRESS_ERROR_TOAST)).toBeTrue();
    expect(request.request.body).toEqual({
      name: "Reception AC",
      siteId: "site-001",
      GwySerNo: "GWY00013",
      NodeSerNo: "NODE00021",
      SlaveAddr: 1,
      location: { label: "Pune Office", lat: 18.52, lng: 73.85 },
      details: input.details
    });
    request.flush(unit, { status: 201, statusText: "Created" });
    expect(await pending).toEqual(unit);
  });

  it("leaves the coordinates out of the request when none were entered", async () => {
    const pending = firstValueFrom(service.saveAcUnit(scope, { ...input, location: { label: "Pune Office", lat: null, lng: null } }));
    const request = http.expectOne(`${base}/ac-units`);
    expect(request.request.body.location).toEqual({ label: "Pune Office" });
    request.flush(unit);
    await pending;
  });

  it("changes a unit with PUT, sending only the name and location", async () => {
    const pending = firstValueFrom(service.saveAcUnit(scope, input, unit.id));
    const request = http.expectOne(`${base}/ac-units/${unit.id}`);
    expect(request.request.method).toBe("PUT");
    expect(request.request.body).toEqual({ name: "Reception AC", location: { label: "Pune Office", lat: 18.52, lng: 73.85 }, details: input.details });
    request.flush(unit);
    expect(await pending).toEqual(unit);
  });

  it("removes a unit with DELETE", async () => {
    const pending = firstValueFrom(service.removeAcUnit(scope, unit.id));
    const request = http.expectOne(`${base}/ac-units/${unit.id}`);
    expect(request.request.method).toBe("DELETE");
    request.flush({ id: unit.id, removed: true });
    expect(await pending).toBeUndefined();
  });

  it("turns the API's error message into the error the form shows", async () => {
    const pending = firstValueFrom(service.saveAcUnit(scope, input));
    http.expectOne(`${base}/ac-units`).flush(
      { error: "An AC unit with this gateway, node and slave address is already registered." },
      { status: 409, statusText: "Conflict" }
    );
    await expectAsync(pending).toBeRejectedWithError("An AC unit with this gateway, node and slave address is already registered.");
  });

  it("explains when the service cannot be reached", async () => {
    const pending = firstValueFrom(service.removeAcUnit(scope, unit.id));
    http.expectOne(`${base}/ac-units/${unit.id}`).error(new ProgressEvent("error"));
    await expectAsync(pending).toBeRejectedWithError(/service is unavailable/i);
  });
});

describe("HttpEnergyDataService sites", () => {
  let service: HttpEnergyDataService;
  let http: HttpTestingController;
  const site = { name: "Goa Depot", state: "Goa", city: "Panaji", zone: "West", address: "MG Road, Panaji", lat: null, lng: null };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), HttpEnergyDataService]
    });
    service = TestBed.inject(HttpEnergyDataService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it("adds a site with POST, leaving the coordinates out when none were entered", async () => {
    const pending = firstValueFrom(service.saveSite(scope, site));
    const request = http.expectOne(`${base}/sites`);
    expect(request.request.method).toBe("POST");
    expect(request.request.context.get(SUPPRESS_ERROR_TOAST)).toBeTrue();
    expect(request.request.body).toEqual({ name: "Goa Depot", state: "Goa", city: "Panaji", zone: "West", address: "MG Road, Panaji" });
    request.flush({ id: "site-new1", tenantId: "tenant-001", ...site }, { status: 201, statusText: "Created" });
    expect((await pending).id).toBe("site-new1");
  });

  it("changes a site with PUT and sends coordinates as a pair", async () => {
    const pending = firstValueFrom(service.saveSite(scope, { ...site, lat: 15.49, lng: 73.83 }, "site-001"));
    const request = http.expectOne(`${base}/sites/site-001`);
    expect(request.request.method).toBe("PUT");
    expect(request.request.body).toEqual(jasmine.objectContaining({ lat: 15.49, lng: 73.83 }));
    request.flush({ id: "site-001", tenantId: "tenant-001", ...site });
    await pending;
  });

  it("removes a site with DELETE and shows the API's refusal message", async () => {
    const done = firstValueFrom(service.removeSite(scope, "site-001"));
    const request = http.expectOne(`${base}/sites/site-001`);
    expect(request.request.method).toBe("DELETE");
    request.flush({ id: "site-001", removed: true });
    expect(await done).toBeUndefined();

    const refused = firstValueFrom(service.removeSite(scope, "site-002"));
    http.expectOne(`${base}/sites/site-002`).flush({ error: "This site still has 1 AC unit(s). Remove them first." }, { status: 409, statusText: "Conflict" });
    await expectAsync(refused).toBeRejectedWithError(/still has 1 AC unit/);
  });
});

describe("HttpEnergyDataService site energy", () => {
  it("asks the API for one site's energy over a period", async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), HttpEnergyDataService] });
    const service = TestBed.inject(HttpEnergyDataService);
    const http = TestBed.inject(HttpTestingController);
    const pending = firstValueFrom(service.getSiteEnergy(scope, "site-001", "1m"));
    const request = http.expectOne((candidate) => candidate.url === `${base}/sites/site-001/energy`);
    expect(request.request.method).toBe("GET");
    expect(request.request.params.get("period")).toBe("1m");
    const body = { site: { id: "site-001", name: "A" }, period: "1m", labels: ["x"], kwh: [1], powerFactor: 0.9, frequencyHz: 50, voltages: [] };
    request.flush(body);
    expect(await pending).toEqual(body as never);
    http.verify();
  });
});

describe("HttpEnergyDataService alert status", () => {
  it("PATCHes the new status of one alert", async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), HttpEnergyDataService] });
    const service = TestBed.inject(HttpEnergyDataService);
    const http = TestBed.inject(HttpTestingController);
    const pending = firstValueFrom(service.updateAlertStatus(scope, "ALR-1", "acknowledged"));
    const request = http.expectOne(`${base}/alerts/ALR-1`);
    expect(request.request.method).toBe("PATCH");
    expect(request.request.body).toEqual({ status: "acknowledged" });
    request.flush({ id: "ALR-1", status: "acknowledged" });
    expect((await pending).status).toBe("acknowledged");
    http.verify();
  });

  it("passes on the API's message when the change is refused", async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), HttpEnergyDataService] });
    const service = TestBed.inject(HttpEnergyDataService);
    const http = TestBed.inject(HttpTestingController);
    const pending = firstValueFrom(service.updateAlertStatus(scope, "nope", "resolved"));
    http.expectOne(`${base}/alerts/nope`).flush({ error: "Alert not found." }, { status: 404, statusText: "Not Found" });
    await expectAsync(pending).toBeRejectedWithError("Alert not found.");
  });
});

describe("HttpEnergyDataService AC report", () => {
  it("GETs one AC's report for a period", async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), HttpEnergyDataService] });
    const service = TestBed.inject(HttpEnergyDataService);
    const http = TestBed.inject(HttpTestingController);
    const pending = firstValueFrom(service.getAcReport(scope, "ac-GWY00013-NODE00021-1", "1w"));
    const request = http.expectOne((candidate) => candidate.url === `${base}/ac-units/ac-GWY00013-NODE00021-1/report`);
    expect(request.request.method).toBe("GET");
    expect(request.request.params.get("period")).toBe("1w");
    const body = { period: "1w", unit: { id: "x", name: "A" }, temperature: { labels: [], set: [], room: [] }, runningHours: { labels: [], hours: [] }, alerts: [], alertCount: { open: 0, total: 0 } };
    request.flush(body);
    expect(await pending).toEqual(body as never);
    http.verify();
  });
});

describe("HttpEnergyDataService comparison", () => {
  it("asks the API to compare two stores over a period", async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), HttpEnergyDataService] });
    const service = TestBed.inject(HttpEnergyDataService);
    const http = TestBed.inject(HttpTestingController);
    const pending = firstValueFrom(service.getComparison(scope, "site-001", "site-002", "1w"));
    const request = http.expectOne((candidate) => candidate.url === `${base}/analytics/comparison`);
    expect(request.request.method).toBe("GET");
    expect(request.request.params.get("siteA")).toBe("site-001");
    expect(request.request.params.get("siteB")).toBe("site-002");
    expect(request.request.params.get("period")).toBe("1w");
    const body = { period: "1w", storeA: { id: "site-001", name: "A" }, storeB: { id: "site-002", name: "B" }, labels: ["x"], store1: [1], store2: [2] };
    request.flush(body);
    expect(await pending).toEqual(body as never);
    http.verify();
  });
});

describe("HttpEnergyDataService dashboard and analytics", () => {
  let service: HttpEnergyDataService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), HttpEnergyDataService]
    });
    service = TestBed.inject(HttpEnergyDataService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it("GETs the dashboard overview", async () => {
    const overview = {
      sites: 1,
      meters: 2,
      acs: { total: 0, on: 0, online: 0, offline: 0 },
      severe: 0,
      moderate: 0,
      low: 0,
      lastSeenAt: null,
      locations: []
    };
    const pending = firstValueFrom(service.getDashboardOverview(scope));
    const request = http.expectOne(`${base}/dashboard/overview`);
    expect(request.request.method).toBe("GET");
    request.flush(overview);
    expect(await pending).toEqual(overview);
  });

  it("GETs /health and returns the healthy report", async () => {
    const body: SystemHealth = { status: "ok", mongo: "up", mqtt: "connected", time: "2026-11-21T10:00:00.000Z" };
    const pending = firstValueFrom(service.getHealth());
    const request = http.expectOne(`${base}/health`);
    expect(request.request.method).toBe("GET");
    expect(request.request.context.get(SUPPRESS_ERROR_TOAST)).toBeTrue();
    request.flush(body);
    expect(await pending).toEqual(body);
  });

  it("returns the degraded report when the API answers 503", async () => {
    const body: SystemHealth = { status: "degraded", mongo: "down", mqtt: "connected", time: "2026-11-21T10:00:00.000Z" };
    const pending = firstValueFrom(service.getHealth());
    http.expectOne(`${base}/health`).flush(body, { status: 503, statusText: "Service Unavailable" });
    expect(await pending).toEqual(body);
  });

  it("reports 'unreachable' instead of failing when the API does not answer", async () => {
    const pending = firstValueFrom(service.getHealth());
    http.expectOne(`${base}/health`).error(new ProgressEvent("error"));
    expect(await pending).toEqual(
      jasmine.objectContaining({ status: "unreachable", mongo: "unknown", mqtt: "unknown" })
    );
  });

  it("GETs the alert-backed notification feed", async () => {
    const feed: AlertNotificationFeed = {
      count: 1,
      items: [{
        id: "ALT-1048",
        tenantId: "tenant-001",
        siteId: "site-001",
        siteName: "Sample Office",
        deviceName: "AHU-03",
        deviceType: "Split AC",
        category: "Temperature",
        message: "Above setpoint",
        severity: "critical",
        status: "open",
        createdAt: "2026-10-29T00:00:00.000Z"
      }]
    };
    const pending = firstValueFrom(service.getNotifications(scope));
    const request = http.expectOne(`${base}/notifications`);
    expect(request.request.method).toBe("GET");
    request.flush(feed);
    expect(await pending).toEqual(feed);
  });

  it("GETs analytics with the report filters as query parameters", async () => {
    const pending = firstValueFrom(
      service.getAnalytics(scope, { startDate: "2025-01-01", endDate: "2025-01-31", state: "KA", city: "", siteId: "site-001" })
    );
    const request = http.expectOne((candidate) => candidate.url === `${base}/analytics`);
    expect(request.request.params.get("startDate")).toBe("2025-01-01");
    expect(request.request.params.get("state")).toBe("KA");
    expect(request.request.params.get("siteId")).toBe("site-001");
    expect(request.request.params.has("store")).toBeFalse();
    request.flush({ totals: {} });
    expect(await pending).toEqual(jasmine.objectContaining({ totals: {} }));
  });
});
