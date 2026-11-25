import { randomUUID } from "node:crypto";
import { ApiError } from "./meter-service.js";
import type { InsightsStore, SiteInfo, SitePatch, SiteStore } from "./ports.js";
import type { Claims } from "./types.js";

const MAX_TEXT_LENGTH = 60;
const MAX_ADDRESS_LENGTH = 200;
const WRITE_ROLES = new Set(["platform_admin", "company_admin"]);

export type SiteServiceStore = SiteStore & Pick<InsightsStore, "listSites" | "listAcUnits" | "listMeters">;

export interface SiteServiceDeps {
  store: SiteServiceStore;
  now?: () => Date;
  newId?: () => string;
}

/** What the API returns for one site; sites seeded without an address show it empty. */
export interface SiteView extends SiteInfo {
  address: string;
  lat: number | null;
  lng: number | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseText(body: Record<string, unknown>, field: string, max: number, errors: string[]): string {
  const value = typeof body[field] === "string" ? body[field].trim() : "";
  if (value.length < 1 || value.length > max) errors.push(`${field} must be 1 to ${max} characters.`);
  return value;
}

function parseSite(body: unknown): SitePatch & { address: string; lat: number | null; lng: number | null } {
  if (!isRecord(body)) throw new ApiError(400, "Request body must be an object.");
  const errors: string[] = [];
  const name = parseText(body, "name", MAX_TEXT_LENGTH, errors);
  const state = parseText(body, "state", MAX_TEXT_LENGTH, errors);
  const city = parseText(body, "city", MAX_TEXT_LENGTH, errors);
  const zone = parseText(body, "zone", MAX_TEXT_LENGTH, errors);
  const address = parseText(body, "address", MAX_ADDRESS_LENGTH, errors);
  const hasLat = body.lat !== undefined && body.lat !== null;
  const hasLng = body.lng !== undefined && body.lng !== null;
  let lat: number | null = null;
  let lng: number | null = null;
  if (hasLat !== hasLng) {
    errors.push("latitude and longitude must be given together.");
  } else if (hasLat) {
    if (typeof body.lat !== "number" || !Number.isFinite(body.lat) || body.lat < -90 || body.lat > 90) {
      errors.push("latitude must be a number from -90 to 90.");
    } else {
      lat = body.lat;
    }
    if (typeof body.lng !== "number" || !Number.isFinite(body.lng) || body.lng < -180 || body.lng > 180) {
      errors.push("longitude must be a number from -180 to 180.");
    } else {
      lng = body.lng;
    }
  }
  if (errors.length > 0) throw new ApiError(400, errors.join(" "));
  return { name, state, city, zone, address, lat, lng };
}

export function toSiteView(site: SiteInfo): SiteView {
  return { ...site, address: site.address ?? "", lat: site.lat ?? null, lng: site.lng ?? null };
}

export function createSiteService(deps: SiteServiceDeps) {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => `site-${randomUUID().slice(0, 8)}`);

  function requireWriter(claims: Claims): void {
    if (!WRITE_ROLES.has(claims.role)) throw new ApiError(403, "Your role cannot change sites.");
  }

  async function list(claims: Claims): Promise<SiteView[]> {
    return (await store.listSites(claims)).map(toSiteView);
  }

  async function create(claims: Claims, body: unknown): Promise<SiteView> {
    requireWriter(claims);
    const input = parseSite(body);
    const site: SiteInfo = { id: newId(), tenantId: claims.tenantId, ...input };
    if (!(await store.insertSite(site))) throw new ApiError(409, "A site with this id already exists.");
    return toSiteView(site);
  }

  async function update(claims: Claims, siteId: string, body: unknown): Promise<SiteView> {
    requireWriter(claims);
    const patch = parseSite(body);
    const updated = await store.updateSite(claims.tenantId, siteId, patch, now());
    if (!updated) throw new ApiError(404, "Site not found.");
    return toSiteView(updated);
  }

  async function remove(claims: Claims, siteId: string): Promise<void> {
    requireWriter(claims);
    const known = (await store.listSites(claims)).some((site) => site.id === siteId);
    if (!known) throw new ApiError(404, "Site not found.");
    const [units, meters] = await Promise.all([
      store.listAcUnits(claims.tenantId, [siteId]),
      store.listMeters(claims.tenantId, [siteId]),
    ]);
    if (units.length > 0) {
      throw new ApiError(409, `This site still has ${units.length} AC unit(s). Remove them first.`);
    }
    if (meters.length > 0) {
      throw new ApiError(409, `This site still has ${meters.length} meter(s). Remove them first.`);
    }
    if (!(await store.deleteSite(claims.tenantId, siteId))) throw new ApiError(404, "Site not found.");
  }

  return { list, create, update, remove };
}

export type SiteService = ReturnType<typeof createSiteService>;
