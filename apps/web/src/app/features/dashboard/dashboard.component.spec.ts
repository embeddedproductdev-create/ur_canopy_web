import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { of } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { DashboardOverview } from "../../core/models";
import { DashboardComponent } from "./dashboard.component";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const location = (
  id: string,
  name: string,
  city: string,
  state: string,
  online: number,
  total: number,
  todayKwh: number,
  openAlerts: number,
  lastSeenAt: string | null = null,
  acs = { total: 0, online: 0 }
) => ({ id, name, city, state, meters: { total, online, offline: total - online }, todayKwh, openAlerts, lastSeenAt, acs });

const OVERVIEW: DashboardOverview = {
  sites: 3,
  meters: 14,
  acs: { total: 5, on: 3, online: 4, offline: 1 },
  severe: 2,
  moderate: 1,
  low: 3,
  lastSeenAt: minutesAgo(0.2),
  locations: [
    location("site-pune", "Sample Office", "Pune", "Maharashtra", 1, 2, 14.5, 2, minutesAgo(5), { total: 2, online: 1 }),
    location("site-mumbai", "Sample Mall", "Mumbai", "Maharashtra", 0, 1, 3, 0, null, { total: 0, online: 0 }),
    location("site-bengaluru", "Sample Factory", "Bengaluru", "Karnataka", 11, 11, 1234.25, 1, minutesAgo(0.2), { total: 3, online: 3 })
  ]
};

describe("DashboardComponent", () => {
  function render(overview: DashboardOverview = OVERVIEW) {
    const port = { getDashboardOverview: () => of(overview) } as unknown as EnergyDataPort;
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [{ provide: ENERGY_DATA, useValue: port }, provideRouter([])]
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

  it("shows the sites, AC units and severity counts as two-digit tiles", () => {
    const root: HTMLElement = render().nativeElement;
    const tiles = Array.from(root.querySelectorAll(".stat-tile")).map((tile) => ({
      label: tile.querySelector(".stat-label")?.textContent?.trim(),
      value: tile.querySelector(".stat-value")?.textContent?.trim()
    }));
    expect(tiles).toEqual([
      { label: "Sites", value: "03" },
      { label: "AC's", value: "05" },
      { label: "Severe", value: "02" },
      { label: "Moderate", value: "01" },
      { label: "Low", value: "03" }
    ]);
    expect(root.querySelector(".stat-row")?.textContent).not.toContain("Meters");
  });

  it("shows how many of the AC units are on and online under the AC tile", () => {
    const root: HTMLElement = render().nativeElement;
    const acTile = Array.from(root.querySelectorAll(".stat-tile")).find((tile) => tile.textContent?.includes("AC's"));
    expect(acTile?.querySelector(".stat-detail")?.textContent?.replace(/\s+/g, " ").trim()).toBe("3 on · 4 online");
  });

  it("shows the AC units online at each location, or that it has none", () => {
    const root: HTMLElement = render().nativeElement;
    const acs = Array.from(root.querySelectorAll(".location-acs")).map((item) => item.textContent?.replace(/\s+/g, " ").trim());
    expect(acs).toEqual(["1/2 AC online", "No AC units", "3/3 AC online"]);
  });

  it("shows only site, city/state, meters online, today's kWh and open alerts on each location card", () => {
    const root: HTMLElement = render().nativeElement;
    const read = (card: Element, selector: string) => card.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim();
    const cards = Array.from(root.querySelectorAll(".location-card")).map((card) => ({
      name: read(card, ".location-name"),
      place: read(card, ".location-place"),
      meters: read(card, ".location-meters"),
      kwh: read(card, ".location-kwh"),
      alerts: read(card, ".location-alerts")
    }));
    expect(cards).toEqual([
      { name: "Sample Office", place: "Pune, Maharashtra", meters: "1/2 online", kwh: "14.5 kWh today", alerts: "2 open alerts" },
      { name: "Sample Mall", place: "Mumbai, Maharashtra", meters: "0/1 online", kwh: "3 kWh today", alerts: "0 open alerts" },
      { name: "Sample Factory", place: "Bengaluru, Karnataka", meters: "11/11 online", kwh: "1,234.25 kWh today", alerts: "1 open alert" }
    ]);
    expect(root.textContent).not.toContain("Total ACs");
  });

  it("links each location card to that site's Location page without moving the map", () => {
    const root: HTMLElement = render().nativeElement;
    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>(".location-card a.location-open"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/location/site-pune", "/location/site-mumbai", "/location/site-bengaluru"]);
  });

  it("shows when each location was last heard from, or that it has never reported", () => {
    const root: HTMLElement = render().nativeElement;
    const seen = Array.from(root.querySelectorAll(".location-seen")).map((item) =>
      item.textContent?.replace(/\s+/g, " ").trim()
    );
    expect(seen).toEqual(["Last packet 5 min ago", "No packets yet", "Last packet just now"]);
  });

  it("does not show the no-data notice while packets are arriving", () => {
    const root: HTMLElement = render().nativeElement;
    expect(root.querySelector(".stale-note")).toBeNull();
  });

  it("explains an empty dashboard when no packet has ever arrived", () => {
    const root: HTMLElement = render({ ...OVERVIEW, lastSeenAt: null }).nativeElement;
    const note = root.querySelector(".stale-note");
    expect(note?.getAttribute("role")).toBe("status");
    expect(note?.textContent).toContain("No packets have been received yet");
  });

  it("warns when the newest packet is more than ten minutes old", () => {
    const root: HTMLElement = render({ ...OVERVIEW, lastSeenAt: minutesAgo(125) }).nativeElement;
    const note = root.querySelector(".stale-note")?.textContent ?? "";
    expect(note).toContain("2 h ago");
    expect(note).toContain("Node-RED");
    expect(note).not.toMatch(/simulator/i);
  });

  it("filters the location list by site name, city or state as the user types", () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const input = root.querySelector<HTMLInputElement>("input[type='search']")!;
    const namesFor = (term: string) => {
      input.value = term;
      input.dispatchEvent(new Event("input"));
      fixture.detectChanges();
      return Array.from(root.querySelectorAll(".location-name")).map((name) => name.textContent?.trim());
    };
    expect(namesFor("ben")).toEqual(["Sample Factory"]);
    expect(namesFor("mall")).toEqual(["Sample Mall"]);
    expect(namesFor("maharashtra")).toEqual(["Sample Office", "Sample Mall"]);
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

  it("shows a Google map of the first location by default", () => {
    const root: HTMLElement = render().nativeElement;
    const src = root.querySelector(".map-card iframe")?.getAttribute("src") ?? "";
    expect(src).toContain("https://www.google.com/maps?q=");
    expect(decodeURIComponent(src)).toContain("Sample Office, Pune, Maharashtra");
    expect(root.querySelector(".location-card.selected .location-name")?.textContent).toContain("Sample Office");
  });

  it("moves the map to a location when its card is clicked", () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    root.querySelectorAll<HTMLElement>(".location-card")[2]?.click();
    fixture.detectChanges();
    const src = decodeURIComponent(root.querySelector(".map-card iframe")?.getAttribute("src") ?? "");
    expect(src).toContain("Sample Factory, Bengaluru, Karnataka");
    expect(root.querySelector(".location-card.selected .location-name")?.textContent).toContain("Sample Factory");
  });

  it("searches the map by the site's street address when it has one", () => {
    const withAddress = {
      ...OVERVIEW,
      locations: OVERVIEW.locations.map((location, index) => (index === 0 ? { ...location, address: "Hinjewadi Phase 1, Pune" } : location))
    };
    const root: HTMLElement = render(withAddress).nativeElement;
    const src = decodeURIComponent(root.querySelector(".map-card iframe")?.getAttribute("src") ?? "");
    expect(src).toContain("q=Hinjewadi Phase 1, Pune&");
  });

  it("shows no map when there are no locations", () => {
    const root: HTMLElement = render({ ...OVERVIEW, locations: [] }).nativeElement;
    expect(root.querySelector(".map-card iframe")).toBeNull();
  });
});
