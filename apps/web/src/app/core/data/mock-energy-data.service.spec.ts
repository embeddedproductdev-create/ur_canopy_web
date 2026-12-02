import { firstValueFrom } from "rxjs";
import type { AnalyticsFilters, DataScope } from "../models";
import { MockEnergyDataService } from "./mock-energy-data.service";

const platform: DataScope = {
  tenantId: "platform",
  role: "platform_admin",
  siteIds: ["site-pune", "site-mumbai", "site-bengaluru"]
};
const viewer: DataScope = { tenantId: "tenant-northstar", role: "viewer", siteIds: ["site-pune"] };
const company: DataScope = {
  tenantId: "tenant-northstar",
  role: "company_admin",
  siteIds: ["site-pune", "site-mumbai"]
};
const allSites: AnalyticsFilters = { startDate: "", endDate: "", state: "", city: "", siteId: "" };

describe("MockEnergyDataService dashboard overview", () => {
  it("counts the sites, meters and open alerts the user may see", async () => {
    const overview = await firstValueFrom(new MockEnergyDataService().getDashboardOverview(platform));
    expect(overview).toEqual(
      jasmine.objectContaining({ sites: 3, meters: 14, severe: 1, moderate: 1, low: 1 })
    );
    expect(overview.locations.map((location) => location.name)).toEqual([
      "Pune Technology Park",
      "Mumbai Central Office",
      "Bengaluru Innovation Campus"
    ]);
  });

  it("describes each location by site, city/state, meter health, today's kWh and open alerts", async () => {
    const overview = await firstValueFrom(new MockEnergyDataService().getDashboardOverview(viewer));
    expect(overview.locations).toEqual([
      {
        id: "site-pune",
        name: "Pune Technology Park",
        city: "Pune",
        state: "Maharashtra",
        meters: { total: 4, online: 3, offline: 1 },
        todayKwh: jasmine.any(Number) as unknown as number,
        openAlerts: 1,
        lastSeenAt: jasmine.any(String) as unknown as string,
        acs: { total: 2, online: 2 }
      }
    ]);
  });

  it("counts the sample AC units: total, on and online", async () => {
    const service = new MockEnergyDataService();
    expect((await firstValueFrom(service.getDashboardOverview(platform))).acs).toEqual({ total: 5, on: 3, online: 4, offline: 1 });
    expect((await firstValueFrom(service.getDashboardOverview(viewer))).acs).toEqual({ total: 2, on: 1, online: 2, offline: 0 });
  });

  it("makes the demo look alive: every site was heard from in the last few minutes", async () => {
    const overview = await firstValueFrom(new MockEnergyDataService().getDashboardOverview(platform));
    const ageMs = (iso: string | null) => Date.now() - Date.parse(iso ?? "");
    expect(ageMs(overview.lastSeenAt)).toBeLessThan(10 * 60_000);
    expect(overview.locations.every((location) => ageMs(location.lastSeenAt) < 10 * 60_000)).toBeTrue();
  });

  it("reports a healthy system", async () => {
    const health = await firstValueFrom(new MockEnergyDataService().getHealth());
    expect(health).toEqual(jasmine.objectContaining({ status: "ok", mongo: "up", mqtt: "connected" }));
  });

  it("limits a viewer to their own site", async () => {
    const overview = await firstValueFrom(new MockEnergyDataService().getDashboardOverview(viewer));
    expect(overview.sites).toBe(1);
    expect(overview.meters).toBe(4);
    expect(overview.locations.map((location) => location.id)).toEqual(["site-pune"]);
  });
});

describe("MockEnergyDataService AC units", () => {
  const input = {
    name: "Server room AC",
    siteId: "site-pune",
    gatewaySerial: "GWY-DEMO",
    nodeSerial: "NODE-DEMO",
    slaveAddress: 7,
    location: { label: "Pune Technology Park, server room", lat: 18.5, lng: 73.8 },
    details: {
    make: "Samsung",
    type: "Ductable" as const,
    tonnage: 1.5,
    deviceType: "Device 1",
    hazardMinTemp: 16,
    hazardMaxTemp: 32,
    tempLock: true,
    filterCleaningDate: "2026-11-01",
    filterCleaningIntervalDays: null
  }
  };

  it("lists units at several locations across the user's sites", async () => {
    const units = await firstValueFrom(new MockEnergyDataService().getAcUnits(platform));
    expect(units).toHaveSize(5);
    expect(new Set(units.map((unit) => unit.siteId)).size).toBe(3);
    expect(new Set(units.map((unit) => unit.location.label)).size).toBe(5);
    expect(units.some((unit) => !unit.online)).toBeTrue();
    expect(units.every((unit) => unit.state !== null)).toBeTrue();
  });

  it("offers unassigned AC nodes to administrators and stops offering one once it is registered", async () => {
    const service = new MockEnergyDataService();
    const before = await firstValueFrom(service.getAvailableAcNodes(company));
    expect(before.length).toBeGreaterThan(0);
    const node = before[0]!;
    await firstValueFrom(
      service.saveAcUnit(company, { ...input, siteId: node.siteId, gatewaySerial: node.gatewaySerial, nodeSerial: node.nodeSerial })
    );
    const after = await firstValueFrom(service.getAvailableAcNodes(company));
    expect(after.map((entry) => entry.nodeSerial)).not.toContain(node.nodeSerial);
  });

  it("does not list AC nodes for a viewer", async () => {
    await expectAsync(firstValueFrom(new MockEnergyDataService().getAvailableAcNodes(viewer))).toBeRejectedWithError(/cannot/);
  });

  it("builds an AC report: the unit, a trend with one point per bucket, running hours and the AC's alerts", async () => {
    const service = new MockEnergyDataService();
    const [first] = await firstValueFrom(service.getAcUnits(company));
    const report = await firstValueFrom(service.getAcReport(company, first!.id, "1w"));
    expect(report.period).toBe("1w");
    expect(report.unit).toEqual(jasmine.objectContaining({ id: first!.id, name: first!.name }));
    expect(report.temperature.labels).toHaveSize(7);
    expect(report.temperature.set).toHaveSize(7);
    expect(report.runningHours.hours).toHaveSize(7);
    expect(report.alertCount.total).toBe(report.alerts.length);
  });

  it("does not build a report for an AC the user cannot see", async () => {
    const service = new MockEnergyDataService();
    await expectAsync(firstValueFrom(service.getAcReport(company, "ac-missing", "1d"))).toBeRejectedWithError(/not found/);
  });

  it("limits a viewer to the units of their own site", async () => {
    const units = await firstValueFrom(new MockEnergyDataService().getAcUnits(viewer));
    expect(units.map((unit) => unit.siteId)).toEqual(["site-pune", "site-pune"]);
  });

  it("registers a unit and lists it afterwards, without a state yet", async () => {
    const service = new MockEnergyDataService();
    const created = await firstValueFrom(service.saveAcUnit(company, input));
    expect(created).toEqual(
      jasmine.objectContaining({ id: "ac-GWY-DEMO-NODE-DEMO-7", name: "Server room AC", online: false, state: null, lastSeenAt: null })
    );
    const units = await firstValueFrom(service.getAcUnits(company));
    expect(units.map((unit) => unit.id)).toContain("ac-GWY-DEMO-NODE-DEMO-7");
    expect(units.find((unit) => unit.id === "ac-GWY-DEMO-NODE-DEMO-7")?.details).toEqual(input.details);
  });

  it("refuses a second unit on the same gateway, node and slave address", async () => {
    const service = new MockEnergyDataService();
    await firstValueFrom(service.saveAcUnit(company, input));
    await expectAsync(firstValueFrom(service.saveAcUnit(company, input))).toBeRejectedWithError(/already registered/);
  });

  it("renames a unit and moves its location, keeping everything else", async () => {
    const service = new MockEnergyDataService();
    const [first] = await firstValueFrom(service.getAcUnits(company));
    const updated = await firstValueFrom(
      service.saveAcUnit(company, { ...input, name: "Boardroom AC", location: { label: "Pune, 3rd floor", lat: null, lng: null } }, first!.id)
    );
    expect(updated).toEqual(jasmine.objectContaining({ id: first!.id, name: "Boardroom AC", gatewaySerial: first!.gatewaySerial, siteId: first!.siteId }));
    expect(updated.location).toEqual({ label: "Pune, 3rd floor", lat: null, lng: null });
  });

  it("removes a unit from the list", async () => {
    const service = new MockEnergyDataService();
    const [first] = await firstValueFrom(service.getAcUnits(company));
    await firstValueFrom(service.removeAcUnit(company, first!.id));
    expect((await firstValueFrom(service.getAcUnits(company))).map((unit) => unit.id)).not.toContain(first!.id);
  });

  it("only lets administrators change units, and keeps registrations inside the user's sites", async () => {
    const service = new MockEnergyDataService();
    await expectAsync(firstValueFrom(service.saveAcUnit(viewer, input))).toBeRejectedWithError(/cannot change AC units/);
    await expectAsync(firstValueFrom(service.saveAcUnit(company, { ...input, siteId: "site-bengaluru" }))).toBeRejectedWithError(/site/);
  });
});

describe("MockEnergyDataService sites", () => {
  const input = {
    name: "Goa Depot",
    state: "Goa",
    city: "Panaji",
    zone: "West",
    address: "MG Road, Panaji, Goa",
    lat: null,
    lng: null
  };

  it("adds a site that the company then sees, with its address", async () => {
    const service = new MockEnergyDataService();
    const created = await firstValueFrom(service.saveSite(company, input));
    expect(created).toEqual(jasmine.objectContaining({ name: "Goa Depot", address: "MG Road, Panaji, Goa", tenantId: "tenant-northstar" }));
    const sites = await firstValueFrom(service.getSites(company));
    expect(sites.map((site) => site.id)).toContain(created.id);
  });

  it("changes the details of a site", async () => {
    const service = new MockEnergyDataService();
    const updated = await firstValueFrom(service.saveSite(company, { ...input, name: "Pune HQ", lat: 18.5, lng: 73.8 }, "site-pune"));
    expect(updated).toEqual(jasmine.objectContaining({ id: "site-pune", name: "Pune HQ", address: "MG Road, Panaji, Goa", lat: 18.5, lng: 73.8 }));
    expect((await firstValueFrom(service.getSites(company))).find((site) => site.id === "site-pune")?.name).toBe("Pune HQ");
  });

  it("removes an empty site but refuses one that still has AC units", async () => {
    const service = new MockEnergyDataService();
    const created = await firstValueFrom(service.saveSite(company, input));
    await firstValueFrom(service.removeSite(company, created.id));
    expect((await firstValueFrom(service.getSites(company))).map((site) => site.id)).not.toContain(created.id);
    await expectAsync(firstValueFrom(service.removeSite(company, "site-pune"))).toBeRejectedWithError(/AC unit/);
  });

  it("only lets administrators change sites, inside their own company", async () => {
    const service = new MockEnergyDataService();
    await expectAsync(firstValueFrom(service.saveSite(viewer, input))).toBeRejectedWithError(/cannot change sites/);
    await expectAsync(firstValueFrom(service.saveSite(company, input, "site-bengaluru"))).toBeRejectedWithError(/not found/);
    await expectAsync(firstValueFrom(service.removeSite(viewer, "site-pune"))).toBeRejectedWithError(/cannot change sites/);
  });
});

describe("MockEnergyDataService site energy", () => {
  it("gives a site's trend, power factor, frequency and a voltage per meter", async () => {
    const result = await firstValueFrom(new MockEnergyDataService().getSiteEnergy(platform, "site-pune", "1w"));
    expect(result.site.name).toBe("Pune Technology Park");
    expect(result.kwh).toHaveSize(result.labels.length);
    expect(result.powerFactor).not.toBeNull();
    expect(result.frequencyHz).not.toBeNull();
    expect(result.voltages.length).toBeGreaterThan(0);
  });

  it("refuses a site outside the user's scope", async () => {
    await expectAsync(firstValueFrom(new MockEnergyDataService().getSiteEnergy(viewer, "site-mumbai", "1d"))).toBeRejectedWithError(/not found/i);
  });
});

describe("MockEnergyDataService site energy totals and long periods", () => {
  it("gives today, yesterday and month totals", async () => {
    const result = await firstValueFrom(new MockEnergyDataService().getSiteEnergy(platform, "site-pune", "1d"));
    expect(result.totals.todayKwh).toBeGreaterThan(0);
    expect(result.totals.monthKwh).toBeGreaterThan(result.totals.todayKwh);
  });

  it("offers 2 and 3 year periods in months", async () => {
    const service = new MockEnergyDataService();
    expect((await firstValueFrom(service.getSiteEnergy(platform, "site-pune", "2y"))).labels).toHaveSize(24);
    expect((await firstValueFrom(service.getSiteEnergy(platform, "site-pune", "3y"))).kwh).toHaveSize(36);
  });
});

describe("MockEnergyDataService alert status", () => {
  it("acknowledges an alert, which then leaves the open count", async () => {
    const service = new MockEnergyDataService();
    const before = await firstValueFrom(service.getNotifications(platform));
    const target = before.items[0];
    const updated = await firstValueFrom(service.updateAlertStatus(platform, target?.id ?? "", "acknowledged"));
    expect(updated.status).toBe("acknowledged");
    expect(updated.acknowledgedAt).toBeDefined();
    expect((await firstValueFrom(service.getNotifications(platform))).count).toBe(before.count - 1);
  });

  it("refuses an alert outside the user's scope", async () => {
    await expectAsync(firstValueFrom(new MockEnergyDataService().updateAlertStatus(viewer, "ALT-1048-none", "resolved"))).toBeRejectedWithError(/not found/i);
  });
});

describe("MockEnergyDataService comparison", () => {
  it("compares two of the user's stores using the sample series for the period", async () => {
    const result = await firstValueFrom(new MockEnergyDataService().getComparison(platform, "site-pune", "site-mumbai", "1w"));
    expect(result.storeA.name).toBe("Pune Technology Park");
    expect(result.storeB.name).toBe("Mumbai Central Office");
    expect(result.labels.length).toBeGreaterThan(0);
    expect(result.store1).toHaveSize(result.labels.length);
    expect(result.store2).toHaveSize(result.labels.length);
  });

  it("refuses a store outside the user's scope", async () => {
    await expectAsync(firstValueFrom(new MockEnergyDataService().getComparison(viewer, "site-pune", "site-mumbai", "1d"))).toBeRejectedWithError(/not found/i);
  });
});

describe("MockEnergyDataService notifications", () => {
  it("counts all visible open alerts and returns only those alerts", async () => {
    const feed = await firstValueFrom(new MockEnergyDataService().getNotifications(viewer));
    expect(feed.count).toBe(1);
    expect(feed.items.map((alert) => alert.id)).toEqual(["ALT-1048"]);
    expect(feed.items.every((alert) => alert.status === "open" && alert.siteId === "site-pune")).toBeTrue();
  });

  it("limits notification items while retaining the complete count", async () => {
    const feed = await firstValueFrom(new MockEnergyDataService().getNotifications(platform));
    expect(feed.count).toBe(3);
    expect(feed.items).toHaveSize(3);
    expect(feed.items.every((alert) => alert.status === "open")).toBeTrue();
  });
});

describe("MockEnergyDataService analytics", () => {
  it("returns the report totals, twelve months and every trend period", async () => {
    const data = await firstValueFrom(new MockEnergyDataService().getAnalytics(platform, allSites));
    expect(data.totals.consumptionKwh).toBeCloseTo(209.94, 2);
    expect(data.months).toHaveSize(12);
    expect(data.monthly.values).toHaveSize(12);
    for (const period of ["1d", "1w", "1m", "3m", "6m", "1y"] as const) {
      expect(data.roomVsOutside?.[period].labels.length).toBeGreaterThan(0);
      expect(data.comparison?.[period].store1).toHaveSize(data.comparison?.[period].labels.length ?? -1);
    }
  });

  it("gives each period its own labels", async () => {
    const data = await firstValueFrom(new MockEnergyDataService().getAnalytics(platform, allSites));
    expect(data.kwhWeather?.["1d"].labels).not.toEqual(data.kwhWeather?.["1y"].labels);
  });

  it("filters by site id", async () => {
    const service = new MockEnergyDataService();
    const own = await firstValueFrom(service.getAnalytics(viewer, { ...allSites, siteId: "site-pune" }));
    const other = await firstValueFrom(service.getAnalytics(viewer, { ...allSites, siteId: "site-mumbai" }));
    expect(own.totals.consumptionKwh).toBeGreaterThan(0);
    expect(other.totals.consumptionKwh).toBe(0);
  });

  it("returns zero totals when the filters match none of the user's sites", async () => {
    const data = await firstValueFrom(
      new MockEnergyDataService().getAnalytics(company, { ...allSites, state: "Karnataka" })
    );
    expect(data.totals.consumptionKwh).toBe(0);
  });
});
