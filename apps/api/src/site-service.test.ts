import { describe, expect, it } from "vitest";
import { ApiError } from "./meter-service.js";
import { MemoryMeterStore } from "./memory-store.js";
import { createSiteService } from "./site-service.js";
import type { Claims } from "./types.js";

const platform: Claims = { tenantId: "tenant-001", role: "platform_admin", siteIds: [] };
const admin: Claims = { tenantId: "tenant-001", role: "company_admin", siteIds: [] };
const manager: Claims = { tenantId: "tenant-001", role: "site_manager", siteIds: ["site-001"] };
const viewer: Claims = { tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"] };
const otherTenantAdmin: Claims = { tenantId: "tenant-002", role: "company_admin", siteIds: [] };

function setup() {
  const store = new MemoryMeterStore();
  store.seedSite({ id: "site-001", tenantId: "tenant-001", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" });
  store.seedSite({ id: "site-009", tenantId: "tenant-002", name: "Other Tenant", state: "Karnataka", city: "Bengaluru", zone: "South" });
  let counter = 0;
  const service = createSiteService({ store, newId: () => `site-new${++counter}` });
  return { store, service };
}

const body = (overrides: Record<string, unknown> = {}) => ({
  name: "Sample Mall",
  state: "Maharashtra",
  city: "Mumbai",
  zone: "West",
  address: "Phoenix Marketcity, Kurla West, Mumbai",
  ...overrides,
});

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("Expected the call to be rejected with an ApiError.");
}

describe("adding a site", () => {
  it("saves it for the caller's company with the address and no coordinates", async () => {
    const { service } = setup();
    const site = await service.create(admin, body());
    expect(site).toEqual({
      id: "site-new1",
      tenantId: "tenant-001",
      name: "Sample Mall",
      state: "Maharashtra",
      city: "Mumbai",
      zone: "West",
      address: "Phoenix Marketcity, Kurla West, Mumbai",
      lat: null,
      lng: null,
    });
    expect((await service.list(admin)).map((entry) => entry.id)).toContain("site-new1");
  });

  it("keeps coordinates when they are given as a pair", async () => {
    const { service } = setup();
    const site = await service.create(platform, body({ lat: 19.0759, lng: 72.8777 }));
    expect(site).toMatchObject({ lat: 19.0759, lng: 72.8777 });
  });

  it.each([
    ["a missing name", { name: "" }, "name"],
    ["a missing state", { state: " " }, "state"],
    ["a missing city", { city: "" }, "city"],
    ["a missing zone", { zone: "" }, "zone"],
    ["a missing address", { address: "" }, "address"],
    ["an address over 200 characters", { address: "x".repeat(201) }, "address"],
    ["only a latitude", { lat: 10 }, "latitude and longitude"],
    ["a latitude over 90", { lat: 91, lng: 10 }, "latitude"],
    ["a longitude over 180", { lat: 10, lng: 181 }, "longitude"],
  ])("rejects %s", async (_label, overrides, fragment) => {
    const { service } = setup();
    const error = await rejection(service.create(admin, body(overrides)));
    expect(error.status).toBe(400);
    expect(error.message).toContain(fragment);
  });

  it("rejects a body that is not an object", async () => {
    const { service } = setup();
    expect((await rejection(service.create(admin, "nope"))).status).toBe(400);
  });

  it("is refused for roles that cannot change sites", async () => {
    const { service } = setup();
    for (const claims of [manager, viewer]) {
      expect((await rejection(service.create(claims, body()))).status).toBe(403);
    }
  });
});

describe("changing a site", () => {
  it("updates the details of that company's site", async () => {
    const { service } = setup();
    const site = await service.update(admin, "site-001", body({ name: "Pune Office", address: "Hinjewadi, Pune", lat: 18.59, lng: 73.73 }));
    expect(site).toMatchObject({ id: "site-001", name: "Pune Office", address: "Hinjewadi, Pune", lat: 18.59, lng: 73.73 });
  });

  it("cannot reach a site of another company", async () => {
    const { service } = setup();
    expect((await rejection(service.update(admin, "site-009", body()))).status).toBe(404);
    expect((await rejection(service.update(otherTenantAdmin, "site-001", body()))).status).toBe(404);
  });

  it("is refused for roles that cannot change sites", async () => {
    const { service } = setup();
    expect((await rejection(service.update(manager, "site-001", body()))).status).toBe(403);
  });
});

describe("removing a site", () => {
  it("removes an empty site", async () => {
    const { service } = setup();
    await service.remove(admin, "site-001");
    expect((await service.list(admin)).map((entry) => entry.id)).not.toContain("site-001");
  });

  it("refuses while AC units are registered at the site", async () => {
    const { service, store } = setup();
    store.seedAcUnit({
      acId: "ac-1",
      tenantId: "tenant-001",
      siteId: "site-001",
      name: "AC",
      GwySerNo: "GWY1",
      NodeSerNo: "NODE1",
      SlaveAddr: 1,
      location: { label: "x", lat: null, lng: null },
      enabled: true,
      state: null,
      lastSeenAt: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
    const error = await rejection(service.remove(admin, "site-001"));
    expect(error.status).toBe(409);
    expect(error.message).toContain("AC unit");
  });

  it("refuses while meters are registered at the site", async () => {
    const { service, store } = setup();
    store.seedMeter({
      meterId: "m-1",
      tenantId: "tenant-001",
      siteId: "site-001",
      GwySerNo: "GWY1",
      NodeSerNo: "NODE1",
      SlaveAddr: 1,
    } as never);
    const error = await rejection(service.remove(admin, "site-001"));
    expect(error.status).toBe(409);
    expect(error.message).toContain("meter");
  });

  it("is refused for roles that cannot change sites, and for unknown sites", async () => {
    const { service } = setup();
    expect((await rejection(service.remove(viewer, "site-001"))).status).toBe(403);
    expect((await rejection(service.remove(admin, "site-009"))).status).toBe(404);
  });
});
