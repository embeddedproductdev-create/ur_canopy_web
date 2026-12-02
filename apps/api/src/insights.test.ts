import { describe, expect, it } from "vitest";
import { createInsightsService } from "./insights.js";
import { ApiError } from "./meter-service.js";
import { MemoryMeterStore } from "./memory-store.js";
import type { AlertRecord, Claims } from "./types.js";

// 2026-11-21 12:00 in Asia/Kolkata (UTC+05:30).
const NOW = new Date("2026-11-21T06:30:00.000Z");
const ist = (local: string) => new Date(`${local}+05:30`);

const admin: Claims = { tenantId: "tenant-001", role: "company_admin", siteIds: ["site-001", "site-002"] };
const viewer: Claims = { tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] };

function alert(id: string, overrides: Partial<AlertRecord>): AlertRecord {
  return {
    id,
    tenantId: "tenant-001",
    siteId: "site-001",
    siteName: "Sample Office",
    deviceName: id,
    deviceType: "Energy meter",
    category: "Connectivity",
    message: id,
    severity: "warning",
    status: "open",
    createdAt: NOW,
    ...overrides,
  };
}

function setup() {
  const store = new MemoryMeterStore();
  store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
  store.seedSite({ id: "site-002", tenantId: "tenant-001", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" });
  store.seedSite({ id: "site-003", tenantId: "tenant-002", name: "Sample Factory", state: "Karnataka", city: "Bengaluru", zone: "South" });
  const meter = (meterId: string, siteId: string, tenantId = "tenant-001", enabled = true) =>
    store.seedMeter({
      meterId,
      tenantId,
      siteId,
      GwySerNo: "GWY",
      NodeSerNo: meterId,
      SlaveAddr: 1,
      registerTemplate: [],
      enabled,
    });
  meter("meter-a", "site-001");
  meter("meter-b", "site-001");
  meter("meter-off", "site-001", "tenant-001", false);
  meter("meter-c", "site-002");
  meter("meter-x", "site-003", "tenant-002");

  store.seedMeterStatus({ tenantId: "tenant-001", siteId: "site-001", meterId: "meter-a", status: "online", lastCommunicationAt: new Date(NOW.getTime() - 60_000) });
  store.seedMeterStatus({ tenantId: "tenant-001", siteId: "site-001", meterId: "meter-b", status: "online", lastCommunicationAt: new Date(NOW.getTime() - 10 * 60_000) });
  store.seedMeterStatus({ tenantId: "tenant-001", siteId: "site-002", meterId: "meter-c", status: "communication_lost", lastCommunicationAt: new Date(NOW.getTime() - 30_000) });

  const reading = (meterId: string, siteId: string, at: string, energyKwh: number, tenantId = "tenant-001") =>
    store.seedReading({ tenantId, siteId, meterId, receivedAt: ist(at), values: { active_energy: energyKwh } });
  reading("meter-a", "site-001", "2026-11-20T23:00:00", 90); // yesterday: not part of today
  reading("meter-a", "site-001", "2026-11-21T00:30:00", 100);
  reading("meter-a", "site-001", "2026-11-21T11:00:00", 112.5);
  reading("meter-b", "site-001", "2026-11-21T01:00:00", 50);
  reading("meter-b", "site-001", "2026-11-21T02:00:00", 52);
  reading("meter-c", "site-002", "2026-11-21T03:00:00", 10);
  reading("meter-c", "site-002", "2026-11-21T04:00:00", 13);
  reading("meter-x", "site-003", "2026-11-21T04:00:00", 999, "tenant-002");

  const acUnit = (acId: string, siteId: string, overrides: Record<string, unknown> = {}) =>
    store.seedAcUnit({
      acId,
      tenantId: "tenant-001",
      siteId,
      name: acId,
      GwySerNo: "GWY",
      NodeSerNo: acId,
      SlaveAddr: 1,
      location: { label: "x", lat: null, lng: null },
      enabled: true,
      state: null,
      lastSeenAt: null,
      createdAt: NOW,
      updatedAt: NOW,
      ...overrides,
    });
  acUnit("a1", "site-001", { state: { Power: 1 }, lastSeenAt: new Date(NOW.getTime() - 60_000) });
  acUnit("a2", "site-001", { state: { Power: 0 }, lastSeenAt: new Date(NOW.getTime() - 90_000) });
  acUnit("a3", "site-001", { enabled: false, state: { Power: 1 }, lastSeenAt: NOW }); // removed: ignored
  acUnit("a4", "site-002", { state: { Power: 1 }, lastSeenAt: new Date(NOW.getTime() - 10 * 60_000) }); // silent: offline
  store.seedAcUnit({
    acId: "a5",
    tenantId: "tenant-002",
    siteId: "site-003",
    name: "a5",
    GwySerNo: "G",
    NodeSerNo: "a5",
    SlaveAddr: 1,
    location: { label: "x", lat: null, lng: null },
    enabled: true,
    state: { Power: 1 },
    lastSeenAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  });

  store.seedAlert(alert("A1", { severity: "critical" }));
  store.seedAlert(alert("A2", { severity: "warning" }));
  store.seedAlert(alert("A3", { severity: "info", status: "resolved" }));
  store.seedAlert(alert("A4", { severity: "info", siteId: "site-002" }));

  return createInsightsService({ store, now: () => NOW, timeZone: "Asia/Kolkata" });
}

describe("dashboard overview", () => {
  it("summarises each site with location, meter health, today's kWh and open alerts", async () => {
    const overview = await setup().overview(admin);
    expect(overview.sites).toBe(2);
    expect(overview.meters).toBe(3);
    expect({ severe: overview.severe, moderate: overview.moderate, low: overview.low }).toEqual({
      severe: 1,
      moderate: 1,
      low: 1,
    });
    expect(overview.locations).toEqual([
      {
        id: "site-002",
        name: "Sample Mall",
        city: "Mumbai",
        state: "Maharashtra",
        address: "",
        meters: { total: 1, online: 0, offline: 1 },
        todayKwh: 3,
        openAlerts: 1,
        lastSeenAt: "2026-11-21T06:29:30.000Z",
        acs: { total: 1, online: 0 },
      },
      {
        id: "site-001",
        name: "Sample Office",
        city: "Pune",
        state: "Maharashtra",
        address: "",
        meters: { total: 2, online: 1, offline: 1 },
        todayKwh: 14.5,
        openAlerts: 2,
        lastSeenAt: "2026-11-21T06:29:00.000Z",
        acs: { total: 2, online: 2 },
      },
    ]);
  });

  it("gives each location its street address when the site has one", async () => {
    const store = new MemoryMeterStore();
    store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West", address: "Hinjewadi, Pune" });
    const overview = await createInsightsService({ store, now: () => new Date("2026-11-21T06:30:00.000Z") }).overview(admin);
    expect(overview.locations[0]?.address).toBe("Hinjewadi, Pune");
  });

  it("counts AC units: total, online (heard from in the last 3 minutes) and switched on", async () => {
    const overview = await setup().overview(admin);
    // a1 on and online, a2 online but off, a4 silent for 10 minutes (offline); a3 removed, a5 other company.
    expect(overview.acs).toEqual({ total: 3, on: 1, online: 2, offline: 1 });
  });

  it("counts an AC unit as online for six minutes (it sends a heartbeat every five), while meters keep three", async () => {
    const store = new MemoryMeterStore();
    store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
    const acUnit = (acId: string, minutesAgo: number) =>
      store.seedAcUnit({
        acId,
        tenantId: "tenant-001",
        siteId: "site-001",
        name: acId,
        GwySerNo: "GWY",
        NodeSerNo: acId,
        SlaveAddr: 1,
        location: { label: "x", lat: null, lng: null },
        enabled: true,
        state: { Power: 1 },
        lastSeenAt: new Date(NOW.getTime() - minutesAgo * 60_000),
        createdAt: NOW,
        updatedAt: NOW,
      });
    acUnit("five-minutes", 5);
    acUnit("seven-minutes", 7);
    const overview = await createInsightsService({ store, now: () => NOW, timeZone: "Asia/Kolkata" }).overview(admin);
    expect(overview.acs).toEqual({ total: 2, on: 1, online: 1, offline: 1 });
  });

  it("counts only the AC units a viewer's sites hold", async () => {
    const overview = await setup().overview(viewer);
    expect(overview.acs).toEqual({ total: 2, on: 1, online: 2, offline: 0 });
  });

  it("reports when anything was last heard from, so an empty dashboard can explain itself", async () => {
    const overview = await setup().overview(admin);
    expect(overview.lastSeenAt).toBe("2026-11-21T06:29:30.000Z");
  });

  it("gives a site with no packets a null lastSeenAt, and ignores removed meters", async () => {
    const store = new MemoryMeterStore();
    store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
    store.seedMeter({ meterId: "m1", tenantId: "tenant-001", siteId: "site-001", GwySerNo: "G", NodeSerNo: "N", SlaveAddr: 1, registerTemplate: [], enabled: true });
    store.seedMeter({ meterId: "gone", tenantId: "tenant-001", siteId: "site-001", GwySerNo: "G", NodeSerNo: "N", SlaveAddr: 2, registerTemplate: [], enabled: false });
    // Only the removed meter has ever reported.
    store.seedMeterStatus({ tenantId: "tenant-001", siteId: "site-001", meterId: "gone", status: "online", lastCommunicationAt: NOW });
    const overview = await createInsightsService({ store, now: () => NOW }).overview(admin);
    expect(overview.locations[0]?.lastSeenAt).toBeNull();
    expect(overview.lastSeenAt).toBeNull();
  });

  it("shows a viewer only their own sites and never another tenant's", async () => {
    const overview = await setup().overview(viewer);
    expect(overview.locations.map((location) => location.id)).toEqual(["site-001"]);
    expect(overview.meters).toBe(2);
    expect(overview.low).toBe(0);
  });
});

describe("analytics", () => {
  const range = { startDate: "2026-11-01", endDate: "2026-11-21" };

  it("totals energy consumption over the range per site", async () => {
    const data = await setup().analytics(admin, range);
    expect(data.totals.consumptionKwh).toBeCloseTo(27.5); // a: 112.5-90, b: 2, c: 3
    expect(data.siteBreakdown).toEqual([
      { name: "Sample Office", value: 24.5 },
      { name: "Sample Mall", value: 3 },
    ]);
    expect(data.assetHealth.highEnergySites.map((row) => row.name)).toEqual(["Sample Office", "Sample Mall"]);
    expect(data.consumptionSummary).toEqual([
      { location: "Sample Office", consumptionKwh: 24.5, efficiencyPct: null },
      { location: "Sample Mall", consumptionKwh: 3, efficiencyPct: null },
    ]);
  });

  it("narrows to the chosen state, city or site", async () => {
    const service = setup();
    expect((await service.analytics(admin, { ...range, city: "Mumbai" })).totals.consumptionKwh).toBeCloseTo(3);
    expect((await service.analytics(admin, { ...range, siteId: "site-001" })).totals.consumptionKwh).toBeCloseTo(24.5);
    expect((await service.analytics(admin, { ...range, state: "Karnataka" })).totals.consumptionKwh).toBe(0);
  });

  it("only counts readings inside the date range", async () => {
    const data = await setup().analytics(admin, { startDate: "2026-11-20", endDate: "2026-11-20" });
    expect(data.totals.consumptionKwh).toBe(0);
  });

  it("returns monthly and hourly series", async () => {
    const data = await setup().analytics(admin, range);
    expect(data.months).toEqual(["Nov 2026"]);
    expect(data.monthly.values).toEqual([27.5]);
    expect(data.today.hours).toHaveLength(24);
    expect(data.today.today[11]).toBeCloseTo(12.5); // meter-a 11:00 reading vs its 00:30 reading
  });

  describe("Monthly Energy Consumption card: the current year, whatever the date filter says", () => {
    function withHistory() {
      const store = new MemoryMeterStore();
      store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
      store.seedSite({ id: "site-002", tenantId: "tenant-001", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" });
      store.seedSite({ id: "site-003", tenantId: "tenant-002", name: "Sample Factory", state: "Karnataka", city: "Bengaluru", zone: "South" });
      const meter = (meterId: string, siteId: string, tenantId = "tenant-001") =>
        store.seedMeter({ meterId, tenantId, siteId, GwySerNo: "GWY", NodeSerNo: meterId, SlaveAddr: 1, registerTemplate: [], enabled: true });
      meter("meter-a", "site-001");
      meter("meter-c", "site-002");
      meter("meter-x", "site-003", "tenant-002");
      const reading = (meterId: string, siteId: string, at: string, energyKwh: number, tenantId = "tenant-001") =>
        store.seedReading({ tenantId, siteId, meterId, receivedAt: ist(at), values: { active_energy: energyKwh } });
      reading("meter-a", "site-001", "2026-01-10T00:00:00", 100);
      reading("meter-a", "site-001", "2026-01-31T00:00:00", 130);
      reading("meter-a", "site-001", "2026-03-05T00:00:00", 150);
      reading("meter-a", "site-001", "2026-03-20T00:00:00", 180);
      reading("meter-a", "site-001", "2026-11-01T00:30:00", 200);
      reading("meter-a", "site-001", "2026-11-21T11:00:00", 212.5);
      reading("meter-c", "site-002", "2026-01-10T00:00:00", 5);
      reading("meter-c", "site-002", "2026-01-31T00:00:00", 9);
      reading("meter-x", "site-003", "2026-01-10T00:00:00", 1000, "tenant-002");
      reading("meter-x", "site-003", "2026-01-31T00:00:00", 9000, "tenant-002");
      return createInsightsService({ store, now: () => NOW, timeZone: "Asia/Kolkata" });
    }

    it("shows the months of the year that have data although the date filter covers only November", async () => {
      const data = await withHistory().analytics(admin, { startDate: "2026-11-01", endDate: "2026-11-21" });
      expect(data.months).toEqual(["Jan 2026", "Mar 2026", "Nov 2026"]);
      expect(data.monthly.values).toEqual([34, 50, 32.5]);
    });

    it("keeps the headline on the current month and the change against the month before it", async () => {
      const data = await withHistory().analytics(admin, { startDate: "2026-11-20", endDate: "2026-11-21" });
      expect(data.monthly.totalKw).toBe(32.5);
      expect(data.monthly.changeKwh).toBe(32.5); // no October consumption
    });

    it("still limits the bars to the chosen state, city or store, and never shows another tenant", async () => {
      const service = withHistory();
      expect((await service.analytics(admin, { startDate: "2026-11-01", endDate: "2026-11-21", city: "Mumbai" })).monthly.values).toEqual([4]);
      expect((await service.analytics(admin, { startDate: "2026-11-01", endDate: "2026-11-21", siteId: "site-001" })).monthly.values).toEqual([30, 50, 32.5]);
    });

    it("leaves the Total Consumption card and the site ranking on the date filter", async () => {
      const data = await withHistory().analytics(admin, { startDate: "2026-11-01", endDate: "2026-11-21" });
      expect(data.totals.consumptionKwh).toBeCloseTo(12.5); // 200 to 212.5 inside the range only
      expect(data.siteBreakdown).toEqual([{ name: "Sample Office", value: 12.5 }]);
    });

    it("carries on from the mock history into the live Auto traffic: December and today count only the live energy", async () => {
      const store = new MemoryMeterStore();
      store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
      store.seedMeter({ meterId: "meter-a", tenantId: "tenant-001", siteId: "site-001", GwySerNo: "GWY", NodeSerNo: "a", SlaveAddr: 1, registerTemplate: [], enabled: true });
      const reading = (at: string, energyKwh: number) =>
        store.seedReading({ tenantId: "tenant-001", siteId: "site-001", meterId: "meter-a", receivedAt: ist(at), values: { active_energy: energyKwh } });
      reading("2026-11-01T00:00:00", 3_999_000); // history
      reading("2026-11-30T23:00:00", 4_000_000); // history ends where the live counter starts
      reading("2026-12-01T00:30:00", 4_000_000.5); // live traffic
      reading("2026-12-01T09:00:00", 4_000_006);
      const service = createInsightsService({ store, now: () => ist("2026-12-01T10:00:00"), timeZone: "Asia/Kolkata" });
      const data = await service.analytics(admin, { startDate: "2026-11-01", endDate: "2026-12-01" });
      expect(data.months).toEqual(["Nov 2026", "Dec 2026"]);
      expect(data.monthly.values).toEqual([1000, 6]);
      expect(data.monthly.totalKw).toBe(6);
      expect(data.today.totalKw).toBe(6);
    });
  });

  it("also gives the same weekday one week ago, hour by hour, and today's difference to it", async () => {
    const store = new MemoryMeterStore();
    store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
    store.seedMeter({ meterId: "meter-a", tenantId: "tenant-001", siteId: "site-001", GwySerNo: "GWY", NodeSerNo: "a", SlaveAddr: 1, registerTemplate: [], enabled: true });
    const reading = (at: string, energyKwh: number) =>
      store.seedReading({ tenantId: "tenant-001", siteId: "site-001", meterId: "meter-a", receivedAt: ist(at), values: { active_energy: energyKwh } });
    reading("2026-11-13T23:00:00", 300);
    reading("2026-11-14T10:30:00", 304);
    reading("2026-11-14T11:30:00", 310);
    reading("2026-11-21T00:30:00", 400);
    reading("2026-11-21T11:00:00", 412);
    const data = await createInsightsService({ store, now: () => NOW, timeZone: "Asia/Kolkata" }).analytics(admin, { startDate: "2026-11-01", endDate: "2026-11-21" });
    expect(data.today.lastWeek).toHaveLength(24);
    expect(data.today.lastWeek[10]).toBe(4);
    expect(data.today.lastWeek[11]).toBe(6);
    expect(data.today.totalKw).toBe(12);
    expect(data.today.deltaLastWeekKwh).toBe(2);
  });

  it("gives an all-zero last-week series when there are no readings", async () => {
    const data = await setup().analytics(admin, { startDate: "2026-11-01", endDate: "2026-11-21" });
    expect(data.today.lastWeek.every((value) => value === 0)).toBe(true);
    expect(data.today.lastWeek).toHaveLength(24);
  });

  it("returns null for sections that have no data source yet", async () => {
    const data = await setup().analytics(admin, range);
    expect(data.totals.energySavedKwh).toBeNull();
    expect(data.totals.moneySavedInr).toBeNull();
    expect(data.totals.co2KgMitigated).toBeNull();
    expect(data.energySaved).toBeNull();
    expect(data.co2).toBeNull();
    expect(data.temperature).toBeNull();
    expect(data.efficacyRatioPct).toBeNull();
    expect(data.roomVsOutside).toBeNull();
    expect(data.kwhWeather).toBeNull();
    expect(data.comparison).toBeNull();
    expect(data.sustainability).toBeNull();
  });

  describe("average set and room temperature", () => {
    function withAcReports() {
      const store = new MemoryMeterStore();
      store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
      store.seedSite({ id: "site-002", tenantId: "tenant-001", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" });
      const report = (siteId: string, at: string, set: number | null, room: number | null, tenantId = "tenant-001") =>
        store.seedAcTemperature({ tenantId, siteId, receivedAt: ist(at), set, room });
      report("site-001", "2026-11-20T10:00:00", 22, 25);
      report("site-001", "2026-11-20T15:00:00", 24, 27);
      report("site-001", "2026-11-21T09:00:00", 23, 24);
      report("site-002", "2026-11-21T09:00:00", 21, 30);
      report("site-001", "2026-10-01T09:00:00", 18, 18); // before the range
      report("site-001", "2026-11-20T11:00:00", 30, 30, "tenant-002"); // another company
      return createInsightsService({ store, now: () => NOW });
    }

    it("averages the AC reports of each day in the range", async () => {
      const data = await withAcReports().analytics(admin, { ...range, siteId: "site-001" });
      expect(data.temperature).toEqual({ labels: ["20 Nov", "21 Nov"], set: [23, 23], room: [26, 24] });
    });

    it("combines every site in scope and narrows to the chosen site", async () => {
      const service = withAcReports();
      const all = await service.analytics(admin, range);
      expect(all.temperature).toEqual({ labels: ["20 Nov", "21 Nov"], set: [23, 22], room: [26, 27] });
      const mall = await service.analytics(admin, { ...range, city: "Mumbai" });
      expect(mall.temperature).toEqual({ labels: ["21 Nov"], set: [21], room: [30] });
    });

    it("stays null when there are no AC reports in the range", async () => {
      const data = await withAcReports().analytics(admin, { startDate: "2026-11-01", endDate: "2026-11-10" });
      expect(data.temperature).toBeNull();
    });

    it("never includes another company's reports", async () => {
      const data = await withAcReports().analytics(admin, { ...range, siteId: "site-001" });
      expect(data.temperature?.set).not.toContain(30);
    });
  });

  it("rejects missing, reversed or over-long date ranges", async () => {
    const service = setup();
    await expect(service.analytics(admin, { startDate: "", endDate: "2026-11-21" })).rejects.toBeInstanceOf(ApiError);
    await expect(service.analytics(admin, { startDate: "2026-11-21", endDate: "2026-11-01" })).rejects.toMatchObject({ status: 400 });
    await expect(service.analytics(admin, { startDate: "2025-01-01", endDate: "2026-11-21" })).rejects.toMatchObject({ status: 400 });
  });

  it("does not show another tenant's site even when asked for it", async () => {
    const data = await setup().analytics(admin, { ...range, siteId: "site-003" });
    expect(data.totals.consumptionKwh).toBe(0);
    expect(data.siteBreakdown).toEqual([]);
  });
});

describe("store comparison", () => {
  const request = (overrides: Record<string, string> = {}) => ({ siteA: "site-001", siteB: "site-002", period: "1d", ...overrides });

  it("compares two stores hour by hour for today", async () => {
    const data = await setup().comparison(admin, request());
    expect(data.storeA).toEqual({ id: "site-001", name: "Sample Office" });
    expect(data.storeB).toEqual({ id: "site-002", name: "Sample Mall" });
    expect(data.labels).toHaveLength(24);
    expect(data.labels[0]).toBe("00");
    expect(data.store1.slice(0, 3)).toEqual([10, 0, 2]);
    expect(data.store1[11]).toBe(12.5);
    expect(data.store2[4]).toBe(3);
    expect(data.store1).toHaveLength(24);
  });

  it("uses one value per day for a week", async () => {
    const data = await setup().comparison(admin, request({ period: "1w" }));
    expect(data.labels).toEqual(["15 Nov", "16 Nov", "17 Nov", "18 Nov", "19 Nov", "20 Nov", "21 Nov"]);
    expect(data.store1.at(-1)).toBe(24.5);
    expect(data.store2.at(-1)).toBe(3);
  });

  it("uses one value per month for a year, ending with this month", async () => {
    const data = await setup().comparison(admin, request({ period: "1y" }));
    expect(data.labels).toHaveLength(12);
    expect(data.labels[0]).toBe("Dec 2025");
    expect(data.labels.at(-1)).toBe("Nov 2026");
    expect(data.store1.at(-1)).toBe(24.5);
  });

  it("covers the other periods with the right number of points", async () => {
    const service = setup();
    expect((await service.comparison(admin, request({ period: "1m" }))).labels).toHaveLength(30);
    expect((await service.comparison(admin, request({ period: "3m" }))).labels).toEqual(["Sept 2026", "Oct 2026", "Nov 2026"]);
    expect((await service.comparison(admin, request({ period: "6m" }))).labels).toHaveLength(6);
  });

  it("only compares stores the caller may see", async () => {
    const service = setup();
    await expect(service.comparison(viewer, request())).rejects.toMatchObject({ status: 404 }); // site-002 is not the viewer's
    await expect(service.comparison(admin, request({ siteB: "site-003" }))).rejects.toMatchObject({ status: 404 }); // another company
    const own = await service.comparison(viewer, request({ siteB: "site-001", period: "1w" }));
    expect(own.store1.at(-1)).toBe(24.5);
    expect(own.store2.at(-1)).toBe(24.5);
  });

  it("rejects a missing store or an unknown period", async () => {
    const service = setup();
    await expect(service.comparison(admin, request({ siteA: "" }))).rejects.toMatchObject({ status: 400 });
    await expect(service.comparison(admin, request({ siteB: "" }))).rejects.toMatchObject({ status: 400 });
    await expect(service.comparison(admin, request({ period: "5y" }))).rejects.toMatchObject({ status: 400 });
  });
});

describe("site energy detail", () => {
  function withElectricalReadings(withReadings = true) {
    const store = new MemoryMeterStore();
    store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
    store.seedSite({ id: "site-002", tenantId: "tenant-001", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" });
    store.seedSite({ id: "site-003", tenantId: "tenant-002", name: "Other", state: "Karnataka", city: "Bengaluru", zone: "South" });
    const meter = (meterId: string, siteId: string, label: string, enabled = true, tenantId = "tenant-001") =>
      store.seedMeter({ meterId, tenantId, siteId, GwySerNo: "GWY", NodeSerNo: meterId, SlaveAddr: 1, label, registerTemplate: [], enabled });
    meter("meter-a", "site-001", "Main incomer");
    meter("meter-b", "site-001", "Chiller");
    meter("meter-off", "site-001", "Removed", false);
    meter("meter-c", "site-002", "Mall incomer");
    meter("meter-x", "site-003", "Foreign", true, "tenant-002");
    if (withReadings) {
      const reading = (meterId: string, siteId: string, at: string, values: Record<string, number>, tenantId = "tenant-001") =>
        store.seedReading({ tenantId, siteId, meterId, receivedAt: ist(at), values });
      reading("meter-a", "site-001", "2026-11-21T09:00:00", { active_energy: 100, total_power_factor: 0.9, frequency: 50, voltage_L1: 230, voltage_L2: 230, voltage_L3: 230 });
      reading("meter-a", "site-001", "2026-11-21T11:00:00", { active_energy: 112.5, total_power_factor: 0.92, frequency: 49.9, voltage_L1: 231, voltage_L2: 231, voltage_L3: 231 });
      reading("meter-b", "site-001", "2026-11-21T10:00:00", { active_energy: 50, total_power_factor: 0.88, frequency: 50.1, voltage_L1: 229, voltage_L2: 229, voltage_L3: 229 });
      reading("meter-off", "site-001", "2026-11-21T11:30:00", { active_energy: 5, total_power_factor: 0.1, frequency: 10, voltage_L1: 1, voltage_L2: 1, voltage_L3: 1 });
      reading("meter-c", "site-002", "2026-11-21T11:00:00", { active_energy: 10, total_power_factor: 0.5, frequency: 50, voltage_L1: 400, voltage_L2: 400, voltage_L3: 400 });
      reading("meter-x", "site-003", "2026-11-21T11:00:00", { active_energy: 9, total_power_factor: 0.7, frequency: 50, voltage_L1: 222, voltage_L2: 222, voltage_L3: 222 }, "tenant-002");
    }
    return createInsightsService({ store, now: () => NOW, timeZone: "Asia/Kolkata" });
  }

  it("names the site and averages the latest power factor and frequency of its active meters", async () => {
    const data = await withElectricalReadings().siteEnergy(admin, "site-001", "1d");
    expect(data.site).toEqual({ id: "site-001", name: "Sample Office" });
    expect(data.period).toBe("1d");
    expect(data.powerFactor).toBe(0.9); // (0.92 + 0.88) / 2: the latest reading of each meter, not the removed one
    expect(data.frequencyHz).toBe(50); // (49.9 + 50.1) / 2
  });

  it("lists the latest voltage of each active meter", async () => {
    const data = await withElectricalReadings().siteEnergy(admin, "site-001", "1d");
    expect(data.voltages).toEqual([
      { meterId: "meter-a", label: "Main incomer", voltage: 231 },
      { meterId: "meter-b", label: "Chiller", voltage: 229 },
    ]);
  });

  it("gives the energy trend of the whole site for the period", async () => {
    const data = await withElectricalReadings().siteEnergy(admin, "site-001", "1d");
    expect(data.labels).toHaveLength(24);
    expect(data.kwh).toHaveLength(24);
    expect(data.kwh[11]).toBe(12.5); // meter-a: 112.5 at 11:00 against 100 at 09:00
    expect(data.kwh.reduce((sum, value) => sum + value, 0)).toBe(12.5);
    expect((await withElectricalReadings().siteEnergy(admin, "site-001", "1y")).labels).toHaveLength(12);
  });

  it("shows meters without readings as having no voltage, and no averages", async () => {
    const data = await withElectricalReadings(false).siteEnergy(admin, "site-001", "1d");
    expect(data.powerFactor).toBeNull();
    expect(data.frequencyHz).toBeNull();
    expect(data.voltages).toEqual([
      { meterId: "meter-a", label: "Main incomer", voltage: null },
      { meterId: "meter-b", label: "Chiller", voltage: null },
    ]);
    expect(data.kwh.every((value) => value === 0)).toBe(true);
  });

  it("only opens sites the caller may see", async () => {
    const service = withElectricalReadings();
    await expect(service.siteEnergy(admin, "site-003", "1d")).rejects.toMatchObject({ status: 404 });
    await expect(service.siteEnergy(viewer, "site-002", "1d")).rejects.toMatchObject({ status: 404 });
    await expect(service.siteEnergy(admin, "nope", "1d")).rejects.toMatchObject({ status: 404 });
    expect((await service.siteEnergy(viewer, "site-001", "1d")).site.name).toBe("Sample Office");
  });

  it("rejects an unknown period", async () => {
    await expect(withElectricalReadings().siteEnergy(admin, "site-001", "5y")).rejects.toMatchObject({ status: 400 });
  });

  it("offers two and three years, in months", async () => {
    const service = withElectricalReadings();
    expect((await service.siteEnergy(admin, "site-001", "2y")).labels).toHaveLength(24);
    expect((await service.siteEnergy(admin, "site-001", "3y")).kwh).toHaveLength(36);
  });

  it("totals today, yesterday and this month for the Location page's Energy Consumption card", async () => {
    const store = new MemoryMeterStore();
    store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
    store.seedMeter({ meterId: "meter-a", tenantId: "tenant-001", siteId: "site-001", GwySerNo: "GWY", NodeSerNo: "a", SlaveAddr: 1, registerTemplate: [], enabled: true });
    const reading = (at: string, energyKwh: number) =>
      store.seedReading({ tenantId: "tenant-001", siteId: "site-001", meterId: "meter-a", receivedAt: ist(at), values: { active_energy: energyKwh } });
    reading("2026-10-31T23:00:00", 70);
    reading("2026-11-19T22:00:00", 80);
    reading("2026-11-20T09:00:00", 90);
    reading("2026-11-20T21:00:00", 98);
    reading("2026-11-21T09:00:00", 100);
    reading("2026-11-21T11:00:00", 112.5);
    const data = await createInsightsService({ store, now: () => NOW, timeZone: "Asia/Kolkata" }).siteEnergy(admin, "site-001", "1d");
    expect(data.totals).toEqual({ todayKwh: 14.5, yesterdayKwh: 18, monthKwh: 42.5 });
  });

  it("has zero totals for a site without readings", async () => {
    const data = await withElectricalReadings(false).siteEnergy(admin, "site-001", "1d");
    expect(data.totals).toEqual({ todayKwh: 0, yesterdayKwh: 0, monthKwh: 0 });
  });
});

describe("asset health lists from AC history and filter cleaning dates", () => {
  const range = { startDate: "2026-11-01", endDate: "2026-11-21" };

  function acStore() {
    const store = new MemoryMeterStore();
    store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
    store.seedSite({ id: "site-002", tenantId: "tenant-001", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" });
    const unit = (acId: string, name: string, siteId: string, filterCleaningDate: string | null) =>
      store.seedAcUnit({
        acId,
        tenantId: "tenant-001",
        siteId,
        name,
        GwySerNo: "GWY",
        NodeSerNo: acId,
        SlaveAddr: 1,
        location: { label: "x", lat: null, lng: null },
        ...(filterCleaningDate === null ? {} : { details: { filterCleaningDate } }),
        enabled: true,
        state: { Power: 1 },
        lastSeenAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
      });
    unit("ac-1", "AC 01", "site-001", "2025-11-01");
    unit("ac-2", "AC 02", "site-001", "2026-06-01");
    unit("ac-3", "AC 03", "site-002", null);
    const report = (acId: string, at: string, power: 0 | 1) => store.seedAcEvent({ tenantId: "tenant-001", acId, receivedAt: ist(at), state: { Power: power } });
    // AC 01: reports every 5 minutes, on for one hour (10:00 to 11:00), then off.
    for (let minute = 0; minute < 60; minute += 5) report("ac-1", `2026-11-20T10:${String(minute).padStart(2, "0")}:00`, 1);
    report("ac-1", "2026-11-20T11:00:00", 0);
    // AC 02: on for half an hour; an earlier day outside the dates must not count.
    for (let minute = 0; minute < 30; minute += 5) report("ac-2", `2026-11-20T10:${String(minute).padStart(2, "0")}:00`, 1);
    report("ac-2", "2026-11-20T10:30:00", 0);
    report("ac-2", "2026-10-01T10:00:00", 1);
    report("ac-2", "2026-10-01T10:05:00", 0);
    return createInsightsService({ store, now: () => NOW, timeZone: "Asia/Kolkata" });
  }

  it("ranks the ACs by the hours they were on within the chosen dates", async () => {
    const data = await acStore().analytics(admin, range);
    expect(data.assetHealth.highUtilization).toEqual([
      { name: "AC 01 - Sample Office", value: "1 Hrs" },
      { name: "AC 02 - Sample Office", value: "0.5 Hrs" },
    ]);
  });

  it("ranks the ACs by the days since their filter was cleaned, longest first, skipping ACs without a date", async () => {
    const data = await acStore().analytics(admin, range);
    expect(data.assetHealth.filterCleaned).toEqual([
      { name: "AC 01 - Sample Office", value: "385 days" },
      { name: "AC 02 - Sample Office", value: "173 days" },
    ]);
  });

  it("follows the filters and the caller's sites", async () => {
    const mall = await acStore().analytics(admin, { ...range, city: "Mumbai" });
    expect(mall.assetHealth.highUtilization).toBeNull();
    expect(mall.assetHealth.filterCleaned).toBeNull();
    const manager = await acStore().analytics({ tenantId: "tenant-001", role: "site_manager", siteIds: ["site-002"] }, range);
    expect(manager.assetHealth.highUtilization).toBeNull();
    expect(manager.assetHealth.filterCleaned).toBeNull();
  });

  it("stays null when there is no AC history or filter date at all", async () => {
    const data = await setup().analytics(admin, range);
    expect(data.assetHealth.highUtilization).toBeNull();
    expect(data.assetHealth.filterCleaned).toBeNull();
  });
});

describe("filter cleaning status donut (client answer C1)", () => {
  const range = { startDate: "2026-11-01", endDate: "2026-11-21" };

  function withUnits(units: Array<[string, string | null, number?]>) {
    const store = new MemoryMeterStore();
    store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
    for (const [acId, filterCleaningDate, filterCleaningIntervalDays] of units) {
      store.seedAcUnit({
        acId,
        tenantId: "tenant-001",
        siteId: "site-001",
        name: acId.toUpperCase(),
        GwySerNo: "GWY",
        NodeSerNo: acId,
        SlaveAddr: 1,
        location: { label: "x", lat: null, lng: null },
        details: {
          ...(filterCleaningDate === null ? {} : { filterCleaningDate }),
          ...(filterCleaningIntervalDays === undefined ? {} : { filterCleaningIntervalDays }),
        },
        enabled: true,
        state: null,
        lastSeenAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      });
    }
    return createInsightsService({ store, now: () => NOW, timeZone: "Asia/Kolkata" });
  }

  it("gives the share of ACs On-Time (Completed, Upcoming, Due Today), Delayed and Missed in percent, as of today", async () => {
    // Today is 21 November 2026; the default interval is 30 days.
    const data = await withUnits([
      ["ac-a", "2026-11-10"], // due 10 Dec: Completed
      ["ac-b", "2026-10-25"], // due 24 Nov: Upcoming
      ["ac-c", "2026-10-22"], // due 21 Nov: Due Today
      ["ac-d", "2026-10-17"], // due 16 Nov: Delayed (5 days)
      ["ac-e", "2026-09-01"], // Missed
      ["ac-f", "2026-11-05", 10], // own interval, due 15 Nov: Delayed (6 days)
      ["ac-g", null], // no cleaning date: not counted
    ]).analytics(admin, range);
    // 3 of 6, 2 of 6 and 1 of 6, rounded so that the three add up to 100.
    expect(data.assetHealth.filterStatus).toEqual({ onTime: 50, delayed: 33, missed: 17 });
  });

  it("is null when no AC has a cleaning date", async () => {
    const data = await withUnits([["ac-a", null]]).analytics(admin, range);
    expect(data.assetHealth.filterStatus).toBeNull();
  });
});
