import { provideAnimations } from "@angular/platform-browser/animations";
import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { ToastrService } from "ngx-toastr";
import { delay, Observable, of } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { AlertQuery, EnergyDataPort } from "../../core/data/energy-data.port";
import type {
  DashboardData,
  DashboardFilters,
  DataScope,
  EnergyAlert,
  Meter,
  MeterCommandResult,
  MeterInput,
  Site
} from "../../core/models";
import { SAMPLE_SITES } from "../../core/models";
import { MetersComponent } from "./meters.component";

class FakeEnergyData implements EnergyDataPort {
  lastInput: MeterInput | null = null;
  lastAction: "ADD" | "UPDATE" | null = null;
  readonly getSites = (_scope: DataScope): Observable<readonly Site[]> => of(SAMPLE_SITES.slice(0, 1));
  readonly getDashboard = (_scope: DataScope, _filters: DashboardFilters): Observable<DashboardData> =>
    of({ kpis: [], energy: [], temperature: [] });
  readonly getAlerts = (_scope: DataScope, _query: AlertQuery): Observable<readonly EnergyAlert[]> => of([]);
  readonly getMeters = (_scope: DataScope): Observable<readonly Meter[]> => of([SAMPLE_METER]);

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
    return of({ meter, action, status: "success" as const }).pipe(delay(1200));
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
    { ParamIdx: 1, Available: 1, ModbusAddr: 4000, DataType: "FLOAT32" }
  ]
};

describe("MetersComponent", () => {
  let data: FakeEnergyData;

  beforeEach(async () => {
    sessionStorage.clear();
    data = new FakeEnergyData();
    await TestBed.configureTestingModule({
      imports: [MetersComponent],
      providers: [
        provideRouter([]),
        provideAnimations(),
        { provide: ENERGY_DATA, useValue: data },
        {
          provide: ToastrService,
          useValue: { success: () => undefined, error: () => undefined, warning: () => undefined }
        }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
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

  it("limits a template to 30 register rows", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(MetersComponent);
    fixture.detectChanges();
    tick();
    const component = fixture.componentInstance;
    component.openAddForm();
    for (let index = 0; index < 29; index += 1) {
      component.addRegister();
    }

    expect(component.registers.length).toBe(30);
    component.addRegister();
    expect(component.registers.length).toBe(30);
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
});
