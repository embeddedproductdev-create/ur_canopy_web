import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { DashboardOverview } from "../../core/models";
import { DashboardComponent } from "./dashboard.component";

const OVERVIEW: DashboardOverview = {
  sites: 2,
  acs: 14,
  severe: 2,
  moderate: 1,
  low: 3,
  locations: [
    { id: "site-chennai", name: "Chennai", team: "Team Tweaks", totalAcs: 2 },
    { id: "site-bangalore", name: "Bangalore", team: "Team Tweaks", totalAcs: 2 },
    { id: "site-delhi", name: "Delhi", team: "Team Tweaks", totalAcs: 2 }
  ]
};

describe("DashboardComponent", () => {
  function render(overview: DashboardOverview = OVERVIEW) {
    const port = { getDashboardOverview: () => of(overview) } as unknown as EnergyDataPort;
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [{ provide: ENERGY_DATA, useValue: port }]
    });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("shows the sites, AC and severity counts as two-digit tiles", () => {
    const root: HTMLElement = render().nativeElement;
    const tiles = Array.from(root.querySelectorAll(".stat-tile")).map((tile) => ({
      label: tile.querySelector(".stat-label")?.textContent?.trim(),
      value: tile.querySelector(".stat-value")?.textContent?.trim()
    }));
    expect(tiles).toEqual([
      { label: "Sites", value: "02" },
      { label: "AC's", value: "14" },
      { label: "Severe", value: "02" },
      { label: "Moderate", value: "01" },
      { label: "Low", value: "03" }
    ]);
  });

  it("lists each location with its total AC count", () => {
    const root: HTMLElement = render().nativeElement;
    const cards = Array.from(root.querySelectorAll(".location-card")).map((card) => ({
      name: card.querySelector(".location-name")?.textContent?.trim(),
      acs: card.querySelector(".location-acs")?.textContent?.trim()
    }));
    expect(cards).toEqual([
      { name: "Chennai", acs: "02" },
      { name: "Bangalore", acs: "02" },
      { name: "Delhi", acs: "02" }
    ]);
  });

  it("filters the location list as the user types in the search box", () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const input = root.querySelector<HTMLInputElement>("input[type='search']")!;
    input.value = "ban";
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    const names = Array.from(root.querySelectorAll(".location-name")).map((name) => name.textContent?.trim());
    expect(names).toEqual(["Bangalore"]);
  });

  it("tells the user when no location matches the search", () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const input = root.querySelector<HTMLInputElement>("input[type='search']")!;
    input.value = "zzz";
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    expect(root.querySelector(".location-empty")?.textContent).toContain("No locations match");
  });

  it("shows a static map placeholder instead of a live map", () => {
    const root: HTMLElement = render().nativeElement;
    const map = root.querySelector<HTMLImageElement>(".map-card img");
    expect(map?.getAttribute("alt")).toBe("Map of India (static placeholder)");
  });
});
