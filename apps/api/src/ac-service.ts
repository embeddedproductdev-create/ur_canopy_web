import { appSettings } from "@energy/contracts";
import { AC_ONLINE_WINDOW_MS, acIsOnline, toAcStateView, type AcStateView } from "./ac-state.js";
import { ApiError } from "./meter-service.js";
import type { AcStore, InsightsStore, MeterStore } from "./ports.js";
import { AC_TYPES, NO_AC_DETAILS, type AcDetails, type AcLocation, type AcUnitRecord, type Claims } from "./types.js";

const MAX_NAME_LENGTH = 60;
const MAX_LOCATION_LABEL_LENGTH = 120;
const WRITE_ROLES = new Set(["platform_admin", "company_admin"]);
const DEFAULT_SLAVE_ADDR = 1;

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
  details: AcDetails;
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
  /** Real AC packets carry no slave address, so it is optional and stored as 1 when left out. */
  SlaveAddr: number;
  location: AcLocation;
  details: AcDetails | undefined;
}

type AcChange = Pick<AcRegistration, "name" | "location" | "details">;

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

/** Limits of the hazard temperatures an administrator may set (alerts.hazardTemperatureMinC/MaxC). */
export const HAZARD_MIN = appSettings().alerts.hazardTemperatureMinC;
export const HAZARD_MAX = appSettings().alerts.hazardTemperatureMaxC;

function optionalText(record: Record<string, unknown>, field: string, max: number, errors: string[]): string | null {
  const value = record[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > max) {
    errors.push(`${field} must be text of up to ${max} characters.`);
    return null;
  }
  return value.trim();
}

function optionalNumber(record: Record<string, unknown>, field: string, min: number, max: number, errors: string[]): number | null {
  const value = record[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    errors.push(`${field} must be a number from ${min} to ${max}.`);
    return null;
  }
  return value;
}

/** Undefined when no details were sent, so an update leaves the stored ones alone. */
function parseDetails(value: unknown, today: Date, errors: string[]): AcDetails | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) {
    errors.push("details must be an object.");
    return undefined;
  }
  const make = optionalText(value, "make", 60, errors);
  const deviceType = optionalText(value, "deviceType", 60, errors);
  let type: AcDetails["type"] = null;
  if (value.type !== undefined && value.type !== null && value.type !== "") {
    if (AC_TYPES.includes(value.type as (typeof AC_TYPES)[number])) type = value.type as (typeof AC_TYPES)[number];
    else errors.push(`type must be one of ${AC_TYPES.join(", ")}.`);
  }
  const tonnage = optionalNumber(value, "tonnage", 0.1, 100, errors);
  const hazardMinTemp = optionalNumber(value, "hazardMinTemp", HAZARD_MIN, HAZARD_MAX, errors);
  const hazardMaxTemp = optionalNumber(value, "hazardMaxTemp", HAZARD_MIN, HAZARD_MAX, errors);
  if (hazardMinTemp !== null && hazardMaxTemp !== null && hazardMinTemp >= hazardMaxTemp) {
    errors.push("hazard minimum temperature must be below the maximum.");
  }
  let tempLock = false;
  if (value.tempLock !== undefined && value.tempLock !== null) {
    if (typeof value.tempLock === "boolean") tempLock = value.tempLock;
    else errors.push("tempLock must be true or false.");
  }
  let filterCleaningDate: string | null = null;
  const date = value.filterCleaningDate;
  if (date !== undefined && date !== null && date !== "") {
    const parsed = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
    const valid = parsed !== null && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date as string);
    if (!valid) errors.push("filterCleaningDate must be a date in YYYY-MM-DD format.");
    else if ((date as string) > today.toISOString().slice(0, 10)) errors.push("filterCleaningDate cannot be in the future.");
    else filterCleaningDate = date as string;
  }
  return { make, type, tonnage, deviceType, hazardMinTemp, hazardMaxTemp, tempLock, filterCleaningDate };
}

function parseRegistration(body: unknown, today: Date): AcRegistration {
  if (!isRecord(body)) throw new ApiError(400, "Request body must be an object.");
  const errors: string[] = [];
  const name = parseName(body.name, errors);
  if (!nonEmptyString(body.siteId)) errors.push("siteId is required.");
  if (!nonEmptyString(body.GwySerNo)) errors.push("GwySerNo is required.");
  if (!nonEmptyString(body.NodeSerNo)) errors.push("NodeSerNo is required.");
  const slave = body.SlaveAddr === undefined || body.SlaveAddr === null ? DEFAULT_SLAVE_ADDR : body.SlaveAddr;
  if (typeof slave !== "number" || !Number.isInteger(slave) || slave < 1 || slave > 247) {
    errors.push("SlaveAddr must be an integer from 1 to 247.");
  }
  const location = parseLocation(body.location, errors);
  const details = parseDetails(body.details, today, errors);
  if (errors.length > 0) throw new ApiError(400, errors.join(" "));
  return {
    name,
    siteId: (body.siteId as string).trim(),
    GwySerNo: (body.GwySerNo as string).trim(),
    NodeSerNo: (body.NodeSerNo as string).trim(),
    SlaveAddr: slave as number,
    location,
    details,
  };
}

function parseChange(body: unknown, today: Date): AcChange {
  if (!isRecord(body)) throw new ApiError(400, "Request body must be an object.");
  const errors: string[] = [];
  const name = parseName(body.name, errors);
  const location = parseLocation(body.location, errors);
  const details = parseDetails(body.details, today, errors);
  if (errors.length > 0) throw new ApiError(400, errors.join(" "));
  return { name, location, details };
}

export function acIdFor(GwySerNo: string, NodeSerNo: string, SlaveAddr: number): string {
  return `ac-${GwySerNo}-${NodeSerNo}-${SlaveAddr}`;
}

export function createAcService(deps: AcServiceDeps) {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());
  const windowMs = deps.onlineWindowMs ?? AC_ONLINE_WINDOW_MS;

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
      details: { ...NO_AC_DETAILS, ...unit.details },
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

  /** The Serial No dropdown: provisioned AC nodes no enabled AC uses yet. */
  async function availableNodes(claims: Claims) {
    requireWriter(claims);
    const [nodes, names] = await Promise.all([store.listAvailableAcNodes(claims.tenantId, siteScope(claims)), siteNames(claims)]);
    return nodes.map((node) => ({ ...node, siteName: names.get(node.siteId) ?? node.siteId }));
  }

  async function create(claims: Claims, body: unknown): Promise<AcUnitView> {
    requireWriter(claims);
    const input = parseRegistration(body, now());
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
        { name: input.name, location: input.location, siteId: input.siteId, enabled: true, ...(input.details ? { details: input.details } : {}) },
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
      ...(input.details ? { details: input.details } : {}),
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
    const change = parseChange(body, now());
    await findScoped(claims, acId);
    const { details, ...fields } = change;
    const updated = await store.updateAcUnit(claims.tenantId, acId, { ...fields, ...(details ? { details } : {}) }, now());
    if (!updated) throw new ApiError(404, "AC unit not found.");
    return toView(updated, await siteNames(claims));
  }

  async function remove(claims: Claims, acId: string): Promise<void> {
    requireWriter(claims);
    await findScoped(claims, acId);
    await store.updateAcUnit(claims.tenantId, acId, { enabled: false }, now());
  }

  return { list, get, create, update, remove, availableNodes };
}

export type AcService = ReturnType<typeof createAcService>;
