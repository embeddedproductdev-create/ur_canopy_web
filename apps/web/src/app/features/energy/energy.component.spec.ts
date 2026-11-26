import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import { Observable, of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { SiteEnergy, SiteEnergyPeriod } from "../../core/models";
import { PageDetailService } from "../../shared/layout/page-detail.service";
import { BackNavigationService } from "../../shared/layout/back-navigation.service";
import { ApexViewComponent } from "../../shared/components/apex-view.component";
import { EnergyComponent } from "./energy.component";

const RESULT: SiteEnergy = {
  site: { id: "site-001", name: "Sample Office" },
  period: "1d",
  labels: ["00", "01"],
  kwh: [4, 6],
  totals: { todayKwh: 10, yesterdayKwh: 12, monthKwh: 300 },
  powerFactor: 0.92,
  frequencyHz: 50.01,
  voltages: [
    { meterId: "meter-a", label: "Main incomer", voltage: 231 },
    { meterId: "meter-b", label: "Chiller", voltage: null }
  ]
};

describe("EnergyComponent", () => {
  let calls: Array<{ siteId: string; period: SiteEnergyPeriod }>;
  let result: SiteEnergy | Error;

  function render() {
    calls = [];
    const port: Partial<EnergyDataPort> = {
      getSiteEnergy: (_scope, siteId, period): Observable<SiteEnergy> => {
        calls.push({ siteId, period });
        return result instanceof Error ? throwError(() => result) : of({ ...result, period });
      }
    };
    TestBed.configureTestingModule({
      imports: [EnergyComponent],
      providers: [
        provideRouter([]),
        { provide: ENERGY_DATA, useValue: port },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ siteId: "site-001" }) } } }
      ]
    });
    TestBed.overrideComponent(ApexViewComponent, { set: { template: "", imports: [] } });
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(EnergyComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim();

  beforeEach(() => {
    result = RESULT;
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("loads today's energy for the site in the address", () => {
    const { root } = render();
    expect(calls).toEqual([{ siteId: "site-001", period: "1d" }]);
    expect(text(root, ".energy-site")).toBe("Sample Office");
  });

  it("offers the eight periods, up to 3 Year, with 1 Day chosen, and reloads when another is chosen", () => {
    const { fixture, root } = render();
    const pills = Array.from(root.querySelectorAll<HTMLElement>(".period-pill"));
    expect(pills.map((pill) => pill.textContent?.trim())).toEqual(["1 Day", "1 week", "1 Month", "3 Months", "6 Months", "1 Year", "2 Year", "3 Year"]);
    expect(pills[0]?.getAttribute("aria-pressed")).toBe("true");
    pills[2]!.click();
    fixture.detectChanges();
    expect(calls.at(-1)).toEqual({ siteId: "site-001", period: "1m" });
    expect(root.querySelectorAll<HTMLElement>(".period-pill")[2]?.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows the power factor and the frequency", () => {
    const { root } = render();
    expect(text(root, ".power-factor-value")).toBe("0.92");
    expect(text(root, ".frequency-value")).toBe("50.01 Hz");
  });

  it("shows a dash when the site has no power factor or frequency yet", () => {
    result = { ...RESULT, powerFactor: null, frequencyHz: null };
    const { root } = render();
    expect(text(root, ".power-factor-value")).toBe("—");
    expect(text(root, ".frequency-value")).toBe("—");
  });

  it("shows one '1 Phase Voltage' tile per meter, with the meter's name, and a dash for a meter that has not reported", () => {
    const { root } = render();
    const tiles = Array.from(root.querySelectorAll(".voltage-tile")).map((tile) => [text(tile, ".voltage-label"), text(tile, ".voltage-meter"), text(tile, ".voltage-value")]);
    expect(tiles).toEqual([
      ["1 Phase Voltage", "Main incomer", "231"],
      ["1 Phase Voltage", "Chiller", "—"]
    ]);
    expect(text(root.querySelectorAll(".voltage-tile")[0]!, ".voltage-unit")).toBe("V");
  });

  it("colours the plug icons in a repeating orange, green, orange, blue order", () => {
    result = { ...RESULT, voltages: Array.from({ length: 5 }, (_, i) => ({ meterId: "m" + i, label: "M" + i, voltage: 230 })) };
    const { root } = render();
    const tints = Array.from(root.querySelectorAll(".voltage-plug")).map((icon) => /tint-\d/.exec(icon.className)?.[0]);
    expect(tints).toEqual(["tint-0", "tint-1", "tint-2", "tint-3", "tint-0"]);
  });

  it("says so when the site has no meters", () => {
    result = { ...RESULT, voltages: [] };
    const { root } = render();
    expect(root.querySelector(".voltage-empty")?.textContent).toContain("No meters");
  });

  it("puts the site's name in the page breadcrumb", () => {
    render();
    expect(TestBed.inject(PageDetailService).siteName()).toBe("Sample Office");
  });

  it("the back arrow returns to the page the user came from, falling back to the site page", () => {
    const { fixture, root } = render();
    const back = spyOn(TestBed.inject(BackNavigationService), "back");
    const link = root.querySelector<HTMLAnchorElement>("a.back-link")!;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBeTrue();
    expect(back).toHaveBeenCalledWith(["/location", "site-001"]);
  });

  it("links back to the site's Location page", () => {
    const { root } = render();
    expect(root.querySelector("a.back-link")?.getAttribute("href")).toBe("/location/site-001");
  });

  it("shows an error with a retry button when the site cannot be loaded", () => {
    result = new Error("Site not found.");
    const { fixture, root } = render();
    expect(root.querySelector("[role='alert']")?.textContent).toContain("could not be loaded");
    result = RESULT;
    root.querySelector<HTMLElement>(".error-state button")!.click();
    fixture.detectChanges();
    expect(text(root, ".energy-site")).toBe("Sample Office");
  });
});
