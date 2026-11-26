import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import { Observable, of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { AcReport, TrendPeriod } from "../../core/models";
import { BackNavigationService } from "../../shared/layout/back-navigation.service";
import { ApexViewComponent } from "../../shared/components/apex-view.component";
import { AcReportComponent } from "./ac-report.component";

const DAY = 86_400_000;

const REPORT: AcReport = {
  period: "1d",
  unit: {
    id: "ac-1",
    name: "Reception AC",
    siteName: "Sample Office",
    installedAt: new Date(Date.now() - 45 * DAY).toISOString(),
    make: "Samsung",
    type: "Ductable",
    deviceType: "Device 1",
    tonnage: 1.5
  },
  temperature: { labels: ["10:00", "11:00"], set: [24, null], room: [26.5, null] },
  runningHours: { labels: ["10:00", "11:00"], hours: [0.5, 0.25] },
  alerts: [
    { date: "2026-11-05T08:30:00.000Z", ac: "Reception AC", error: "Hazard temperature", type: "AC", location: "Sample Office", fixed: true },
    { date: "2026-11-06T09:00:00.000Z", ac: "Reception AC", error: "Device offline", type: "AC", location: "Sample Office", fixed: false }
  ],
  alertCount: { open: 1, total: 2 }
};

describe("AcReportComponent", () => {
  let calls: Array<{ acId: string; period: TrendPeriod }>;
  let result: AcReport | Error;

  function render() {
    calls = [];
    const port: Partial<EnergyDataPort> = {
      getAcReport: (_scope, acId, period): Observable<AcReport> => {
        calls.push({ acId, period });
        return result instanceof Error ? throwError(() => result) : of({ ...result, period });
      }
    };
    TestBed.configureTestingModule({
      imports: [AcReportComponent],
      providers: [
        provideRouter([]),
        { provide: ENERGY_DATA, useValue: port },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ siteId: "site-1", acId: "ac-1" }) } } }
      ]
    });
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(AcReportComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim();

  beforeEach(() => {
    result = REPORT;
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("loads the report of the AC in the address, for one day first", () => {
    render();
    expect(calls).toEqual([{ acId: "ac-1", period: "1d" }]);
  });

  it("the back arrow returns to the page the user came from, falling back to the site page", () => {
    const { fixture, root } = render();
    const back = spyOn(TestBed.inject(BackNavigationService), "back");
    const link = root.querySelector<HTMLAnchorElement>("a.back-link")!;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBeTrue();
    expect(back).toHaveBeenCalledWith(["/location", "site-1"]);
  });

  it("shows the AC's name with a way back to its site's Location page", () => {
    const { root } = render();
    expect(text(root, ".report-ac")).toBe("Reception AC");
    expect(root.querySelector(".back-link")?.getAttribute("href")).toBe("/location/site-1");
  });

  it("lists the AC's info: group, how long it has been installed, device type, brand and open alerts out of all", () => {
    const { root } = render();
    const rows = Array.from(root.querySelectorAll(".info-row")).map((row) => [text(row, ".info-label"), text(row, ".info-value")]);
    expect(rows).toEqual([
      ["Group", "Sample Office"],
      ["How Long Device Installed", "45 days"],
      ["Device Type", "Device 1"],
      ["Brand", "Samsung"],
      ["Device Alerts", "01/02"]
    ]);
  });

  it("shows a dash for details that were never recorded", () => {
    result = { ...REPORT, unit: { ...REPORT.unit, make: null, deviceType: null } };
    const { root } = render();
    const values = Array.from(root.querySelectorAll(".info-row .info-value")).map((value) => value.textContent?.trim());
    expect(values[2]).toBe("—");
    expect(values[3]).toBe("—");
  });

  it("offers the periods of the design and reloads the report for the one chosen", () => {
    const { fixture, root } = render();
    expect(Array.from(root.querySelectorAll(".period-pill")).map((pill) => pill.textContent?.trim())).toEqual(["1 Day", "1 week", "1 Month", "3 Months", "6 Months", "1 Year"]);
    expect(root.querySelector(".period-pill[aria-pressed='true']")?.textContent?.trim()).toBe("1 Day");
    root.querySelectorAll<HTMLButtonElement>(".period-pill")[1]!.click();
    fixture.detectChanges();
    expect(calls.at(-1)).toEqual({ acId: "ac-1", period: "1w" });
    expect(root.querySelector(".period-pill[aria-pressed='true']")?.textContent?.trim()).toBe("1 week");
  });

  it("lists the alerts: date, AC, error, type, location and whether they are fixed", () => {
    const { root } = render();
    const rows = Array.from(root.querySelectorAll(".alert-row")).map((row) => ({
      cells: Array.from(row.querySelectorAll("td:not(.fixed-cell)")).map((cell) => cell.textContent?.trim()),
      fixed: text(row, ".fixed-chip"),
      yes: row.querySelector(".fixed-chip")?.classList.contains("yes")
    }));
    expect(rows).toEqual([
      { cells: ["05/11/2026", "Reception AC", "Hazard temperature", "AC", "Sample Office"], fixed: "yes", yes: true },
      { cells: ["06/11/2026", "Reception AC", "Device offline", "AC", "Sample Office"], fixed: "no", yes: false }
    ]);
  });

  it("says so when the AC has no alerts", () => {
    result = { ...REPORT, alerts: [], alertCount: { open: 0, total: 0 } };
    const { root } = render();
    expect(root.querySelector(".alert-row")).toBeNull();
    expect(text(root, ".no-alerts")).toBe("No alerts for this AC.");
  });

  it("says so when the AC has not reported in the period, instead of drawing empty charts", () => {
    result = { ...REPORT, temperature: { labels: ["10:00"], set: [null], room: [null] }, runningHours: { labels: ["10:00"], hours: [0] } };
    const { root } = render();
    expect(text(root, ".no-reports")).toContain("No reports from this AC in this period");
  });

  it("does not offer a schedule: scheduling is outside the agreed scope", () => {
    const { root } = render();
    expect(root.textContent).not.toContain("Add Schedule");
  });

  it("shows an error with a retry button when the report cannot be loaded", () => {
    result = new Error("offline");
    const { fixture, root } = render();
    expect(root.querySelector("[role='alert']")?.textContent).toContain("could not be loaded");
    result = REPORT;
    root.querySelector<HTMLButtonElement>(".retry")!.click();
    fixture.detectChanges();
    expect(text(root, ".report-ac")).toBe("Reception AC");
  });
});
