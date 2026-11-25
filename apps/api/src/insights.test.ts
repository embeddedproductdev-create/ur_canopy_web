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
    store.seedReading({ tenantId, siteId, meterId, receivedAt: ist(at), values: { energy_kwh: energyKwh } });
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
  acUnit("a1", "site-001", { state: { Power: "ON" }, lastSeenAt: new Date(NOW.getTime() - 60_000) });
  acUnit("a2", "site-001", { state: { Power: "OFF" }, lastSeenAt: new Date(NOW.getTime() - 90_000) });
  acUnit("a3", "site-001", { enabled: false, state: { Power: "ON" }, lastSeenAt: NOW }); // removed: ignored
  acUnit("a4", "site-002", { state: { Power: "ON" }, lastSeenAt: new Date(NOW.getTime() - 10 * 60_000) }); // silent: offline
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
    state: { Power: "ON" },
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
