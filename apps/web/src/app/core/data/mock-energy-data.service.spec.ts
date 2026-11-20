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
const allSites: AnalyticsFilters = { startDate: "", endDate: "", state: "", city: "", store: "" };

describe("MockEnergyDataService dashboard overview", () => {
  it("counts the sites, ACs and open alerts the user may see", async () => {
    const overview = await firstValueFrom(new MockEnergyDataService().getDashboardOverview(platform));
    expect(overview).toEqual(
      jasmine.objectContaining({ sites: 3, acs: 14, severe: 1, moderate: 1, low: 1 })
    );
    expect(overview.locations.map((location) => location.name)).toEqual(["Pune", "Mumbai", "Bengaluru"]);
  });

  it("limits a viewer to their own site", async () => {
    const overview = await firstValueFrom(new MockEnergyDataService().getDashboardOverview(viewer));
    expect(overview.sites).toBe(1);
    expect(overview.acs).toBe(4);
    expect(overview.locations.map((location) => location.id)).toEqual(["site-pune"]);
  });
});

describe("MockEnergyDataService analytics", () => {
  it("returns the report totals, twelve months and every trend period", async () => {
    const data = await firstValueFrom(new MockEnergyDataService().getAnalytics(platform, allSites));
    expect(data.totals.consumptionKwh).toBeCloseTo(209.94, 2);
    expect(data.months).toHaveSize(12);
    expect(data.monthly.values).toHaveSize(12);
    for (const period of ["1d", "1w", "1m", "3m", "6m", "1y"] as const) {
      expect(data.roomVsOutside[period].labels.length).toBeGreaterThan(0);
      expect(data.comparison[period].store1).toHaveSize(data.comparison[period].labels.length);
    }
  });

  it("gives each period its own labels", async () => {
    const data = await firstValueFrom(new MockEnergyDataService().getAnalytics(platform, allSites));
    expect(data.kwhWeather["1d"].labels).not.toEqual(data.kwhWeather["1y"].labels);
  });

  it("returns zero totals when the filters match none of the user's sites", async () => {
    const data = await firstValueFrom(
      new MockEnergyDataService().getAnalytics(company, { ...allSites, state: "Karnataka" })
    );
    expect(data.totals.consumptionKwh).toBe(0);
  });
});
