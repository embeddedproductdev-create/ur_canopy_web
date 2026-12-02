import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import { Observable, of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { AcUnit, EnergyAlert, Site, SiteEnergy, UserRole } from "../../core/models";
import { BackNavigationService } from "../../shared/layout/back-navigation.service";
import { PageDetailService } from "../../shared/layout/page-detail.service";
import { LocationSiteComponent } from "./location-site.component";

const SITE: Site = { id: "site-1", tenantId: "t", name: "Poonam", city: "Pune", state: "Maharashtra", zone: "West" };

function unit(id: string, name: string, overrides: Partial<AcUnit> = {}): AcUnit {
  return {
    id,
    name,
    siteId: "site-1",
    siteName: "Poonam",
    gatewaySerial: "G",
    nodeSerial: "N",
    slaveAddress: 1,
    location: { label: "", lat: null, lng: null },
    online: true,
    lastSeenAt: "2026-11-26T10:00:00.000Z",
    state: { power: "ON", mode: "Cool", setTemperature: 24, roomTemperature: 25, fanSpeed: "2", ambientTemperature: 25 },
    ...overrides
  };
}

const UNITS: readonly AcUnit[] = [
  unit("ac-1", "2F-Mens Trail Room", { details: { make: null, type: "Split", tonnage: null, deviceType: null, hazardMinTemp: null, hazardMaxTemp: null, tempLock: false, filterCleaningDate: null, filterCleaningIntervalDays: null } }),
  unit("ac-2", "3F-Womens Trail Room", { state: { power: "ON", mode: "Dry", setTemperature: 26, roomTemperature: 27, fanSpeed: "1", ambientTemperature: 27 } }),
  unit("ac-3", "2F-Womens Trail Room", { state: { power: "OFF", mode: "Cool", setTemperature: 22, roomTemperature: 23, fanSpeed: "1", ambientTemperature: 23 } }),
  unit("ac-4", "Offline Room", { online: false }),
  unit("ac-x", "Other site AC", { siteId: "site-2" })
];

const ENERGY: SiteEnergy = {
  site: { id: "site-1", name: "Poonam" },
  period: "1d",
  labels: [],
  kwh: [],
  totals: { todayKwh: 1200, yesterdayKwh: 1500, monthKwh: 59500 },
  powerFactor: null,
  frequencyHz: null,
  voltages: []
};

function alert(id: string, siteId: string, status: EnergyAlert["status"]): EnergyAlert {
  return { id, tenantId: "t", siteId, siteName: "x", deviceName: "d", deviceType: "AC", category: "c", message: "m", severity: "warning", status, createdAt: "2026-11-26T10:00:00.000Z" };
}

describe("LocationSiteComponent", () => {
  let failing = false;
  let unitLoads = 0;

  function render(role: UserRole = "company_admin", units: readonly AcUnit[] = UNITS) {
    const port: Partial<EnergyDataPort> = {
      getSites: (): Observable<readonly Site[]> => (failing ? throwError(() => new Error("down")) : of([SITE])),
      getAcUnits: () => {
        unitLoads += 1;
        return of(units);
      },
      getSiteEnergy: () => of(ENERGY),
      getAlerts: () => of([alert("a1", "site-1", "open"), alert("a2", "site-1", "open"), alert("a3", "site-2", "open"), alert("a4", "site-1", "resolved")])
    };
    TestBed.configureTestingModule({
      imports: [LocationSiteComponent],
      providers: [
        provideRouter([]),
        { provide: ENERGY_DATA, useValue: port },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ siteId: "site-1" }) } } }
      ]
    });
    TestBed.inject(AuthService).loginAs(role);
    const fixture = TestBed.createComponent(LocationSiteComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim();

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
    failing = false;
    unitLoads = 0;
  });

  it("names the site and counts ACs on, off and in total (only this site's)", () => {
    const { root } = render();
    expect(text(root, ".site-name")).toBe("Poonam");
    expect(text(root, ".site-city")).toBe("Pune");
    expect(text(root, ".count-on .count-value")).toBe("02");
    expect(text(root, ".count-off .count-value")).toBe("02");
    expect(text(root, ".count-total .count-value")).toBe("04");
  });

  it("shows today's, yesterday's and this month's energy, and links to the Energy Consumption page", () => {
    const { root } = render();
    expect(Array.from(root.querySelectorAll(".energy-tile strong")).map((node) => node.textContent?.trim())).toEqual(["1,200", "1,500", "59,500"]);
    expect(root.querySelector("a.energy-card")?.getAttribute("href")).toBe("/location/site-1/energy");
  });

  it("the back arrow returns to the page the user came from, falling back to the Location list", () => {
    const { fixture, root } = render();
    const back = spyOn(TestBed.inject(BackNavigationService), "back");
    const link = root.querySelector<HTMLAnchorElement>("a.back-link")!;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBeTrue();
    expect(back).toHaveBeenCalledWith(["/location"]);
  });

  it("offers Add AC to administrators, in the Deals Details toolbar, and to nobody else", () => {
    const { root } = render();
    expect(root.querySelector(".toolbar-left a.toolbar-add-ac")?.getAttribute("href")).toBe("/settings/ac/new");
    expect(root.querySelector(".toolbar-left a.toolbar-add-ac")?.textContent?.trim()).toBe("Add New AC");
    TestBed.resetTestingModule();
    expect(render("site_manager").root.querySelector(".toolbar-add-ac")).toBeNull();
  });

  it("says weather is not available", () => {
    const { root } = render();
    expect(text(root, ".weather-card")).toContain("Not available");
  });

  it("averages the room and set temperature of the ACs that are on", () => {
    const { root } = render();
    expect(text(root, ".avg-room .avg-value")).toBe("26");
    expect(text(root, ".avg-set .avg-value")).toBe("25");
  });

  it("shows dashes for the averages when no AC is on", () => {
    const { root } = render("company_admin", [unit("ac-3", "Off", { online: false })]);
    expect(text(root, ".avg-room .avg-value")).toBe("—");
  });

  it("links the quick tiles that are in scope and disables the others with the reason", () => {
    const { root } = render();
    expect(root.querySelector("a.tile-analytics")?.getAttribute("href")).toBe("/analytics");
    expect(root.querySelector("a.tile-alerts")?.getAttribute("href")).toBe("/alerts");
    expect(text(root, ".tile-alerts .tile-badge")).toBe("02");
    expect(root.querySelector("a.tile-settings")?.getAttribute("href")).toBe("/settings/ac");
    for (const name of ["tile-schedule", "tile-maintenance"]) {
      const tile = root.querySelector<HTMLElement>(`.${name}`);
      expect(tile?.getAttribute("aria-disabled")).toBe("true");
      expect(tile?.getAttribute("title")).toBe("Not in the agreed scope");
      expect(tile?.tagName).not.toBe("A");
    }
  });

  it("does not offer AC Settings to a site manager", () => {
    const { root } = render("site_manager");
    expect(root.querySelector("a.tile-settings")).toBeNull();
    expect(root.querySelector(".tile-settings")?.getAttribute("aria-disabled")).toBe("true");
  });

  it("has a Deals Details section with All ACs chosen and the control buttons disabled", () => {
    const { root } = render();
    expect(text(root, ".details-title")).toBe("Deals Details");
    expect(root.querySelector(".toolbar-all")?.getAttribute("aria-pressed")).toBe("true");
    for (const name of [".toolbar-groups", ".toolbar-select-on", ".toolbar-select-all"]) {
      const button = root.querySelector<HTMLButtonElement>(name);
      expect(button?.disabled).withContext(name).toBeTrue();
      expect(button?.title).toBe("Not in the agreed scope");
    }
  });

  function choose(root: HTMLElement, name: string, value: string) {
    const select = root.querySelector<HTMLSelectElement>(`.filter-${name}`)!;
    select.value = value;
    select.dispatchEvent(new Event("change"));
  }
  const names = (root: HTMLElement) => Array.from(root.querySelectorAll(".ac-card .ac-name")).map((node) => node.textContent?.trim());

  it("filters the cards by mode, power, fan speed, set temperature and AC type, and All ACs clears the filters", () => {
    const { fixture, root } = render();
    expect(root.querySelector(".toolbar-all")?.getAttribute("aria-pressed")).toBe("true");
    choose(root, "mode", "dry");
    fixture.detectChanges();
    expect(names(root)).toEqual(["3F-Womens Trail Room"]);
    expect(root.querySelector(".toolbar-all")?.getAttribute("aria-pressed")).toBe("false");
    root.querySelector<HTMLElement>(".toolbar-all")!.click();
    fixture.detectChanges();
    expect(names(root)).toHaveSize(4);
    expect(root.querySelector<HTMLSelectElement>(".filter-mode")?.value).toBe("");
    choose(root, "power", "OFF");
    fixture.detectChanges();
    expect(names(root)).toEqual(["2F-Womens Trail Room", "Offline Room"]);
    choose(root, "power", "");
    choose(root, "fan", "1");
    fixture.detectChanges();
    expect(names(root)).toEqual(["3F-Womens Trail Room", "2F-Womens Trail Room"]);
    choose(root, "fan", "");
    choose(root, "temperature", "26");
    fixture.detectChanges();
    expect(names(root)).toEqual(["3F-Womens Trail Room"]);
    choose(root, "temperature", "");
    choose(root, "type", "Split");
    fixture.detectChanges();
    expect(names(root)).toEqual(["2F-Mens Trail Room"]);
  });

  it("offers only the values the site's ACs have, and says when no card matches", () => {
    const { fixture, root } = render();
    expect(Array.from(root.querySelectorAll<HTMLOptionElement>(".filter-mode option")).map((option) => option.value)).toEqual(["", "cool", "dry"]);
    choose(root, "mode", "dry");
    choose(root, "power", "OFF");
    fixture.detectChanges();
    expect(root.querySelector(".ac-empty")?.textContent).toContain("No AC matches");
  });

  it("refreshes the AC state every 30 seconds without a loading flash", fakeAsync(() => {
    const { fixture, root } = render();
    expect(unitLoads).toBe(1);
    tick(30_000);
    fixture.detectChanges();
    expect(unitLoads).toBe(2);
    expect(root.querySelector(".page-state")).toBeNull();
    fixture.destroy();
    tick(60_000);
    expect(unitLoads).toBe(2);
  }));

  it("puts the site's name in the page breadcrumb, and takes it out when the page closes", () => {
    const { fixture } = render();
    const detail = TestBed.inject(PageDetailService);
    expect(detail.siteName()).toBe("Poonam");
    fixture.destroy();
    expect(detail.siteName()).toBeNull();
  });

  it("draws one read-only card per AC of the site, coloured by mode, grey and 'Ready' when off or offline", () => {
    const { root } = render();
    const cards = Array.from(root.querySelectorAll<HTMLElement>(".ac-card"));
    expect(cards.map((card) => text(card, ".ac-name"))).toEqual(["2F-Mens Trail Room", "3F-Womens Trail Room", "2F-Womens Trail Room", "Offline Room"]);
    expect(cards[0]?.classList).toContain("mode-cool");
    expect(cards[1]?.classList).toContain("mode-dry");
    expect(cards[2]?.classList).toContain("ac-ready");
    expect(text(cards[2]!, ".ready-text")).toBe("Ready");
    expect(cards[3]?.classList).toContain("ac-ready");
    expect(text(cards[0]!, ".set-temp")).toBe("24");
    expect(text(cards[0]!, ".room-temp")).toBe("25");
    expect(root.querySelector(".ac-card input, .ac-card button, .ac-card select")).toBeNull();
  });

  it("opens an AC's Report Page from its card", () => {
    const { root } = render();
    expect(root.querySelector(".ac-card a.ac-link")?.getAttribute("href")).toBe("/location/site-1/report/ac-1");
  });

  it("says so when the site has no AC units", () => {
    const { root } = render("company_admin", []);
    expect(root.querySelector(".ac-empty")?.textContent).toContain("No AC units");
  });

  it("shows an error with retry when the site cannot be loaded", () => {
    failing = true;
    const { fixture, root } = render();
    expect(root.querySelector("[role='alert']")?.textContent).toContain("could not be loaded");
    failing = false;
    root.querySelector<HTMLElement>(".error-state button")!.click();
    fixture.detectChanges();
    expect(text(root, ".site-name")).toBe("Poonam");
  });
});
