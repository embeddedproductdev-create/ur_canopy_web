import { describe, expect, it } from "vitest";
import { createAcReportService } from "./ac-report.js";
import { AC_ONLINE_WINDOW_MS } from "./ac-state.js";
import { ApiError } from "./meter-service.js";
import { MemoryMeterStore } from "./memory-store.js";
import type { AlertRecord, Claims } from "./types.js";

// 2026-11-21 12:00 in Asia/Kolkata (UTC+05:30).
const NOW = new Date("2026-11-21T06:30:00.000Z");
const MINUTE = 60_000;
const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * MINUTE);

const admin: Claims = { tenantId: "tenant-001", role: "company_admin", siteIds: ["site-001", "site-002"] };
const manager: Claims = { tenantId: "tenant-001", role: "site_manager", siteIds: ["site-002"] };
const AC_ID = "ac-GWY00013-NODE00021-1";

function setup() {
  const store = new MemoryMeterStore();
  store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
  store.seedSite({ id: "site-002", tenantId: "tenant-001", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" });
  store.seedAcUnit({
    acId: AC_ID,
    tenantId: "tenant-001",
    siteId: "site-001",
    name: "Reception AC",
    GwySerNo: "GWY00013",
    NodeSerNo: "NODE00021",
    SlaveAddr: 1,
    location: { label: "Pune Office, ground floor", lat: null, lng: null },
    details: { make: "Samsung", type: "Ductable", deviceType: "Device 1", tonnage: 1.5 },
    enabled: true,
    state: null,
    lastSeenAt: null,
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
    updatedAt: NOW,
  });
  const service = createAcReportService({ store, now: () => NOW, timeZone: "Asia/Kolkata" });
  const report = (claims: Claims = admin, period = "1d") => service.report(claims, AC_ID, period);
  const sample = (minutesAgo: number, state: Record<string, unknown>) =>
    store.seedAcEvent({ tenantId: "tenant-001", acId: AC_ID, receivedAt: at(minutesAgo), state });
  return { store, service, report, sample };
}

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("expected a rejection");
}

describe("the unit on the report", () => {
  it("shows the AC's details: site, installed since, make, type, device type and tonnage", async () => {
    const { report } = setup();
    const view = await report();
    expect(view.unit).toEqual({
      id: AC_ID,
      name: "Reception AC",
      siteName: "Sample Office",
      installedAt: "2026-10-01T00:00:00.000Z",
      make: "Samsung",
      type: "Ductable",
      deviceType: "Device 1",
      tonnage: 1.5,
    });
  });

  it("answers 404 for an unknown unit and for a unit outside a site manager's sites", async () => {
    const { service, report } = setup();
    expect((await rejection(service.report(admin, "ac-missing", "1d"))).status).toBe(404);
    expect((await rejection(report(manager))).status).toBe(404);
  });

  it("answers 400 for a period that does not exist", async () => {
    const { report } = setup();
    expect((await rejection(report(admin, "2d"))).status).toBe(400);
  });
});

describe("temperature trend", () => {
  it("averages set and room temperature per hour for one day, with empty hours left null", async () => {
    const { report, sample } = setup();
    sample(180, { Power: 1, Temperature: 24, "AmbientTemperature(Analog)": 26 });
    sample(170, { Power: 1, Temperature: 24, "AmbientTemperature(Analog)": 28 });
    const view = await report(admin, "1d");
    expect(view.temperature.labels).toHaveLength(24);
    expect(view.temperature.labels.at(-1)).toBe("12:00");
    const index = view.temperature.labels.indexOf("09:00");
    expect(view.temperature.set[index]).toBe(24);
    expect(view.temperature.room[index]).toBe(27);
    expect(view.temperature.set[index - 1]).toBeNull();
  });

  it("reads the older simulator field names too", async () => {
    const { report, sample } = setup();
    sample(60, { Power: "ON", SetTemperature: 22, RoomTemperature: 25 });
    const view = await report(admin, "1d");
    const index = view.temperature.labels.indexOf("11:00");
    expect(view.temperature.set[index]).toBe(22);
    expect(view.temperature.room[index]).toBe(25);
  });

  it("uses days for a week and a month, and months for a year", async () => {
    const { report } = setup();
    expect((await report(admin, "1w")).temperature.labels).toEqual(["15 Nov", "16 Nov", "17 Nov", "18 Nov", "19 Nov", "20 Nov", "21 Nov"]);
    expect((await report(admin, "1m")).temperature.labels).toHaveLength(30);
    const year = await report(admin, "1y");
    expect(year.temperature.labels).toEqual(["Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"]);
    expect(year.runningHours.labels).toEqual(year.temperature.labels);
  });

  it("only uses the reports of this AC", async () => {
    const { store, report, sample } = setup();
    store.seedAcEvent({ tenantId: "tenant-001", acId: "ac-other", receivedAt: at(60), state: { Power: 1, Temperature: 18, "AmbientTemperature(Analog)": 18 } });
    store.seedAcEvent({ tenantId: "tenant-002", acId: AC_ID, receivedAt: at(60), state: { Power: 1, Temperature: 18, "AmbientTemperature(Analog)": 18 } });
    sample(60, { Power: 1, Temperature: 23, "AmbientTemperature(Analog)": 24 });
    const view = await report(admin, "1d");
    expect(view.temperature.set.filter((value) => value !== null)).toEqual([23]);
  });
});

describe("running hours", () => {
  it("adds the time between reports while the AC reported itself on", async () => {
    const { report, sample } = setup();
    sample(180, { Power: 1 });
    sample(176, { Power: 1 });
    sample(170, { Power: 0 });
    const view = await report(admin, "1d");
    const index = view.runningHours.labels.indexOf("09:00");
    expect(view.runningHours.hours[index]).toBeCloseTo(10 / 60, 2);
    expect(view.runningHours.hours.reduce((sum, hours) => sum + hours, 0)).toBeCloseTo(10 / 60, 2);
  });

  it("does not count a silence longer than the AC's online window as running", async () => {
    const { report, sample } = setup();
    sample(300, { Power: 1 });
    sample(120, { Power: 0 });
    const view = await report(admin, "1d");
    const total = view.runningHours.hours.reduce((sum, hours) => sum + hours, 0);
    expect(total).toBeCloseTo(AC_ONLINE_WINDOW_MS / 3_600_000, 2);
  });

  it("counts the time since the newest report when the AC is still on", async () => {
    const { report, sample } = setup();
    sample(3, { Power: 1 });
    const view = await report(admin, "1d");
    expect(view.runningHours.hours.reduce((sum, hours) => sum + hours, 0)).toBeCloseTo(3 / 60, 2);
  });

  it("reads the official Power 1 and the old ON, and treats an AC without a power value as off", async () => {
    const { report, sample } = setup();
    sample(120, { Power: "ON" });
    sample(116, { Temperature: 24 });
    sample(110, { Power: 0 });
    const view = await report(admin, "1d");
    expect(view.runningHours.hours.reduce((sum, hours) => sum + hours, 0)).toBeCloseTo(4 / 60, 2);
  });

  it("is empty when the AC never reported", async () => {
    const { report } = setup();
    const view = await report(admin, "1d");
    expect(view.runningHours.hours.every((hours) => hours === 0)).toBe(true);
    expect(view.temperature.set.every((value) => value === null)).toBe(true);
  });
});

describe("alerts of the AC", () => {
  const alert = (id: string, overrides: Partial<AlertRecord> = {}): AlertRecord => ({
    id,
    tenantId: "tenant-001",
    siteId: "site-001",
    siteName: "Sample Office",
    deviceName: "Reception AC",
    deviceType: "AC",
    category: "temperature",
    message: "Hazard temperature",
    severity: "critical",
    status: "open",
    createdAt: at(60),
    ...overrides,
  });

  it("lists this AC's alerts with whether they are fixed, and counts open and total", async () => {
    const { store, report } = setup();
    store.seedAlert(alert("A1"));
    store.seedAlert(alert("A2", { status: "resolved", createdAt: at(600) }));
    store.seedAlert(alert("A3", { deviceName: "Atrium AC" }));
    store.seedAlert(alert("A4", { siteId: "site-002", siteName: "Sample Mall" }));
    const view = await report();
    expect(view.alerts.map((row) => [row.error, row.fixed])).toEqual([
      ["Hazard temperature", false],
      ["Hazard temperature", true],
    ]);
    expect(view.alerts[0]).toEqual({
      date: at(60).toISOString(),
      ac: "Reception AC",
      error: "Hazard temperature",
      type: "AC",
      location: "Sample Office",
      fixed: false,
    });
    expect(view.alertCount).toEqual({ open: 1, total: 2 });
  });
});
