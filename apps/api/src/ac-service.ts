import { acIsOnline, toAcStateView, type AcStateView } from "./ac-state.js";
import { ONLINE_WINDOW_MS } from "./insights.js";
import { ApiError } from "./meter-service.js";
import type { AcStore, InsightsStore, MeterStore } from "./ports.js";
import type { AcLocation, AcUnitRecord, Claims } from "./types.js";

const MAX_NAME_LENGTH = 60;
const MAX_LOCATION_LABEL_LENGTH = 120;
const WRITE_ROLES = new Set(["platform_admin", "company_admin"]);

/** What the API returns for one AC unit. */
export interface AcUnitView {
  id: string;
  name: string;
  siteId: string;
  siteName: string;
  gatewaySerial: string;
  nodeSerial: string;
  slaveAddress: number;
  location: AcLocation;
  online: boolean;
  lastSeenAt: string | null;
  state: AcStateView | null;
}

export type AcServiceStore = AcStore & Pick<InsightsStore, "listSites"> & Pick<MeterStore, "findGateway">;

export interface AcServiceDeps {
  store: AcServiceStore;
  now?: () => Date;
  onlineWindowMs?: number;
}

interface AcRegistration {
  name: string;
  siteId: string;
  GwySerNo: string;
  NodeSerNo: string;
  SlaveAddr: number;
  location: AcLocation;
}

type AcChange = Pick<AcRegistration, "name" | "location">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function parseName(value: unknown, errors: string[]): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (name.length < 1 || name.length > MAX_NAME_LENGTH) {
    errors.push(`name must be 1 to ${MAX_NAME_LENGTH} characters.`);
  }
  return name;
}

function parseLocation(value: unknown, errors: string[]): AcLocation {
  const empty: AcLocation = { label: "", lat: null, lng: null };
  if (!isRecord(value)) {
    errors.push("location is required: give a label and, optionally, latitude and longitude.");
    return empty;
  }
  const label = typeof value.label === "string" ? value.label.trim() : "";
  if (label.length < 1 || label.length > MAX_LOCATION_LABEL_LENGTH) {
    errors.push(`location label must be 1 to ${MAX_LOCATION_LABEL_LENGTH} characters.`);
  }
  const hasLat = value.lat !== undefined && value.lat !== null;
  const hasLng = value.lng !== undefined && value.lng !== null;
  if (hasLat !== hasLng) {
    errors.push("location latitude and longitude must be given together.");
    return { label, lat: null, lng: null };
  }
  if (!hasLat) return { label, lat: null, lng: null };
  const { lat, lng } = value;
  if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    errors.push("location latitude must be a number from -90 to 90.");
  }
  if (typeof lng !== "number" || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    errors.push("location longitude must be a number from -180 to 180.");
  }
  return { label, lat: lat as number, lng: lng as number };
}

function parseRegistration(body: unknown): AcRegistration {
  if (!isRecord(body)) throw new ApiError(400, "Request body must be an object.");
  const errors: string[] = [];
  const name = parseName(body.name, errors);
  if (!nonEmptyString(body.siteId)) errors.push("siteId is required.");
  if (!nonEmptyString(body.GwySerNo)) errors.push("GwySerNo is required.");
  if (!nonEmptyString(body.NodeSerNo)) errors.push("NodeSerNo is required.");
  const slave = body.SlaveAddr;
  if (typeof slave !== "number" || !Number.isInteger(slave) || slave < 1 || slave > 247) {
    errors.push("SlaveAddr must be an integer from 1 to 247.");
  }
  const location = parseLocation(body.location, errors);
  if (errors.length > 0) throw new ApiError(400, errors.join(" "));
  return {
    name,
    siteId: (body.siteId as string).trim(),
    GwySerNo: (body.GwySerNo as string).trim(),
    NodeSerNo: (body.NodeSerNo as string).trim(),
    SlaveAddr: slave as number,
    location,
  };
}

function parseChange(body: unknown): AcChange {
  if (!isRecord(body)) throw new ApiError(400, "Request body must be an object.");
  const errors: string[] = [];
  const name = parseName(body.name, errors);
  const location = parseLocation(body.location, errors);
  if (errors.length > 0) throw new ApiError(400, errors.join(" "));
  return { name, location };
}

export function acIdFor(GwySerNo: string, NodeSerNo: string, SlaveAddr: number): string {
  return `ac-${GwySerNo}-${NodeSerNo}-${SlaveAddr}`;
}

export function createAcService(deps: AcServiceDeps) {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());
  const windowMs = deps.onlineWindowMs ?? ONLINE_WINDOW_MS;

  function siteScope(claims: Claims): readonly string[] | null {
    return claims.role === "site_manager" || claims.role === "viewer" ? claims.siteIds : null;
  }

  function requireWriter(claims: Claims): void {
    if (!WRITE_ROLES.has(claims.role)) throw new ApiError(403, "Your role cannot change AC units.");
  }

  async function siteNames(claims: Claims): Promise<Map<string, string>> {
    return new Map((await store.listSites(claims)).map((site) => [site.id, site.name]));
  }

  function toView(unit: AcUnitRecord, names: ReadonlyMap<string, string>): AcUnitView {
    return {
      id: unit.acId,
      name: unit.name,
      siteId: unit.siteId,
      siteName: names.get(unit.siteId) ?? unit.siteId,
      gatewaySerial: unit.GwySerNo,
      nodeSerial: unit.NodeSerNo,
      slaveAddress: unit.SlaveAddr,
      location: unit.location,
      online: acIsOnline(unit, now(), windowMs),
      lastSeenAt: unit.lastSeenAt === null ? null : unit.lastSeenAt.toISOString(),
      state: toAcStateView(unit.state),
    };
  }

  async function findScoped(claims: Claims, acId: string): Promise<AcUnitRecord> {
    const unit = await store.getAcUnit(claims.tenantId, acId);
    const scope = siteScope(claims);
    if (!unit || (scope !== null && !scope.includes(unit.siteId))) {
      throw new ApiError(404, "AC unit not found.");
    }
    return unit;
  }

  async function list(claims: Claims): Promise<AcUnitView[]> {
    const [units, names] = await Promise.all([
      store.listAcUnits(claims.tenantId, siteScope(claims)),
      siteNames(claims),
    ]);
    return units.map((unit) => toView(unit, names));
  }

  async function get(claims: Claims, acId: string): Promise<AcUnitView> {
    const unit = await findScoped(claims, acId);
    return toView(unit, await siteNames(claims));
  }

  async function create(claims: Claims, body: unknown): Promise<AcUnitView> {
    requireWriter(claims);
    const input = parseRegistration(body);
    const names = await siteNames(claims);
    if (!names.has(input.siteId)) throw new ApiError(400, "That site was not found among your sites.");
    const gateway = await store.findGateway(claims.tenantId, input.GwySerNo);
    if (!gateway) throw new ApiError(400, "Gateway is not registered to your organisation.");
    if (gateway.siteId !== input.siteId) {
      throw new ApiError(400, `Gateway ${input.GwySerNo} belongs to a different site.`);
    }

    const existing = await store.findAcUnitBySlot(claims.tenantId, input.GwySerNo, input.NodeSerNo, input.SlaveAddr);
    if (existing?.enabled) {
      throw new ApiError(409, "An AC unit with this gateway, node and slave address is already registered.");
    }
    if (existing) {
      // A removed unit keeps its history; registering the slot again brings it back.
      const revived = await store.updateAcUnit(
        claims.tenantId,
        existing.acId,
        { name: input.name, location: input.location, siteId: input.siteId, enabled: true },
        now(),
      );
      if (!revived) throw new ApiError(409, "The AC unit could not be re-activated.");
      return toView(revived, names);
    }

    const at = now();
    const unit: AcUnitRecord = {
      acId: acIdFor(input.GwySerNo, input.NodeSerNo, input.SlaveAddr),
      tenantId: claims.tenantId,
      siteId: input.siteId,
      name: input.name,
      GwySerNo: input.GwySerNo,
      NodeSerNo: input.NodeSerNo,
      SlaveAddr: input.SlaveAddr,
      location: input.location,
      enabled: true,
      state: null,
      lastSeenAt: null,
      createdAt: at,
      updatedAt: at,
    };
    if (!(await store.insertAcUnit(unit))) {
      throw new ApiError(409, "An AC unit with this gateway, node and slave address is already registered.");
    }
    return toView(unit, names);
  }

  async function update(claims: Claims, acId: string, body: unknown): Promise<AcUnitView> {
    requireWriter(claims);
    const change = parseChange(body);
    await findScoped(claims, acId);
    const updated = await store.updateAcUnit(claims.tenantId, acId, change, now());
    if (!updated) throw new ApiError(404, "AC unit not found.");
    return toView(updated, await siteNames(claims));
  }

  async function remove(claims: Claims, acId: string): Promise<void> {
    requireWriter(claims);
    await findScoped(claims, acId);
    await store.updateAcUnit(claims.tenantId, acId, { enabled: false }, now());
  }

  return { list, get, create, update, remove };
}

export type AcService = ReturnType<typeof createAcService>;
