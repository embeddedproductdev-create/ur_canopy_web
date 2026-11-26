import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap } from "@angular/router";
import { provideAnimations } from "@angular/platform-browser/animations";
import { of } from "rxjs";
import { ToastrService } from "ngx-toastr";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { EnergyAlert } from "../../core/models";
import { AlertsComponent } from "./alerts.component";

function buildAlert(index: number, overrides: Partial<EnergyAlert> = {}): EnergyAlert {
  return {
    id: `ALT-${index}`,
    tenantId: "tenant-northstar",
    siteId: "site-pune",
    siteName: "Poonamalle",
    deviceName: `Panasonic ${index}`,
    deviceType: "Window AC",
    category: "Air quality",
    message: "air quality level (S. out of 5)",
    severity: "warning",
    status: "open",
    createdAt: new Date(2025, 0, 5, 15, 20).toISOString(),
    ...overrides
  };
}

describe("AlertsComponent status changes", () => {
  const toastr = jasmine.createSpyObj<ToastrService>("ToastrService", ["info", "success", "error"]);
  let updates: Array<{ id: string; status: string }>;

  function render(alerts: readonly EnergyAlert[]) {
    updates = [];
    const port = {
      getAlerts: () => of(alerts),
      updateAlertStatus: (_scope: unknown, id: string, status: "acknowledged" | "resolved") => {
        updates.push({ id, status });
        return of({ ...alerts.find((alert) => alert.id === id)!, status });
      }
    } as unknown as EnergyDataPort;
    TestBed.configureTestingModule({
      imports: [AlertsComponent],
      providers: [
        provideAnimations(),
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } },
        { provide: ENERGY_DATA, useValue: port },
        { provide: ToastrService, useValue: toastr }
      ]
    });
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(AlertsComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("opens the alert's details when its row is clicked", () => {
    const { fixture, root } = render([buildAlert(1)]);
    expect(root.querySelector(".alert-detail")).toBeNull();
    root.querySelector<HTMLElement>("tbody tr")!.click();
    fixture.detectChanges();
    const detail = root.querySelector(".alert-detail")!;
    expect(detail.textContent).toContain("Panasonic 1");
    expect(detail.textContent).toContain("air quality level");
    expect(detail.textContent).toContain("Open");
  });

  it("acknowledges an open alert, closes the details and updates the row", () => {
    const { fixture, root } = render([buildAlert(1)]);
    root.querySelector<HTMLElement>("tbody tr")!.click();
    fixture.detectChanges();
    root.querySelector<HTMLElement>(".alert-acknowledge")!.click();
    fixture.detectChanges();
    expect(updates).toEqual([{ id: "ALT-1", status: "acknowledged" }]);
    expect(root.querySelector(".alert-detail")).toBeNull();
    expect(root.querySelector(".state-chip")?.textContent?.trim()).toBe("Off");
  });

  it("resolves an alert, and offers no buttons once it is resolved", () => {
    const { fixture, root } = render([buildAlert(1), buildAlert(2, { status: "resolved" })]);
    root.querySelector<HTMLElement>("tbody tr")!.click();
    fixture.detectChanges();
    root.querySelector<HTMLElement>(".alert-resolve")!.click();
    fixture.detectChanges();
    expect(updates).toEqual([{ id: "ALT-1", status: "resolved" }]);
    root.querySelectorAll<HTMLElement>("tbody tr")[1]!.click();
    fixture.detectChanges();
    expect(root.querySelector(".alert-acknowledge")).toBeNull();
    expect(root.querySelector(".alert-resolve")).toBeNull();
  });
});

describe("AlertsComponent", () => {
  const toastr = jasmine.createSpyObj<ToastrService>("ToastrService", ["info", "success", "error"]);

  function render(alerts: readonly EnergyAlert[], alertId?: string) {
    const port = { getAlerts: () => of(alerts) } as unknown as EnergyDataPort;
    TestBed.configureTestingModule({
      imports: [AlertsComponent],
      providers: [
        provideAnimations(),
        {
          provide: ActivatedRoute,
          useValue: { queryParamMap: of(convertToParamMap(alertId === undefined ? {} : { alertId })) }
        },
        { provide: ENERGY_DATA, useValue: port },
        { provide: ToastrService, useValue: toastr }
      ]
    });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(AlertsComponent);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    sessionStorage.clear();
    toastr.info.calls.reset();
    TestBed.resetTestingModule();
  });

  it("shows the design's columns in the table header", () => {
    const fixture = render([buildAlert(1)]);
    const headers = Array.from(fixture.nativeElement.querySelectorAll("th") as NodeListOf<HTMLElement>).map(
      (header) => header.textContent?.trim()
    );
    expect(headers).toEqual(["Date", "Time", "Ac's", "Error", "Type", "Location", "Status"]);
  });

  it("formats each alert as date, time, AC, error, type and location", () => {
    const fixture = render([buildAlert(1)]);
    const cells = Array.from(fixture.nativeElement.querySelectorAll("tbody tr:first-child td") as NodeListOf<HTMLElement>).map(
      (cell) => cell.textContent?.trim()
    );
    expect(cells.slice(0, 6)).toEqual([
      "05/01/2025",
      "15:20",
      "Panasonic 1",
      "air quality level (S. out of 5)",
      "Window AC",
      "Poonamalle"
    ]);
  });

  it("marks open alerts On and the others Off", () => {
    const fixture = render([buildAlert(1), buildAlert(2, { status: "resolved" })]);
    const chips = Array.from(fixture.nativeElement.querySelectorAll(".state-chip") as NodeListOf<HTMLElement>);
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual(["On", "Off"]);
    expect(chips[0]?.classList).toContain("state-on");
    expect(chips[1]?.classList).toContain("state-off");
  });

  it("pages five alerts at a time with Previous disabled on the first page", () => {
    const alerts = Array.from({ length: 11 }, (_, index) => buildAlert(index + 1));
    const fixture = render(alerts);
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll("tbody tr").length).toBe(5);
    const previous = root.querySelector<HTMLButtonElement>("button[aria-label='Previous page']");
    expect(previous?.disabled).toBeTrue();
    const numbers = Array.from(root.querySelectorAll(".pager-page")).map((item) => item.textContent?.trim());
    expect(numbers).toEqual(["1", "2", "3"]);

    root.querySelector<HTMLButtonElement>("button[aria-label='Next page']")?.click();
    fixture.detectChanges();
    expect(root.querySelector(".pager-page.pager-current")?.textContent?.trim()).toBe("2");
    expect(root.querySelector("tbody tr td")?.textContent).toBeDefined();
  });

  it("collapses long page lists with an ellipsis and the last page number", () => {
    const alerts = Array.from({ length: 124 }, (_, index) => buildAlert(index + 1));
    const fixture = render(alerts);
    const items = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll(".pager-page, .pager-gap")
    ).map((item) => item.textContent?.trim());
    expect(items).toEqual(["1", "2", "3", "4", "5", "…", "25"]);
  });

  it("opens the page containing an alertId deep link and highlights that row", () => {
    const alerts = Array.from({ length: 10 }, (_, index) => buildAlert(index + 1));
    const target = alerts[8]!;
    const fixture = render(alerts, target.id);
    const root: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.pageIndex()).toBe(1);
    expect(root.querySelector("tbody tr.alert-highlight")?.getAttribute("data-alert-id")).toBe(target.id);
  });

  it("keeps the Export All button and reports when there is nothing to export", async () => {
    const fixture = render([]);
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>("button.export-button");
    expect(button?.textContent?.trim()).toBe("Export All");
    await fixture.componentInstance.exportAll();
    expect(toastr.info).toHaveBeenCalled();
  });
});
