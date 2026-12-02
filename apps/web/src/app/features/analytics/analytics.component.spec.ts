import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import { ANALYTICS_SAMPLE } from "../../core/data/analytics-sample";
import { MockEnergyDataService } from "../../core/data/mock-energy-data.service";
import type { AnalyticsData } from "../../core/models";
import { ApexViewComponent } from "../../shared/components/apex-view.component";
import { AnalyticsComponent } from "./analytics.component";

describe("AnalyticsComponent", () => {
  let port: MockEnergyDataService;

  function render(role: "platform_admin" = "platform_admin") {
    port = new MockEnergyDataService();
    TestBed.configureTestingModule({
      imports: [AnalyticsComponent],
      providers: [{ provide: ENERGY_DATA, useValue: port }]
    });
    // Chart drawing is ApexCharts' job; these tests cover the report's own behaviour.
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs(role);
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    tick(600);
    fixture.detectChanges();
    return fixture;
  }

  function text(root: ParentNode, selector: string): (string | undefined)[] {
    return Array.from(root.querySelectorAll(selector)).map((item) => item.textContent?.trim());
  }

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("shows the four report totals", fakeAsync(() => {
    const root: HTMLElement = render().nativeElement;
    const tiles = Array.from(root.querySelectorAll(".kpi-tile")).map((tile) => ({
      label: tile.querySelector(".kpi-label")?.textContent?.trim(),
      value: tile.querySelector(".kpi-value")?.textContent?.trim()
    }));
    expect(tiles).toEqual([
      { label: "Total Consumption", value: "209.94 kWh" },
      { label: "Energy Saved", value: "107.68 kWh" },
      { label: "Money Saved", value: "₹ 209.94" },
      { label: "CO2 Mitigated", value: "97.99 Kg CO₂e" }
    ]);
  }));

  it("renders every report section in the design's order", fakeAsync(() => {
    const root: HTMLElement = render().nativeElement;
    expect(text(root, ".report-card h2")).toEqual([
      "Monthly Energy Consumption",
      "Today Energy Consumption",
      "Energy Saved",
      "CO2 Mitigated",
      "Average Set Temperature & Room Temperature",
      "Energy Efficacy Ratio",
      "Asset Health Monitoring",
      "Room Temperature Versus Outside Temperature",
      "KWH & weather outside",
      "Comparison Graph / Trend",
      "Energy Consumption Summary",
      "Sustainability Matrix"
    ]);
  }));

  it("shows the efficacy ratio as a percentage", fakeAsync(() => {
    const root: HTMLElement = render().nativeElement;
    expect(root.querySelector(".gauge-value")?.textContent?.trim()).toBe("63%");
  }));

  it("lists four ranked rows and reveals the rest on Show More", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const list = root.querySelector(".rank-list-energy")!;
    expect(text(list, ".rank-name").slice(0, 2)).toEqual(["Poonamalle", "Indira Nagar"]);
    expect(list.querySelectorAll(".rank-row").length).toBe(4);
    list.querySelector<HTMLButtonElement>("button.show-more")!.click();
    fixture.detectChanges();
    expect(list.querySelectorAll(".rank-row").length).toBe(6);
  }));

  it("switches the Energy Saved headline between INR and KWH", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector(".saved-total")?.textContent?.trim()).toBe("₹ 5,05,120");
    const kwh = Array.from(root.querySelectorAll<HTMLButtonElement>(".unit-toggle button")).find(
      (button) => button.textContent?.trim() === "KWH"
    )!;
    kwh.click();
    fixture.detectChanges();
    expect(kwh.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".saved-total")?.textContent?.trim()).toBe("1,07,680 kWh");
  }));

  it("lets each trend card pick its own period", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const cards = root.querySelectorAll(".trend-card");
    const firstYear = Array.from(cards[0]!.querySelectorAll<HTMLButtonElement>(".period-pill")).find(
      (pill) => pill.textContent?.trim() === "1 Year"
    )!;
    firstYear.click();
    fixture.detectChanges();
    expect(firstYear.getAttribute("aria-pressed")).toBe("true");
    const secondDay = Array.from(cards[1]!.querySelectorAll<HTMLButtonElement>(".period-pill")).find(
      (pill) => pill.textContent?.trim() === "1 Day"
    )!;
    expect(secondDay.getAttribute("aria-pressed")).toBe("true");
  }));

  it("fills the two summary tables", fakeAsync(() => {
    const root: HTMLElement = render().nativeElement;
    expect(root.querySelectorAll(".summary-table tbody tr").length).toBe(4);
    expect(text(root, ".summary-table tbody tr:first-child td")).toEqual(["1", "Poonamalle", "45,200", "86.5"]);
    expect(root.querySelectorAll(".matrix-table tbody tr").length).toBe(4);
    expect(text(root, ".matrix-table tbody tr:first-child td")).toEqual([
      "Energy Efficiency Upgrades",
      "12.5",
      "₹1200"
    ]);
  }));

  function choose(fixture: ReturnType<typeof render>, name: string, value: string): void {
    const element = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement | HTMLSelectElement>(
      `[name='${name}']`
    )!;
    element.value = value;
    element.dispatchEvent(new Event("change"));
    fixture.detectChanges();
  }

  function options(root: HTMLElement, name: string): (string | undefined)[] {
    return text(root, `select[name='${name}'] option`);
  }

  it("offers only the cities and stores that belong to the chosen state", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    expect(options(root, "state")).toEqual(["All", "Maharashtra", "Karnataka"]);
    choose(fixture, "state", "Karnataka");
    expect(options(root, "city")).toEqual(["All", "Bengaluru"]);
    expect(options(root, "siteId")).toEqual(["All", "Bengaluru Innovation Campus"]);
    choose(fixture, "state", "Maharashtra");
    choose(fixture, "city", "Mumbai");
    expect(options(root, "siteId")).toEqual(["All", "Mumbai Central Office"]);
  }));

  it("clears a city and store that do not belong to a newly chosen state", fakeAsync(() => {
    const fixture = render();
    choose(fixture, "city", "Pune");
    choose(fixture, "siteId", "site-pune");
    choose(fixture, "state", "Karnataka");
    expect(fixture.componentInstance.filters()).toEqual(
      jasmine.objectContaining({ state: "Karnataka", city: "", siteId: "" })
    );
  }));

  it("reloads the report for the chosen dates and store on Submit", fakeAsync(() => {
    const fixture = render();
    spyOn(port, "getAnalytics").and.callThrough();
    const root: HTMLElement = fixture.nativeElement;
    choose(fixture, "startDate", "2026-10-01");
    choose(fixture, "endDate", "2026-10-31");
    choose(fixture, "siteId", "site-mumbai");
    root.querySelector<HTMLButtonElement>("button.submit-button")!.click();
    tick(600);
    fixture.detectChanges();
    expect(port.getAnalytics).toHaveBeenCalledWith(
      jasmine.objectContaining({ tenantId: "platform" }),
      jasmine.objectContaining({ startDate: "2026-10-01", endDate: "2026-10-31", siteId: "site-mumbai" })
    );
  }));

  it("starts with a date range from the first day of last month to today", fakeAsync(() => {
    const filters = render().componentInstance.filters();
    expect(filters.startDate).toMatch(/^\d{4}-\d{2}-01$/);
    expect(filters.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(filters.startDate <= filters.endDate).toBeTrue();
  }));

  it("blocks Submit and explains why when the end date is before the start date", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    choose(fixture, "startDate", "2026-11-21");
    choose(fixture, "endDate", "2026-11-01");
    expect(root.querySelector<HTMLButtonElement>("button.submit-button")!.disabled).toBeTrue();
    expect(root.querySelector(".filter-error")?.textContent).toContain("End date must be on or after the start date");
  }));

  it("opens the site breakdown popup and closes it with the X or Escape", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector("[role='dialog']")).toBeNull();
    root.querySelector<HTMLButtonElement>("button.expand-button")!.click();
    fixture.detectChanges();
    expect(root.querySelector("[role='dialog']")).not.toBeNull();
    root.querySelector<HTMLButtonElement>("[role='dialog'] button[aria-label='Close']")!.click();
    fixture.detectChanges();
    expect(root.querySelector("[role='dialog']")).toBeNull();

    root.querySelector<HTMLButtonElement>("button.expand-button")!.click();
    fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    fixture.detectChanges();
    expect(root.querySelector("[role='dialog']")).toBeNull();
  }));

  it("labels energy headlines in kWh, not kW", fakeAsync(() => {
    const root: HTMLElement = render().nativeElement;
    expect(text(root, ".headline.green").slice(0, 2)).toEqual(["14,760 kWh", "2,147 kWh"]);
  }));
});

/** An answer from an API that does not send the last-week series yet. */
const OLD_API = JSON.parse(JSON.stringify(ANALYTICS_SAMPLE)) as AnalyticsData;
const oldToday = OLD_API.today as unknown as Record<string, unknown>;
delete oldToday["lastWeek"];
delete oldToday["deltaLastWeekKwh"];

describe("AnalyticsComponent as designed (V3)", () => {
  let port: MockEnergyDataService;

  function render() {
    port = new MockEnergyDataService();
    TestBed.configureTestingModule({ imports: [AnalyticsComponent], providers: [{ provide: ENERGY_DATA, useValue: port }] });
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    tick(600);
    fixture.detectChanges();
    tick(600);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("shows the filter dates as dd-mm-yyyy and sends them as ISO dates", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const start = root.querySelector<HTMLInputElement>(".filter-row .date-text")!;
    expect(start.placeholder).toBe("dd-mm-yyyy");
    expect(start.value).toMatch(/^01-\d{2}-\d{4}$/);
    start.value = "01-09-2026";
    start.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    expect(fixture.componentInstance.filters().startDate).toBe("2026-09-01");
  }));

  it("plots twelve months from January to December, with the months that have data in their place", fakeAsync(() => {
    const fixture = render();
    const options = fixture.componentInstance.monthlyOptions();
    expect((options.xaxis?.categories as string[])).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
    expect((options.series as Array<{ data: number[] }>)[0]!.data).toHaveSize(12);
  }));

  it("puts the earlier months of the year (January, March, November) on their own month of the axis", fakeAsync(() => {
    const report: AnalyticsData = { ...ANALYTICS_SAMPLE, months: ["Jan 2026", "Mar 2026", "Nov 2026"], monthly: { ...ANALYTICS_SAMPLE.monthly, values: [34, 50, 32.5] } };
    TestBed.configureTestingModule({
      imports: [AnalyticsComponent],
      providers: [{ provide: ENERGY_DATA, useValue: { getSites: () => of([]), getAnalytics: () => of(report) } as unknown as EnergyDataPort }]
    });
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    tick(600);
    fixture.detectChanges();
    const data = (fixture.componentInstance.monthlyOptions().series as Array<{ data: number[] }>)[0]!.data;
    expect(data).toEqual([34, 0, 50, 0, 0, 0, 0, 0, 0, 0, 32.5, 0]);
  }));

  it("writes the monthly change with its own sign, never a doubled one", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const delta = root.querySelector(".hero-card .delta")?.textContent?.trim() ?? "";
    expect(delta).toMatch(/^[+-]\d/);
    expect(delta).not.toMatch(/[+-][+-]/);
    const component = fixture.componentInstance;
    expect(component.signedKwh(-31052.263)).toBe("-31,052.263 kWh");
    expect(component.signedKwh(1400)).toBe("+1,400 kWh");
    expect(component.signedKwh(0)).toBe("0 kWh");
  }));

  it("has a share button on the group, asset health, trend and comparison cards, each opening that section's graph", fakeAsync(() => {
    const root: HTMLElement = render().nativeElement;
    const labels = Array.from(root.querySelectorAll<HTMLButtonElement>("button.share-button")).map((button) => button.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Open the report graphs",
      "Open Asset Health Monitoring",
      "Open Room Temperature Versus Outside Temperature graph",
      "Open KWH & weather outside graph",
      "Open Comparison Graph / Trend graph"
    ]);
  }));

  it("opens a popup with the graph when a share button is pressed, and downloads nothing", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const download = spyOn(URL, "createObjectURL").and.callThrough();
    const expectedCharts = [2, 0, 1, 0, 1]; // overview: monthly + today; asset: lists; room; weather (no data in the sample); comparison
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>("button.share-button"));
    buttons.forEach((button, index) => {
      if (button.disabled) return;
      button.click();
      fixture.detectChanges();
      const popup = root.querySelector(".graph-popup");
      expect(popup).withContext("button " + index).not.toBeNull();
      expect(popup!.querySelectorAll("app-apex-view").length).withContext("charts in popup " + index).toBeGreaterThanOrEqual(expectedCharts[index] === 0 ? 0 : 1);
      expect(popup!.querySelector("button[download], a[download]")).toBeNull();
      expect(/download|export/i.test(popup!.textContent ?? "")).withContext("popup " + index).toBeFalse();
      root.querySelector<HTMLButtonElement>("app-modal button.modal-close")!.click();
      fixture.detectChanges();
      expect(root.querySelector(".graph-popup")).toBeNull();
    });
    expect(download).not.toHaveBeenCalled();
  }));

  it("shows the asset health lists in full in its popup", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    root.querySelectorAll<HTMLButtonElement>("button.share-button")[1]!.click();
    fixture.detectChanges();
    expect(root.querySelectorAll(".graph-popup .rank-row").length).toBeGreaterThanOrEqual(4);
  }));

  it("closes the graph popup with Escape", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    root.querySelector<HTMLButtonElement>("button.share-button")!.click();
    fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    fixture.detectChanges();
    expect(root.querySelector(".graph-popup")).toBeNull();
  }));

  it("draws the Figma icon (two arrows around a lightning bolt) on the two hero cards, and it does nothing", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const icons = Array.from(root.querySelectorAll(".hero-card .card-icon"));
    expect(icons).toHaveSize(2);
    for (const icon of icons) {
      expect(icon.tagName).not.toBe("BUTTON");
      expect(icon.querySelector("svg.sync-bolt")).not.toBeNull();
      expect(icon.querySelector(".fa-arrows-rotate")).toBeNull();
    }
  }));

  it("compares today with yesterday at first, and with the same day last week when that button is pressed", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const [yesterday, lastWeek] = Array.from(root.querySelectorAll<HTMLButtonElement>("button.compare-tag"));
    expect(yesterday?.textContent?.trim()).toBe("Today Energy Consumption VS Yesterday");
    expect(lastWeek?.textContent?.trim()).toBe("Today Energy Consumption VS Same Day Last Week");
    expect(yesterday?.getAttribute("aria-pressed")).toBe("true");
    expect(lastWeek?.getAttribute("aria-pressed")).toBe("false");
    const heroDelta = () => root.querySelectorAll(".hero-card")[1]!.querySelector(".delta")!.textContent!.replace(/\s+/g, " ").trim();
    expect(heroDelta()).toBe("-140 kWhvs Yesterday");
    expect((fixture.componentInstance.todayOptions().series as Array<{ name: string }>)[1]!.name).toBe("Yesterday");
    lastWeek!.click();
    fixture.detectChanges();
    expect(lastWeek?.getAttribute("aria-pressed")).toBe("true");
    expect(yesterday?.getAttribute("aria-pressed")).toBe("false");
    expect(heroDelta()).toBe("215 kWhvs Same Day Last Week");
    expect((fixture.componentInstance.todayOptions().series as Array<{ name: string }>)[1]!.name).toBe("Same Day Last Week");
    yesterday!.click();
    fixture.detectChanges();
    expect(heroDelta()).toBe("-140 kWhvs Yesterday");
  }));

  it("disables the last-week button when the API did not send that series", () => {
    TestBed.configureTestingModule({
      imports: [AnalyticsComponent],
      providers: [{ provide: ENERGY_DATA, useValue: { getSites: () => of([]), getAnalytics: () => of(OLD_API) } as unknown as EnergyDataPort }]
    });
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll<HTMLButtonElement>("button.compare-tag")[1]?.disabled).toBeTrue();
  });

  it("builds the rows of each export from what is on screen", fakeAsync(() => {
    const component = render().componentInstance;
    const overview = component.sectionRows("overview")!;
    expect(overview.header).toEqual(["Month", "Energy (kWh)"]);
    expect(overview.rows).toHaveSize(12);
    const asset = component.sectionRows("asset")!;
    expect(asset.header).toEqual(["List", "Rank", "Name", "Value"]);
    expect(asset.rows[0]).toEqual(["High Energy Consumption Sites", 1, "Poonamalle", "91500 kWh"]);
    const comparison = component.sectionRows("comparison")!;
    expect(comparison.header).toEqual(["Period", "Pune Technology Park (kWh)", "Mumbai Central Office (kWh)"]);
  }));

  it("keeps the layout of sections that have no data yet: the Energy Saved toggle and the gauge frame stay in place", () => {
    TestBed.configureTestingModule({
      imports: [AnalyticsComponent],
      providers: [{ provide: ENERGY_DATA, useValue: { getSites: () => of([]), getAnalytics: () => of(NO_DATA) } as unknown as EnergyDataPort }]
    });
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(Array.from(root.querySelectorAll(".unit-toggle button")).map((b) => b.textContent?.trim())).toEqual(["INR", "KWH"]);
    expect(root.querySelector(".gauge-value")?.textContent?.trim()).toBe("—");
    expect(root.querySelector(".trend-card .pill-row")).not.toBeNull();
    expect(root.querySelector(".comparison-hint")?.textContent).toContain("Choose two stores");
  });

  it("keeps the Sustainability Matrix table frame, with its three columns, while it has no data", () => {
    TestBed.configureTestingModule({
      imports: [AnalyticsComponent],
      providers: [{ provide: ENERGY_DATA, useValue: { getSites: () => of([]), getAnalytics: () => of(NO_DATA) } as unknown as EnergyDataPort }]
    });
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(Array.from(root.querySelectorAll(".matrix-table thead th")).map((th) => th.textContent?.trim())).toEqual(["location wise", "CO2 Reduction (tons)", "Energy Saved in INR"]);
    expect(root.querySelector(".matrix-table tbody")?.children.length).toBe(0);
  });
});

const NO_DATA: AnalyticsData = {
  totals: { consumptionKwh: 5, energySavedKwh: null, moneySavedInr: null, co2KgMitigated: null },
  months: ["Nov 2026"],
  monthly: { storeLabel: "All sites : 1", totalKw: 5, changeKwh: -3, values: [5] },
  today: { hours: ["00"], totalKw: 1, deltaKwh: 0, today: [1], yesterday: [1] },
  energySaved: null,
  co2: null,
  temperature: null,
  efficacyRatioPct: null,
  siteBreakdown: [],
  assetHealth: { highEnergySites: [], highUtilization: null, filterCleaned: null, filterStatus: null },
  roomVsOutside: null,
  kwhWeather: null,
  comparison: null,
  consumptionSummary: [],
  sustainability: null
};

describe("AnalyticsComponent store comparison", () => {
  let port: MockEnergyDataService;
  let calls: unknown[][];

  function render() {
    port = new MockEnergyDataService();
    calls = [];
    const original = port.getComparison.bind(port);
    port.getComparison = (...args: Parameters<typeof original>) => {
      calls.push(args.slice(1));
      return original(...args);
    };
    TestBed.configureTestingModule({
      imports: [AnalyticsComponent],
      providers: [{ provide: ENERGY_DATA, useValue: port }]
    });
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    tick(600);
    fixture.detectChanges();
    tick(600);
    fixture.detectChanges();
    firstCall = calls.slice();
    calls.length = 0;
    return fixture;
  }

  let firstCall: unknown[][] = [];

  function choose(fixture: { detectChanges(): void }, root: HTMLElement, name: string, value: string) {
    const select = root.querySelector<HTMLSelectElement>(`.comparison-card select[name='${name}']`)!;
    select.value = value;
    select.dispatchEvent(new Event("change"));
    fixture.detectChanges();
  }
  const optionValues = (root: HTMLElement, name: string) =>
    Array.from(root.querySelectorAll<HTMLOptionElement>(`.comparison-card select[name='${name}'] option`)).map((option) => option.value);

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("compares the first two stores by itself, so the chart is filled when the page opens, as in the design", fakeAsync(() => {
    const root: HTMLElement = render().nativeElement;
    expect(firstCall).toEqual([["site-pune", "site-mumbai", "1d"]]);
    expect(root.querySelector(".comparison-hint")).toBeNull();
    expect(root.querySelector<HTMLButtonElement>(".comparison-search")?.disabled).toBeFalse();
    expect(Array.from(root.querySelectorAll(".comparison-card .legend-dot")).map((item) => item.textContent?.trim())).toEqual([
      "Pune Technology Park",
      "Mumbai Central Office"
    ]);
    expect(root.querySelector<HTMLSelectElement>(".comparison-card select[name='xAxis']")?.disabled).toBeTrue();
    expect(root.querySelector<HTMLSelectElement>(".comparison-card select[name='yAxis']")?.disabled).toBeTrue();
  }));

  it("narrows each store list to its chosen location", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    expect(optionValues(root, "storeA")).toEqual(["", "site-pune", "site-mumbai", "site-bengaluru"]);
    choose(fixture, root, "locationA", "Pune");
    expect(optionValues(root, "storeA")).toEqual(["", "site-pune"]);
    expect(optionValues(root, "storeB")).toEqual(["", "site-pune", "site-mumbai", "site-bengaluru"]);
  }));

  it("compares the chosen stores when Search is pressed and names them in the legend", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    choose(fixture, root, "storeA", "site-pune");
    choose(fixture, root, "storeB", "site-mumbai");
    expect(root.querySelector<HTMLButtonElement>(".comparison-search")?.disabled).toBeFalse();
    root.querySelector<HTMLElement>(".comparison-search")!.click();
    tick(600);
    fixture.detectChanges();
    expect(calls).toEqual([["site-pune", "site-mumbai", "1d"]]);
    expect(root.querySelector(".comparison-hint")).toBeNull();
    expect(Array.from(root.querySelectorAll(".comparison-card .legend-dot")).map((item) => item.textContent?.trim())).toEqual([
      "Pune Technology Park",
      "Mumbai Central Office"
    ]);
  }));

  it("compares again for a different period once two stores are chosen", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    choose(fixture, root, "storeA", "site-pune");
    choose(fixture, root, "storeB", "site-mumbai");
    root.querySelector<HTMLElement>(".comparison-search")!.click();
    tick(600);
    fixture.detectChanges();
    const pills = Array.from(root.querySelectorAll<HTMLElement>(".comparison-card .period-pill"));
    pills.find((pill) => pill.textContent?.trim() === "1 Month")!.click();
    tick(600);
    fixture.detectChanges();
    expect(calls.at(-1)).toEqual(["site-pune", "site-mumbai", "1m"]);
  }));

  it("keeps the stores the user chose when the period changes", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    choose(fixture, root, "storeA", "site-mumbai");
    choose(fixture, root, "storeB", "site-bengaluru");
    Array.from(root.querySelectorAll<HTMLElement>(".comparison-card .period-pill"))[2]!.click();
    tick(600);
    expect(calls.at(-1)).toEqual(["site-mumbai", "site-bengaluru", "1m"]);
  }));

  it("shows why a comparison failed", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    port.getComparison = () => throwError(() => new Error("Store not found."));
    choose(fixture, root, "storeA", "site-pune");
    choose(fixture, root, "storeB", "site-mumbai");
    root.querySelector<HTMLElement>(".comparison-search")!.click();
    tick(600);
    fixture.detectChanges();
    expect(root.querySelector(".comparison-error")?.textContent).toContain("Store not found.");
  }));
});

describe("AnalyticsComponent with live API data", () => {
  // Shape returned by GET /analytics: sections without a data source yet are null.
  const LIVE: AnalyticsData = {
    totals: { consumptionKwh: 27.5, energySavedKwh: null, moneySavedInr: null, co2KgMitigated: null },
    months: ["Nov 2026"],
    monthly: { storeLabel: "All sites : 2", totalKw: 27.5, changeKwh: 27.5, values: [27.5] },
    today: { hours: ["00"], totalKw: 12.5, deltaKwh: 2.5, today: [12.5], yesterday: [10] },
    energySaved: null,
    co2: null,
    temperature: null,
    efficacyRatioPct: null,
    siteBreakdown: [{ name: "Sample Office", value: 24.5 }],
    assetHealth: {
      highEnergySites: [{ name: "Sample Office", value: "24.5 kWh" }],
      highUtilization: null,
      filterCleaned: null,
      filterStatus: null
    },
    roomVsOutside: null,
    kwhWeather: null,
    comparison: null,
    consumptionSummary: [{ location: "Sample Office", consumptionKwh: 24.5, efficiencyPct: null }],
    sustainability: null
  };

  function renderLive(data: AnalyticsData = LIVE) {
    const port = {
      getSites: () => of([]),
      getAnalytics: () => of(data)
    } as unknown as EnergyDataPort;
    TestBed.configureTestingModule({
      imports: [AnalyticsComponent],
      providers: [{ provide: ENERGY_DATA, useValue: port }]
    });
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(AnalyticsComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("shows real consumption and marks totals without a data source as not available", () => {
    const root = renderLive();
    const tiles = Array.from(root.querySelectorAll(".kpi-tile")).map((tile) => ({
      label: tile.querySelector(".kpi-label")?.textContent?.trim(),
      value: tile.querySelector(".kpi-value")?.textContent?.trim()
    }));
    expect(tiles).toEqual([
      { label: "Total Consumption", value: "27.50 kWh" },
      { label: "Energy Saved", value: "—" },
      { label: "Money Saved", value: "—" },
      { label: "CO2 Mitigated", value: "—" }
    ]);
  });

  it("draws the temperature card from the AC history and labels its axis in degrees", () => {
    const root = renderLive({ ...LIVE, temperature: { labels: ["20 Nov", "21 Nov"], set: [23, 23], room: [26, 24] } });
    const card = Array.from(root.querySelectorAll(".report-card")).find((item) => item.querySelector("h2")?.textContent?.includes("Average Set Temperature"));
    expect(card?.querySelector(".not-available")).toBeNull();
    expect(card?.querySelector(".axis-note")?.textContent).toContain("°C");
    expect(card?.querySelector(".axis-note")?.textContent).not.toContain("KWH");
  });

  it("says in each unavailable card what it waits for: an answer the client gave (not built yet) or the question still open", () => {
    const root = renderLive();
    const reason = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const cardReason = (title: string) =>
      Array.from(root.querySelectorAll(".report-card"))
        .find((card) => card.querySelector("h2")?.textContent?.includes(title))
        ?.querySelector(".not-available")?.textContent?.replace(/\s+/g, " ").trim();
    expect(cardReason("Energy Saved")).toContain("baseline and tariff of each site");
    expect(cardReason("Energy Saved")).toContain("not built yet");
    expect(cardReason("CO2 Mitigated")).toContain("emission factor");
    expect(cardReason("CO2 Mitigated")).toContain("not built yet");
    expect(cardReason("Energy Efficacy Ratio")).toContain("question C5");
    expect(cardReason("Room Temperature Versus Outside Temperature")).toContain("not in the proposal");
    expect(cardReason("KWH & weather outside")).toContain("not in the proposal");
    expect(cardReason("Sustainability Matrix")).toContain("not built yet");
    expect(cardReason("Sustainability Matrix")).not.toContain("open question");
    expect(reason(".rank-list-utilization .not-available")).toContain("No AC history in these dates");
    expect(reason(".rank-list-filters .not-available")).toContain("filter cleaning date");
    expect(reason(".filter-panel > .not-available")).toContain("filter cleaning date");
    expect(reason(".filter-panel > .not-available")).not.toContain("open question");
  });

  it("shows the High Utilization and Longest Filter Cleaned lists when the API sends them", () => {
    const root = renderLive({
      ...LIVE,
      assetHealth: {
        ...LIVE.assetHealth,
        highUtilization: [{ name: "AC 01 - Sample Office", value: "12.5 Hrs" }],
        filterCleaned: [{ name: "AC 02 - Sample Office", value: "220 days" }]
      }
    });
    expect(root.querySelector(".rank-list-utilization .rank-name")?.textContent?.trim()).toBe("AC 01 - Sample Office");
    expect(root.querySelector(".rank-list-utilization .rank-value")?.textContent?.trim()).toBe("12.5 Hrs");
    expect(root.querySelector(".rank-list-filters .rank-value")?.textContent?.trim()).toBe("220 days");
    expect(root.querySelector(".rank-list-utilization .not-available")).toBeNull();
    expect(root.querySelector(".rank-list-filters .not-available")).toBeNull();
  });

  it("keeps every section but explains the ones without a data source instead of showing sample numbers", () => {
    const root = renderLive();
    const unavailable = Array.from(root.querySelectorAll(".report-card"))
      .filter((card) => card.querySelector(".not-available") !== null)
      .map((card) => card.querySelector("h2")?.textContent?.trim());
    expect(unavailable).toEqual([
      "Energy Saved",
      "CO2 Mitigated",
      "Average Set Temperature & Room Temperature",
      "Energy Efficacy Ratio",
      "Asset Health Monitoring", // running hours and filter cleaning have no source; energy ranking does
      "Room Temperature Versus Outside Temperature",
      "KWH & weather outside",
      "Sustainability Matrix"
    ]);
    expect(root.querySelector(".rank-list-energy .rank-name")?.textContent?.trim()).toBe("Sample Office");
    expect(Array.from(root.querySelectorAll(".summary-table tbody tr:first-child td")).map((td) => td.textContent?.trim()))
      .toEqual(["1", "Sample Office", "24.5", "—"]);
  });

});
