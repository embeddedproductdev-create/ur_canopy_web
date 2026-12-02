import { provideAnimations } from "@angular/platform-browser/animations";
import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { ToastrService } from "ngx-toastr";
import { delay, Observable, of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { AlertQuery, EnergyDataPort } from "../../core/data/energy-data.port";
import type {
  AcUnit,
  AnalyticsData,
  AnalyticsFilters,
  AlertNotificationFeed,
  DashboardData,  DashboardFilters,
  DashboardOverview,
  DataScope,
  EnergyAlert,
  Meter,
  MeterCommandRecord,
  MeterCommandResult,
  MeterCommandStatus,
  MeterInput,
  Site,
  SystemHealth
} from "../../core/models";
import { ANALYTICS_SAMPLE } from "../../core/data/analytics-sample";
import { SAMPLE_SITES } from "../../core/models";
import { MetersComponent } from "./meters.component";

class FakeEnergyData implements EnergyDataPort {
  lastInput: MeterInput | null = null;
  lastAction: "ADD" | "UPDATE" | null = null;
  nextStatus: MeterCommandStatus = "success";
  nextMessage: string | undefined;
  meterLoads = 0;
  history: readonly MeterCommandRecord[] = [];
  readonly getSites = (_scope: DataScope): Observable<readonly Site[]> => of(SAMPLE_SITES.slice(0, 1));
  readonly getDashboard = (_scope: DataScope, _filters: DashboardFilters): Observable<DashboardData> =>
    of({ kpis: [], energy: [], temperature: [] });
  readonly getDashboardOverview = (_scope: DataScope): Observable<DashboardOverview> =>
    of({ sites: 0, meters: 0, acs: { total: 0, on: 0, online: 0, offline: 0 }, severe: 0, moderate: 0, low: 0, lastSeenAt: null, locations: [] });
  readonly getAcUnits = (): Observable<readonly AcUnit[]> => of([]);
  readonly saveAcUnit = (): Observable<AcUnit> => throwError(() => new Error("not used here"));
  readonly removeAcUnit = (): Observable<void> => of(undefined);
  readonly getFilterCleanings = (): Observable<readonly never[]> => of([]);
  readonly recordFilterCleaning = (): Observable<never> => throwError(() => new Error("not used here"));
  readonly saveSite = (): Observable<Site> => throwError(() => new Error("not used here"));
  readonly removeSite = (): Observable<void> => of(undefined);
  readonly getHealth = (): Observable<SystemHealth> =>
    of({ status: "ok", mongo: "up", mqtt: "connected", time: "2026-11-21T10:00:00.000Z" });
  readonly getAnalytics = (_scope: DataScope, _filters: AnalyticsFilters): Observable<AnalyticsData> =>
    of(ANALYTICS_SAMPLE);
  readonly getAlerts = (_scope: DataScope, _query: AlertQuery): Observable<readonly EnergyAlert[]> => of([]);
  readonly getNotifications = (_scope: DataScope): Observable<AlertNotificationFeed> =>
    of({ count: 0, items: [] });
  readonly getComparison = (): Observable<never> => throwError(() => new Error("not used here"));
  readonly getSiteEnergy = (): Observable<never> => throwError(() => new Error("not used here"));
  readonly updateAlertStatus = (): Observable<never> => throwError(() => new Error("not used here"));
  readonly getAvailableAcNodes = (): Observable<readonly never[]> => of([]);
  readonly getAcReport = (): Observable<never> => throwError(() => new Error("not used here"));
  getMeters(_scope: DataScope): Observable<readonly Meter[]> {
    this.meterLoads += 1;
    return of([SAMPLE_METER]);
  }
  getMeterCommands(_scope: DataScope, _meterId: string): Observable<readonly MeterCommandRecord[]> {
    return of(this.history);
  }

  saveMeter(
    _scope: DataScope,
    input: MeterInput,
    action: "ADD" | "UPDATE"
  ): Observable<MeterCommandResult> {
    this.lastInput = input;
    this.lastAction = action;
    const meter: Meter = {
      id: "meter-new",
      tenantId: "tenant-northstar",
      siteId: input.siteId,
      siteName: "Pune Technology Park",
      gatewaySerial: input.gatewaySerial,
      nodeSerial: input.nodeSerial,
      slaveAddress: input.slaveAddress,
      label: input.label,
      status: "online",
      lastSeen: "2026-10-27T00:00:00.000Z",
      registers: input.registers
    };
    return of({
      meter,
      action,
      status: this.nextStatus,
      ...(this.nextMessage === undefined ? {} : { message: this.nextMessage })
    }).pipe(delay(1200));
  }

  removeMeter(_scope: DataScope, _meterId: string): Observable<MeterCommandResult> {
    return of({
      meter: SAMPLE_METER,
      action: "REMOVE" as const,
      status: "success" as const
    }).pipe(delay(900));
  }
}

const SAMPLE_METER: Meter = {
  id: "meter-test",
  tenantId: "tenant-northstar",
  siteId: "site-pune",
  siteName: "Pune Technology Park",
  gatewaySerial: "GWY00013",
  nodeSerial: "NODE-001",
  slaveAddress: 1,
  label: "Sample meter",
  status: "online",
  lastSeen: "2026-10-27T00:00:00.000Z",
  registers: [
    { ParamIdx: 0, Available: 1, ModbusAddr: 4000, DataType: "FLOAT" }
  ]
};

describe("MetersComponent", () => {
  let data: FakeEnergyData;
  let toastErrors: string[];

  beforeEach(async () => {
    sessionStorage.clear();
    data = new FakeEnergyData();
    toastErrors = [];
    await TestBed.configureTestingModule({
      imports: [MetersComponent],
      providers: [
        provideRouter([]),
        provideAnimations(),
        { provide: ENERGY_DATA, useValue: data },
        {
          provide: ToastrService,
          useValue: {
            success: () => undefined,
            error: (message: string) => toastErrors.push(message),
            warning: () => undefined
          }
        }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("shows the Settings tab bar with a way back to the AC list", () => {
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>("app-settings-tabs nav.settings-tabs a"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/settings/ac", "/settings/meters"]);
  });

  it("rejects a 20-character label without sending a command", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    component.openAddForm();
    component.meterForm.controls.label.setValue("12345678901234567890");
    component.meterForm.controls.gatewaySerial.setValue("GWY00013");
    component.meterForm.controls.nodeSerial.setValue("NODE-001");

    component.submitCommand();

    expect(component.meterForm.controls.label.hasError("maxlength")).toBeTrue();
    expect(component.commandStatus()).toBe("error");
    expect(data.lastInput).toBeNull();
    fixture.destroy();
  }));

  it("accepts a 19-character label and moves from pending to acknowledged success", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    component.openAddForm();
    component.meterForm.controls.label.setValue("1234567890123456789");
    component.meterForm.controls.gatewaySerial.setValue("GWY00013");
    component.meterForm.controls.nodeSerial.setValue("NODE-001");

    component.submitCommand();
    expect(component.commandStatus()).toBe("pending");
    expect(data.lastInput?.label).toBe("1234567890123456789");

    tick(1200);
    expect(component.commandStatus()).toBe("success");
    expect(component.commandMessage()).toContain("acknowledged");
    fixture.destroy();
  }));

  it("limits a template to 26 register rows", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    component.openAddForm();
    for (let index = 0; index < 25; index += 1) {
      component.addRegister();
    }

    expect(component.registers.length).toBe(26);
    component.addRegister();
    expect(component.registers.length).toBe(26);
    fixture.destroy();
  }));

  it("sends an UPDATE command for an existing meter", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    component.editMeter(SAMPLE_METER);
    component.meterForm.controls.label.setValue("Updated meter");

    component.submitCommand();
    expect(component.commandStatus()).toBe("pending");
    expect(data.lastAction).toBe("UPDATE");
    tick(1200);
    expect(component.commandStatus()).toBe("success");
    fixture.destroy();
  }));

  it("requires confirmation and reports the REMOVE acknowledgement", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    component.requestRemove(SAMPLE_METER);

    expect(component.confirmingRemoveId()).toBe(SAMPLE_METER.id);
    component.confirmPendingRemoval();
    expect(component.commandStatus()).toBe("pending");
    tick(900);
    expect(component.commandStatus()).toBe("success");
    expect(component.confirmingRemoveId()).toBeNull();
    fixture.destroy();
  }));

  it("asks in a popup before removing, and leaves the meter alone when cancelled", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const root: HTMLElement = fixture.nativeElement;
    const component = fixture.componentInstance;
    root.querySelector<HTMLElement>(".remove-action")!.click();
    fixture.detectChanges();
    expect(root.querySelector("[role='alertdialog']")?.textContent).toContain(SAMPLE_METER.label);
    expect(root.querySelector(".confirm-remove")).toBeNull();
    root.querySelector<HTMLElement>(".confirm-no")!.click();
    fixture.detectChanges();
    expect(root.querySelector("[role='alertdialog']")).toBeNull();
    expect(component.confirmingRemoveId()).toBeNull();
    expect(component.commandStatus()).toBeNull();
    fixture.destroy();
  }));

  it("removes from the popup and closes it when the device answers", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const root: HTMLElement = fixture.nativeElement;
    root.querySelector<HTMLElement>(".remove-action")!.click();
    fixture.detectChanges();
    root.querySelector<HTMLElement>(".confirm-yes")!.click();
    fixture.detectChanges();
    expect(root.querySelector<HTMLButtonElement>(".confirm-yes")?.disabled).toBeTrue();
    tick(900);
    fixture.detectChanges();
    expect(root.querySelector("[role='alertdialog']")).toBeNull();
    expect(fixture.componentInstance.commandStatus()).toBe("success");
    fixture.destroy();
  }));

  it("shows the command history in a popup, not as a section of the page", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    data.history = [
      { id: "cmd-1", meterId: SAMPLE_METER.id, action: "UPDATE", status: "error", message: "The meter was not found.", msgSeqNo: 4, createdAt: "2026-10-29T00:00:00.000Z", acknowledgedAt: null, errorSource: "NODE", errorCode: "X" }
    ];
    const root: HTMLElement = fixture.nativeElement;
    root.querySelector<HTMLElement>("[aria-label='Command history']")!.click();
    tick();
    fixture.detectChanges();
    const dialog = root.querySelector("[role='dialog']");
    expect(dialog?.textContent).toContain("Command history");
    expect(dialog?.textContent).toContain("The meter was not found.");
    expect(root.querySelector(".history-card")).toBeNull();
    root.querySelector<HTMLElement>(".modal-close")!.click();
    fixture.detectChanges();
    expect(root.querySelector("[role='dialog']")).toBeNull();
    expect(fixture.componentInstance.historyMeterId()).toBeNull();
    fixture.destroy();
  }));

  function submitAdd(component: MetersComponent): void {
    component.openAddForm();
    component.meterForm.controls.label.setValue("Main incomer");
    component.meterForm.controls.gatewaySerial.setValue("GWY00013");
    component.meterForm.controls.nodeSerial.setValue("NODE-001");
    component.submitCommand();
  }

  it("shows the mapped device message and an error toast when the device rejects a command", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    data.nextStatus = "error";
    data.nextMessage = "A meter already exists at this node and slave address.";

    submitAdd(component);
    tick(1200);

    expect(component.commandStatus()).toBe("error");
    expect(component.commandMessage()).toBe("A meter already exists at this node and slave address.");
    expect(toastErrors).toContain("A meter already exists at this node and slave address.");
    fixture.destroy();
  }));

  it("shows a timed out message when the device does not acknowledge", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    data.nextStatus = "timeout";
    data.nextMessage = "The command timed out waiting for the device to respond.";

    submitAdd(component);
    tick(1200);

    expect(component.commandStatus()).toBe("timeout");
    expect(component.commandMessage()).toContain("timed out");
    expect(toastErrors.some((message) => message.includes("timed out"))).toBeTrue();
    fixture.destroy();
  }));

  it("reloads the meter list after a successful command", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const loadsBefore = data.meterLoads;

    submitAdd(fixture.componentInstance);
    tick(1200);

    expect(data.meterLoads).toBe(loadsBefore + 1);
    fixture.destroy();
  }));

  it("loads the command history for a meter", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    data.history = [
      {
        id: "cmd-1",
        meterId: SAMPLE_METER.id,
        action: "UPDATE",
        status: "error",
        message: "The meter was not found at this node and slave address.",
        msgSeqNo: 4,
        createdAt: "2026-10-29T00:00:00.000Z",
        acknowledgedAt: null,
        errorSource: "NODE",
        errorCode: "MODBUS_DEVICE_NOT_FOUND"
      }
    ];
    const component = fixture.componentInstance;

    component.showHistory(SAMPLE_METER);
    tick();

    expect(component.historyMeterId()).toBe(SAMPLE_METER.id);
    expect(component.history()).toHaveSize(1);
    expect(component.history()[0]?.message).toContain("not found");
    fixture.destroy();
  }));

  it("uses the same readable font sizes as the other pages", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const size = (selector: string): number => {
      const element = root.querySelector(selector);
      expect(element).withContext(selector).not.toBeNull();
      return parseFloat(getComputedStyle(element!).fontSize);
    };

    expect(size(".page-heading h1")).toBeGreaterThanOrEqual(18);
    expect(size(".page-heading p")).toBeGreaterThanOrEqual(13);
    expect(size(".breadcrumb")).toBeGreaterThanOrEqual(12);
    expect(size(".meters-summary small")).toBeGreaterThanOrEqual(12);
    expect(size(".table-card-heading h2")).toBeGreaterThanOrEqual(16);
    expect(size(".meters-table td")).toBeGreaterThanOrEqual(13);
    expect(size(".meters-table th")).toBeGreaterThanOrEqual(12);
    expect(size(".primary-button")).toBeGreaterThanOrEqual(13);

    fixture.componentInstance.openAddForm();
    fixture.detectChanges();
    expect(size(".form-field")).toBeGreaterThanOrEqual(13);
    expect(size(".form-field input")).toBeGreaterThanOrEqual(14);
    expect(size(".form-field select")).toBeGreaterThanOrEqual(14);
    expect(size(".field-hint")).toBeGreaterThanOrEqual(12);
    expect(size(".register-table th")).toBeGreaterThanOrEqual(12);
    expect(size(".register-table input")).toBeGreaterThanOrEqual(13);
    expect(size(".secondary-button")).toBeGreaterThanOrEqual(13);
    fixture.destroy();
  }));
});
