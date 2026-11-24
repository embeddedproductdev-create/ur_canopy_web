import { TestBed } from "@angular/core/testing";
import { of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { DashboardOverview, Site } from "../../core/models";
import { LocationComponent } from "./location.component";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const SITES: readonly Site[] = [
  { id: "site-001", tenantId: "t1", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" },
  { id: "site-002", tenantId: "t1", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" }
];

const OVERVIEW: DashboardOverview = {
  sites: 2,
  meters: 3,
  acs: { total: 0, on: 0, online: 0, offline: 0 },
  severe: 0,
  moderate: 0,
  low: 0,
  lastSeenAt: minutesAgo(5),
  locations: [
    {
      id: "site-001",
      name: "Sample Office",
      city: "Pune",
      state: "Maharashtra",
      meters: { total: 2, online: 1, offline: 1 },
      todayKwh: 14.5,
      openAlerts: 0,
      lastSeenAt: minutesAgo(5),
      acs: { total: 0, online: 0 }
    },
    {
      id: "site-002",
      name: "Sample Mall",
      city: "Mumbai",
      state: "Maharashtra",
      meters: { total: 1, online: 0, offline: 1 },
      todayKwh: 3,
      openAlerts: 1,
      lastSeenAt: null,
      acs: { total: 0, online: 0 }
    }
  ]
};

describe("LocationComponent", () => {
  function render(port: Partial<EnergyDataPort>) {
    TestBed.configureTestingModule({
      imports: [LocationComponent],
      providers: [{ provide: ENERGY_DATA, useValue: port }]
    });
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(LocationComponent);
    fixture.detectChanges();
    return fixture;
  }

  const working = {
    getDashboardOverview: () => of(OVERVIEW),
    getSites: () => of(SITES)
  };

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("lists each site with place, zone, meter health, today's kWh and last packet", () => {
    const root: HTMLElement = render(working).nativeElement;
    const text = (row: Element, selector: string) => row.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim();
    const rows = Array.from(root.querySelectorAll(".location-row")).map((row) => [
      text(row, ".cell-site"),
      text(row, ".cell-city"),
      text(row, ".cell-state"),
      text(row, ".cell-zone"),
      text(row, ".cell-meters"),
      text(row, ".cell-kwh"),
      text(row, ".cell-seen")
    ]);
    expect(rows).toEqual([
      ["Sample Office", "Pune", "Maharashtra", "West", "1/2 online", "14.5 kWh", "5 min ago"],
      ["Sample Mall", "Mumbai", "Maharashtra", "West", "0/1 online", "3 kWh", "No packets yet"]
    ]);
  });

  it("says so when the user has no sites", () => {
    const root: HTMLElement = render({
      getDashboardOverview: () => of({ ...OVERVIEW, sites: 0, meters: 0, locations: [] }),
      getSites: () => of([])
    }).nativeElement;
    expect(root.querySelectorAll(".location-row")).toHaveSize(0);
    expect(root.querySelector(".location-empty")?.textContent).toContain("No sites");
  });

  it("shows an error with a retry button when the data cannot be loaded", () => {
    const fixture = render({
      getDashboardOverview: () => throwError(() => new Error("offline")),
      getSites: () => of(SITES)
    });
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector("[role='alert']")?.textContent).toContain("could not be loaded");
    expect(root.querySelector("button")?.textContent).toContain("Try again");
  });

  it("shows a Google map of the first site and moves it when another row is clicked", () => {
    const fixture = render({ getDashboardOverview: () => of(OVERVIEW), getSites: () => of(SITES) });
    const root: HTMLElement = fixture.nativeElement;
    const frameSrc = () => decodeURIComponent(root.querySelector(".location-map iframe")?.getAttribute("src") ?? "");
    expect(frameSrc()).toContain("Sample Office, Pune, Maharashtra");
    root.querySelectorAll<HTMLElement>(".location-row")[1]?.click();
    fixture.detectChanges();
    expect(frameSrc()).toContain("Sample Mall, Mumbai, Maharashtra");
    expect(root.querySelector(".location-row.selected .cell-site")?.textContent).toContain("Sample Mall");
  });
});
