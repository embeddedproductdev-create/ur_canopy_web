import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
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
      providers: [{ provide: ENERGY_DATA, useValue: port }, provideRouter([])]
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
    expect(root.querySelector(".error-state button")?.textContent).toContain("Try again");
  });

  it("searches the map by the site's street address when it has one", () => {
    const withAddress = {
      ...OVERVIEW,
      locations: OVERVIEW.locations.map((location, index) => (index === 0 ? { ...location, address: "Hinjewadi Phase 1, Pune" } : location))
    };
    const fixture = render({ getDashboardOverview: () => of(withAddress), getSites: () => of(SITES) });
    const src = decodeURIComponent(fixture.nativeElement.querySelector(".location-map iframe")?.getAttribute("src") ?? "");
    expect(src).toContain("q=Hinjewadi Phase 1, Pune&");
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

describe("LocationComponent site management", () => {
  let overviewLoads = 0;
  let saved: Array<{ name: string; id: string | undefined }> = [];
  let removed: string[] = [];
  let removeError: Error | null = null;

  function render(role: "company_admin" | "site_manager" = "company_admin", sites: readonly Site[] = SITES) {
    overviewLoads = 0;
    saved = [];
    removed = [];
    const port: Partial<EnergyDataPort> = {
      getDashboardOverview: () => {
        overviewLoads += 1;
        return of(sites.length === 0 ? { ...OVERVIEW, locations: [] } : OVERVIEW);
      },
      getSites: () => of(sites),
      saveSite: (_scope, input, siteId) => {
        saved.push({ name: input.name, id: siteId });
        return of({ ...SITES[0]!, ...input, id: siteId ?? "site-new" });
      },
      removeSite: (_scope, siteId) => {
        removed.push(siteId);
        return removeError ? throwError(() => removeError) : of(undefined);
      }
    };
    TestBed.configureTestingModule({
      imports: [LocationComponent],
      providers: [{ provide: ENERGY_DATA, useValue: port }, provideRouter([])]
    });
    TestBed.inject(AuthService).loginAs(role);
    const fixture = TestBed.createComponent(LocationComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  function type(root: HTMLElement, control: string, value: string) {
    const element = root.querySelector<HTMLInputElement>(`[formControlName="${control}"]`)!;
    element.value = value;
    element.dispatchEvent(new Event("input"));
  }

  beforeEach(() => {
    removeError = null;
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("links every site to its energy page, for managers as well", () => {
    const admin = render().root;
    expect(Array.from(admin.querySelectorAll<HTMLAnchorElement>("a.site-energy")).map((link) => link.getAttribute("href"))).toEqual([
      "/location/site-001/energy",
      "/location/site-002/energy"
    ]);
    TestBed.resetTestingModule();
    expect(render("site_manager").root.querySelectorAll("a.site-energy")).toHaveSize(2);
  });

  it("offers Add site and Edit/Delete on every row to administrators only", () => {
    const admin = render().root;
    expect(admin.querySelector(".add-site")).not.toBeNull();
    expect(admin.querySelectorAll(".site-edit")).toHaveSize(2);
    expect(admin.querySelectorAll(".site-remove")).toHaveSize(2);
    TestBed.resetTestingModule();
    const manager = render("site_manager").root;
    expect(manager.querySelector(".add-site")).toBeNull();
    expect(manager.querySelector(".site-edit")).toBeNull();
    expect(manager.querySelector(".site-remove")).toBeNull();
  });

  it("still offers Add site when there are no sites yet", () => {
    const { root } = render("company_admin", []);
    expect(root.querySelector(".add-site")).not.toBeNull();
  });

  it("adds a site from a popup, then reloads the list and confirms", () => {
    const { fixture, root } = render();
    root.querySelector<HTMLElement>(".add-site")!.click();
    fixture.detectChanges();
    expect(root.querySelector("[role='dialog'] h2")?.textContent).toContain("Add site");
    type(root, "name", "Goa Depot");
    type(root, "state", "Goa");
    type(root, "city", "Panaji");
    type(root, "zone", "West");
    type(root, "address", "MG Road, Panaji, Goa");
    fixture.detectChanges();
    root.querySelector<HTMLElement>("button[type='submit']")!.click();
    fixture.detectChanges();
    expect(saved).toEqual([{ name: "Goa Depot", id: undefined }]);
    expect(root.querySelector("[role='dialog']")).toBeNull();
    expect(overviewLoads).toBe(2);
    expect(root.querySelector(".location-message.success")?.textContent).toContain("Goa Depot");
  });

  it("edits a site from its row without moving the map selection", () => {
    const { fixture, root } = render();
    root.querySelectorAll<HTMLElement>(".site-edit")[1]!.click();
    fixture.detectChanges();
    expect(root.querySelector("[role='dialog'] h2")?.textContent).toContain("Edit site");
    expect(root.querySelector<HTMLInputElement>("[formControlName='name']")?.value).toBe("Sample Mall");
    type(root, "address", "Phoenix Marketcity, Kurla West, Mumbai");
    fixture.detectChanges();
    expect(root.querySelector(".location-row.selected .cell-site")?.textContent).toContain("Sample Office");
    root.querySelector<HTMLElement>("button[type='submit']")!.click();
    fixture.detectChanges();
    expect(saved).toEqual([{ name: "Sample Mall", id: "site-002" }]);
    expect(root.querySelector(".location-message.success")?.textContent).toContain("Sample Mall updated");
  });

  it("asks in a popup before deleting, and deletes nothing when cancelled", () => {
    const { fixture, root } = render();
    root.querySelector<HTMLElement>(".site-remove")!.click();
    fixture.detectChanges();
    expect(root.querySelector("[role='alertdialog']")?.textContent).toContain("Remove Sample Office?");
    root.querySelector<HTMLElement>(".confirm-no")!.click();
    fixture.detectChanges();
    expect(removed).toEqual([]);
    expect(root.querySelector("[role='alertdialog']")).toBeNull();
  });

  it("deletes after confirmation, reloads the list and says so", () => {
    const { fixture, root } = render();
    root.querySelector<HTMLElement>(".site-remove")!.click();
    fixture.detectChanges();
    root.querySelector<HTMLElement>(".confirm-yes")!.click();
    fixture.detectChanges();
    expect(removed).toEqual(["site-001"]);
    expect(overviewLoads).toBe(2);
    expect(root.querySelector(".location-message.success")?.textContent).toContain("Sample Office removed");
  });

  it("shows the API's reason when the site is still in use", () => {
    removeError = new Error("This site still has 1 AC unit(s). Remove them first.");
    const { fixture, root } = render();
    root.querySelector<HTMLElement>(".site-remove")!.click();
    fixture.detectChanges();
    root.querySelector<HTMLElement>(".confirm-yes")!.click();
    fixture.detectChanges();
    expect(root.querySelector(".location-message.error")?.textContent).toContain("still has 1 AC unit");
    expect(root.querySelector("[role='alertdialog']")).toBeNull();
    expect(overviewLoads).toBe(1);
  });
});
