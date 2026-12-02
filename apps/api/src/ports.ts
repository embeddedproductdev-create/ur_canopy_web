import type {
  AcUnitRecord,
  AlertListQuery,
  AlertRecord,
  Claims,
  CommandRecord,
  CommandStatus,
  FilterCleaningRecord,
  MeterRecord,
} from "./types.js";

export interface GatewayRecord {
  tenantId: string;
  siteId: string;
  GwySerNo: string;
}

export type NewCommand = Omit<CommandRecord, "commandId">;

export interface MeterStore {
  listAlerts(claims: Claims, query: AlertListQuery): Promise<AlertRecord[]>;
  countOpenAlerts(claims: Claims): Promise<number>;
  findGateway(tenantId: string, GwySerNo: string): Promise<GatewayRecord | null>;
  nodeOwnedByOtherTenant(tenantId: string, NodeSerNo: string): Promise<boolean>;
  listMeters(tenantId: string, siteIds: readonly string[] | null): Promise<MeterRecord[]>;
  getMeter(tenantId: string, meterId: string): Promise<MeterRecord | null>;
  findMeterBySlot(
    tenantId: string,
    GwySerNo: string,
    NodeSerNo: string,
    SlaveAddr: number,
  ): Promise<MeterRecord | null>;
  /** Enabled meters configured on one RS485 node (physical bus), across all slave addresses. */
  countActiveMetersOnNode(GwySerNo: string, NodeSerNo: string): Promise<number>;
  findNodeElementAddr(
    tenantId: string,
    GwySerNo: string,
    NodeSerNo: string,
  ): Promise<number | null>;
  listCommands(tenantId: string, meterId: string): Promise<CommandRecord[]>;
  /** Allocates the next MsgSeqNo (0-65535, wrapping) for the node. */
  nextMsgSeqNo(GwySerNo: string, NodeSerNo: string): Promise<number>;
  /** Inserts a pending command; null when another command for the slot is still pending. */
  insertPendingCommand(command: NewCommand): Promise<CommandRecord | null>;
  getCommand(commandId: string): Promise<CommandRecord | null>;
  /** Moves a command out of pending, only if it is still pending. */
  closePendingCommand(
    commandId: string,
    status: Extract<CommandStatus, "failed" | "timeout">,
    fields?: { errorMsg?: string },
  ): Promise<boolean>;
  /** Applies the meter change of an acknowledged command. */
  applyAcknowledged(command: CommandRecord, siteName?: string): Promise<MeterRecord>;
}

export interface SiteInfo {
  id: string;
  tenantId: string;
  name: string;
  state: string;
  city: string;
  zone: string;
  /** Street address the map searches. Sites seeded before addresses existed have none. */
  address?: string;
  lat?: number | null;
  lng?: number | null;
}

/** Fields an administrator may change on a site. */
export type SitePatch = Pick<SiteInfo, "name" | "state" | "city" | "zone" | "address" | "lat" | "lng">;

export interface SiteStore {
  /** False when the site id already exists for the company. */
  insertSite(site: SiteInfo): Promise<boolean>;
  /** Null when the site does not exist. */
  updateSite(tenantId: string, siteId: string, patch: SitePatch, at: Date): Promise<SiteInfo | null>;
  /** False when the site does not exist. */
  deleteSite(tenantId: string, siteId: string): Promise<boolean>;
}

export interface MeterStatusInfo {
  meterId: string;
  siteId: string;
  status: "online" | "communication_lost";
  lastCommunicationAt: Date;
}

export type EnergyGrain = "hour" | "day" | "month";

export interface EnergyBucketQuery {
  tenantId: string;
  siteIds: readonly string[];
  from: Date;
  /** Exclusive. */
  to: Date;
  grain: EnergyGrain;
  timeZone: string;
}

/**
 * First and last cumulative `active_energy` reading of one meter inside one calendar bucket.
 * Bucket keys: hour `YYYY-MM-DDTHH`, day `YYYY-MM-DD`, month `YYYY-MM`, in the query time zone.
 */
export interface EnergyBucket {
  meterId: string;
  siteId: string;
  bucket: string;
  first: number;
  last: number;
}

/** The newest reading a meter sent: its electrical values (voltage_L1, total_power_factor, frequency, ...). */
export interface MeterLatestValues {
  meterId: string;
  siteId: string;
  receivedAt: Date;
  values: Record<string, number | null>;
}

export interface AcTemperatureQuery {
  tenantId: string;
  siteIds: readonly string[];
  from: Date;
  /** Exclusive. */
  to: Date;
  timeZone: string;
}

/** Average temperatures reported by the ACs in one calendar day (`YYYY-MM-DD`, in the query time zone). */
export interface AcTemperatureDay {
  bucket: string;
  set: number | null;
  room: number | null;
}

/** Fields an administrator may change on a registered AC unit. */
export type AcUnitPatch = Partial<Pick<AcUnitRecord, "name" | "location" | "details" | "enabled" | "siteId">>;

/**
 * One entry of the Serial No dropdown: a provisioned IR AC node (NodeType 0) that no enabled AC uses yet, or an
 * RS485 node (NodeType 1), which stays on offer because several devices share it, told apart by slave address.
 */
export interface AcNodeOption {
  GwySerNo: string;
  /** Null for "the gateway itself": an AC with no node serial. */
  NodeSerNo: string | null;
  ElementAddr: number | null;
  NodeType: 0 | 1;
  siteId: string;
}

/** One report of an AC unit from its history (collection `ac_state_events`). */
export interface AcHistorySample {
  receivedAt: Date;
  state: Record<string, unknown>;
}

export interface AcHistoryQuery {
  tenantId: string;
  acId: string;
  from: Date;
  /** Exclusive. */
  to: Date;
}

export interface AcStore {
  /** The reports of one AC unit in a time range, oldest first. */
  acHistory(query: AcHistoryQuery): Promise<AcHistorySample[]>;
  /** Provisioned IR AC nodes not used by an enabled AC, and RS485 nodes, of the company; by gateway then node serial. */
  listAvailableAcNodes(tenantId: string, siteIds: readonly string[] | null): Promise<AcNodeOption[]>;
  /** Enabled units of a company, oldest first. `siteIds` null means every site. */
  listAcUnits(tenantId: string, siteIds: readonly string[] | null): Promise<AcUnitRecord[]>;
  /** An enabled unit by id. */
  getAcUnit(tenantId: string, acId: string): Promise<AcUnitRecord | null>;
  /** A unit by its device slot, whether or not it was removed (so it can be re-activated). */
  findAcUnitBySlot(tenantId: string, GwySerNo: string, NodeSerNo: string | null, SlaveAddr: number): Promise<AcUnitRecord | null>;
  /** The gateways of a company (those of the given sites when `siteIds` is not null), by serial. */
  listGateways(tenantId: string, siteIds: readonly string[] | null): Promise<GatewayRecord[]>;
  /** False when the unit's id or device slot already exists. */
  insertAcUnit(unit: AcUnitRecord): Promise<boolean>;
  /** Null when the unit does not exist. */
  updateAcUnit(tenantId: string, acId: string, patch: AcUnitPatch, at: Date): Promise<AcUnitRecord | null>;
  /** Adds one cleaning to the history of an AC. */
  insertFilterCleaning(record: FilterCleaningRecord): Promise<void>;
  /** The recorded cleanings of an AC, newest cleaning first. */
  listFilterCleanings(tenantId: string, acId: string): Promise<FilterCleaningRecord[]>;
}

/** What the alert engine needs to write: alerts and the mark on a failed command that it has been alerted. */
export interface AlertStore {
  /** Every company that has a site. */
  listTenantIds(): Promise<string[]>;
  insertAlert(alert: AlertRecord): Promise<void>;
  /** Null when the alert does not exist in the scope (`siteIds` null means every site). */
  setAlertStatus(
    tenantId: string,
    siteIds: readonly string[] | null,
    alertId: string,
    status: "acknowledged" | "resolved",
    at: Date,
  ): Promise<AlertRecord | null>;
  /** Failed or timed-out commands no alert was raised for yet. */
  listUnalertedFailedCommands(tenantId: string): Promise<CommandRecord[]>;
  markCommandAlerted(commandId: string, alertId: string): Promise<void>;
}

/** Read model behind the dashboard and analytics endpoints. */
export interface InsightsStore {
  /** Enabled AC units the caller may see (the same scope as `listSites`). */
  listAcUnits(tenantId: string, siteIds: readonly string[] | null): Promise<AcUnitRecord[]>;
  /** Sites the caller may see: the whole tenant for admins, only `claims.siteIds` otherwise. */
  listSites(claims: Claims): Promise<SiteInfo[]>;
  listMeters(tenantId: string, siteIds: readonly string[] | null): Promise<MeterRecord[]>;
  listMeterStatuses(tenantId: string, siteIds: readonly string[]): Promise<MeterStatusInfo[]>;
  energyBuckets(query: EnergyBucketQuery): Promise<EnergyBucket[]>;
  /** The newest reading of every meter at the given sites. */
  latestMeterValues(tenantId: string, siteIds: readonly string[]): Promise<MeterLatestValues[]>;
  /** Daily average set and room temperature from the AC report history, oldest day first. */
  acTemperatureByDay(query: AcTemperatureQuery): Promise<AcTemperatureDay[]>;
  listAlerts(claims: Claims, query: AlertListQuery): Promise<AlertRecord[]>;
}

export interface CommandWatcher {
  /** Resolves with the command once it leaves pending; null when the wait times out. */
  waitForResolution(commandId: string, timeoutMs: number): Promise<CommandRecord | null>;
}

export interface CommandBus {
  publish(topic: string, payload: string): Promise<void>;
}
