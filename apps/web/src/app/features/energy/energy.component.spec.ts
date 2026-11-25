import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import { Observable, of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { SiteEnergy, TrendPeriod } from "../../core/models";
import { ApexViewComponent } from "../../shared/components/apex-view.component";
import { EnergyComponent } from "./energy.component";

const RESULT: SiteEnergy = {
  site: { id: "site-001", name: "Sample Office" },
  period: "1d",
  labels: ["00", "01"],
  kwh: [4, 6],
  powerFactor: 0.92,
  frequencyHz: 50.01,
  voltages: [
    { meterId: "meter-a", label: "Main incomer", voltage: 231 },
    { meterId: "meter-b", label: "Chiller", voltage: null }
  ]
};

describe("EnergyComponent", () => {
  let calls: Array<{ siteId: string; period: TrendPeriod }>;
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

  it("offers the six periods with 1 Day chosen, and reloads when another is chosen", () => {
    const { fixture, root } = render();
    const pills = Array.from(root.querySelectorAll<HTMLElement>(".period-pill"));
    expect(pills.map((pill) => pill.textContent?.trim())).toEqual(["1 Day", "1 week", "1 Month", "3 Months", "6 Months", "1 Year"]);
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

  it("shows one voltage tile per meter, with a dash for a meter that has not reported", () => {
    const { root } = render();
    const tiles = Array.from(root.querySelectorAll(".voltage-tile")).map((tile) => [text(tile, ".voltage-label"), text(tile, ".voltage-value")]);
    expect(tiles).toEqual([
      ["Main incomer", "231 V"],
      ["Chiller", "—"]
    ]);
  });

  it("says so when the site has no meters", () => {
    result = { ...RESULT, voltages: [] };
    const { root } = render();
    expect(root.querySelector(".voltage-empty")?.textContent).toContain("No meters");
  });

  it("links back to Location", () => {
    const { root } = render();
    expect(root.querySelector("a.back-link")?.getAttribute("href")).toBe("/location");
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
