import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { DashboardOverview, SystemHealth } from "../../core/models";
import { TestingComponent } from "./testing.component";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const HEALTHY: SystemHealth = { status: "ok", mongo: "up", mqtt: "connected", time: "2026-11-21T10:00:00.000Z" };

const overview = (lastSeenAt: string | null): DashboardOverview => ({
  sites: 2,
  meters: 3,
  acs: { total: 0, on: 0, online: 0, offline: 0 },
  severe: 0,
  moderate: 0,
  low: 0,
  lastSeenAt,
  locations: [
    { id: "a", name: "A", city: "", state: "", meters: { total: 2, online: 1, offline: 1 }, todayKwh: 0, openAlerts: 0, lastSeenAt, acs: { total: 0, online: 0 } },
    { id: "b", name: "B", city: "", state: "", meters: { total: 1, online: 1, offline: 0 }, todayKwh: 0, openAlerts: 0, lastSeenAt, acs: { total: 0, online: 0 } }
  ]
});

describe("TestingComponent", () => {
  let healthCalls = 0;

  function render(health: SystemHealth, data: DashboardOverview = overview(minutesAgo(2))) {
    healthCalls = 0;
    const port: Partial<EnergyDataPort> = {
      getHealth: () => {
        healthCalls += 1;
        return of(health);
      },
      getDashboardOverview: () => of(data)
    };
    TestBed.configureTestingModule({
      imports: [TestingComponent],
      providers: [{ provide: ENERGY_DATA, useValue: port }]
    });
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(TestingComponent);
    fixture.detectChanges();
    return fixture;
  }

  const rows = (root: HTMLElement) =>
    Array.from(root.querySelectorAll(".health-row")).map((row) => [
      row.querySelector(".health-name")?.textContent?.trim(),
      row.querySelector(".health-state")?.textContent?.trim()
    ]);

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("shows API, MongoDB and MQTT as working when everything is up", () => {
    const root: HTMLElement = render(HEALTHY).nativeElement;
    expect(rows(root)).toEqual([
      ["API", "Reachable"],
      ["MongoDB", "Up"],
      ["MQTT broker", "Connected"]
    ]);
    expect(root.querySelector(".health-summary")?.textContent).toContain("All systems working");
  });

  it("flags the failing service when the API reports degraded", () => {
    const root: HTMLElement = render({ ...HEALTHY, status: "degraded", mongo: "down" }).nativeElement;
    expect(rows(root)[1]).toEqual(["MongoDB", "Down"]);
    expect(root.querySelector(".health-row.bad .health-name")?.textContent?.trim()).toBe("MongoDB");
    expect(root.querySelector(".health-summary")?.textContent).toContain("Some services are down");
  });

  it("says the API is not answering when it cannot be reached", () => {
    const root: HTMLElement = render({ status: "unreachable", mongo: "unknown", mqtt: "unknown", time: HEALTHY.time }).nativeElement;
    expect(rows(root)).toEqual([
      ["API", "Unreachable"],
      ["MongoDB", "Unknown"],
      ["MQTT broker", "Unknown"]
    ]);
    expect(root.querySelector(".health-summary")?.textContent).toContain("The API is not answering");
  });

  it("shows how many meters are online and when the newest packet arrived", () => {
    const root: HTMLElement = render(HEALTHY).nativeElement;
    expect(root.querySelector(".testing-meters")?.textContent).toContain("2 of 3 meters online");
    expect(root.querySelector(".testing-seen")?.textContent).toContain("2 min ago");
  });

  it("says when no packet has ever arrived", () => {
    const root: HTMLElement = render(HEALTHY, overview(null)).nativeElement;
    expect(root.querySelector(".testing-seen")?.textContent).toContain("No packets received yet");
  });

  it("checks again when Refresh is pressed", () => {
    const fixture = render(HEALTHY);
    expect(healthCalls).toBe(1);
    fixture.nativeElement.querySelector("button.refresh").click();
    fixture.detectChanges();
    expect(healthCalls).toBe(2);
  });
});
