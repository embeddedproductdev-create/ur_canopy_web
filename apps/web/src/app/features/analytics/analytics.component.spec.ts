import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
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
    return fixture;
  }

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

  it("asks for two stores before comparing, with Search switched off", fakeAsync(() => {
    const root: HTMLElement = render().nativeElement;
    expect(root.querySelector(".comparison-hint")?.textContent).toContain("Choose two stores");
    expect(root.querySelector<HTMLButtonElement>(".comparison-search")?.disabled).toBeTrue();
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

  it("only changes the period, without querying, while no stores are chosen", fakeAsync(() => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    Array.from(root.querySelectorAll<HTMLElement>(".comparison-card .period-pill"))[2]!.click();
    tick(600);
    expect(calls).toEqual([]);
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
      { label: "Energy Saved", value: "Not available" },
      { label: "Money Saved", value: "Not available" },
      { label: "CO2 Mitigated", value: "Not available" }
    ]);
  });

  it("draws the temperature card from the AC history and labels its axis in degrees", () => {
    const root = renderLive({ ...LIVE, temperature: { labels: ["20 Nov", "21 Nov"], set: [23, 23], room: [26, 24] } });
    const card = Array.from(root.querySelectorAll(".report-card")).find((item) => item.querySelector("h2")?.textContent?.includes("Average Set Temperature"));
    expect(card?.querySelector(".not-available")).toBeNull();
    expect(card?.querySelector(".axis-note")?.textContent).toContain("°C");
    expect(card?.querySelector(".axis-note")?.textContent).not.toContain("KWH");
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
