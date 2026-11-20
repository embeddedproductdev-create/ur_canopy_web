import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { MockEnergyDataService } from "../../core/data/mock-energy-data.service";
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

  it("reloads the report with the chosen filters on Submit", fakeAsync(() => {
    const fixture = render();
    spyOn(port, "getAnalytics").and.callThrough();
    const root: HTMLElement = fixture.nativeElement;
    for (const [name, value] of [["state", "Karnataka"], ["city", "Pune"]] as const) {
      const select = root.querySelector<HTMLSelectElement>(`select[name='${name}']`)!;
      select.value = value;
      select.dispatchEvent(new Event("change"));
    }
    root.querySelector<HTMLButtonElement>("button.submit-button")!.click();
    tick(600);
    fixture.detectChanges();
    expect(port.getAnalytics).toHaveBeenCalledWith(
      jasmine.objectContaining({ tenantId: "platform" }),
      jasmine.objectContaining({ state: "Karnataka", city: "Pune" })
    );
    expect(root.querySelector(".report-empty")?.textContent).toContain("No data for these filters");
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
});
