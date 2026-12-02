import { METER_PARAMETER, type MeterCommandAcknowledgement } from "@energy/contracts";
import {
  matchesPendingMeterCommand,
  meterCommandAcknowledgementUpdate,
  type PendingMeterCommand,
} from "../../ingest/src/command-ack.js";
import { energyBucketKey } from "./insights.js";
import { applyAcknowledgedToMeter } from "./meter-outcome.js";
import type {
  AcStore,
  AcTemperatureDay,
  AcTemperatureQuery,
  AcUnitPatch,
  CommandWatcher,
  AcHistoryQuery,
  AcHistorySample,
  AcNodeOption,
  EnergyBucket,
  EnergyBucketQuery,
  GatewayRecord,
  InsightsStore,
  MeterLatestValues,
  MeterStatusInfo,
  MeterStore,
  NewCommand,
  SiteInfo,
  SitePatch,
  SiteStore,
  AlertStore,
} from "./ports.js";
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
import { nextMsgSeqNo } from "./validation.js";

type Waiter = (command: CommandRecord) => void;

/** In-memory MeterStore and CommandWatcher used by tests. */
interface MemoryReading {
  tenantId: string;
  siteId: string;
  meterId: string;
  receivedAt: Date;
  values: Record<string, number | null>;
}

interface MemoryAcTemperature {
  tenantId: string;
  siteId: string;
  receivedAt: Date;
  set: number | null;
  room: number | null;
}

export class MemoryMeterStore implements MeterStore, CommandWatcher, InsightsStore, AcStore, SiteStore, AlertStore {
  readonly acUnits = new Map<string, AcUnitRecord>();
  private readonly sites: SiteInfo[] = [];
  private readonly statuses: Array<MeterStatusInfo & { tenantId: string }> = [];
  private readonly readings: MemoryReading[] = [];
  private readonly acTemperatures: MemoryAcTemperature[] = [];
  readonly meters = new Map<string, MeterRecord>();
  readonly commands = new Map<string, CommandRecord>();
  readonly alerts: AlertRecord[] = [];
  private readonly gateways: GatewayRecord[] = [];
  private readonly sequences = new Map<string, number>();
  private readonly nodeElementAddresses = new Map<string, number>();
  private readonly waiters = new Map<string, Waiter[]>();
  private counter = 0;

  seedGateway(gateway: GatewayRecord): void {
    this.gateways.push(gateway);
  }

  seedMeter(meter: Omit<MeterRecord, "updatedAt"> & { updatedAt?: Date }): MeterRecord {
    const record: MeterRecord = { updatedAt: new Date(0), ...meter };
    this.meters.set(record.meterId, record);
    if (record.ElementAddr !== undefined) {
      this.seedNode(record.GwySerNo, record.NodeSerNo, record.ElementAddr);
    }
    return record;
  }

  seedNode(GwySerNo: string, NodeSerNo: string, ElementAddr: number): void {
    this.nodeElementAddresses.set(`${GwySerNo}|${NodeSerNo}`, ElementAddr);
  }

  seedAlert(alert: AlertRecord): void {
    this.alerts.push(alert);
  }

  async listTenantIds(): Promise<string[]> {
    return [...new Set(this.sites.map((site) => site.tenantId))];
  }

  async insertAlert(alert: AlertRecord): Promise<void> {
    this.alerts.push(alert);
  }

  async setAlertStatus(
    tenantId: string,
    siteIds: readonly string[] | null,
    alertId: string,
    status: "acknowledged" | "resolved",
    at: Date,
  ): Promise<AlertRecord | null> {
    const alert = this.alerts.find(
      (entry) => entry.id === alertId && entry.tenantId === tenantId && (siteIds === null || siteIds.includes(entry.siteId)),
    );
    if (alert === undefined) return null;
    alert.status = status;
    if (status === "acknowledged") alert.acknowledgedAt = at;
    else alert.resolvedAt = at;
    return alert;
  }

  async listUnalertedFailedCommands(tenantId: string): Promise<CommandRecord[]> {
    return [...this.commands.values()].filter(
      (command) => command.tenantId === tenantId && (command.status === "failed" || command.status === "timeout") && command.alertId === undefined,
    );
  }

  async markCommandAlerted(commandId: string, alertId: string): Promise<void> {
    const command = this.commands.get(commandId);
    if (command !== undefined) command.alertId = alertId;
  }

  seedSite(site: SiteInfo): void {
    this.sites.push(site);
  }

  seedMeterStatus(status: MeterStatusInfo & { tenantId: string }): void {
    this.statuses.push(status);
  }

  async latestMeterValues(tenantId: string, siteIds: readonly string[]): Promise<MeterLatestValues[]> {
    const newest = new Map<string, MemoryReading>();
    for (const reading of this.readings) {
      if (reading.tenantId !== tenantId || !siteIds.includes(reading.siteId)) continue;
      const current = newest.get(reading.meterId);
      if (current === undefined || reading.receivedAt >= current.receivedAt) newest.set(reading.meterId, reading);
    }
    return [...newest.values()].map(({ meterId, siteId, receivedAt, values }) => ({ meterId, siteId, receivedAt, values }));
  }

  seedAcTemperature(sample: MemoryAcTemperature): void {
    this.acTemperatures.push(sample);
  }

  async acTemperatureByDay(query: AcTemperatureQuery): Promise<AcTemperatureDay[]> {
    const days = new Map<string, { set: number[]; room: number[] }>();
    for (const sample of this.acTemperatures) {
      if (
        sample.tenantId !== query.tenantId ||
        !query.siteIds.includes(sample.siteId) ||
        sample.receivedAt < query.from ||
        sample.receivedAt >= query.to
      ) {
        continue;
      }
      const bucket = energyBucketKey(sample.receivedAt, "day", query.timeZone);
      const day = days.get(bucket) ?? { set: [], room: [] };
      if (sample.set !== null) day.set.push(sample.set);
      if (sample.room !== null) day.room.push(sample.room);
      days.set(bucket, day);
    }
    const average = (values: number[]) => (values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length);
    return [...days.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([bucket, day]) => ({ bucket, set: average(day.set), room: average(day.room) }));
  }

  seedReading(reading: MemoryReading): void {
    this.readings.push(reading);
  }

  async listSites(claims: Claims): Promise<SiteInfo[]> {
    return this.sites.filter((site) => this.canViewSite(claims, site.tenantId, site.id));
  }

  async insertSite(site: SiteInfo): Promise<boolean> {
    if (this.sites.some((entry) => entry.tenantId === site.tenantId && entry.id === site.id)) return false;
    this.sites.push(site);
    return true;
  }

  async updateSite(tenantId: string, siteId: string, patch: SitePatch, _at: Date): Promise<SiteInfo | null> {
    const index = this.sites.findIndex((entry) => entry.tenantId === tenantId && entry.id === siteId);
    const current = this.sites[index];
    if (current === undefined) return null;
    const updated = { ...current, ...patch };
    this.sites[index] = updated;
    return updated;
  }

  async deleteSite(tenantId: string, siteId: string): Promise<boolean> {
    const index = this.sites.findIndex((entry) => entry.tenantId === tenantId && entry.id === siteId);
    if (index < 0) return false;
    this.sites.splice(index, 1);
    return true;
  }

  private readonly acNodes: Array<AcNodeOption & { tenantId: string; provisioned: boolean }> = [];

  /** Stands in for a node the ingest service stored from its provisioning packet. */
  seedAcNode(node: AcNodeOption & { tenantId: string; provisioned: boolean }): void {
    this.acNodes.push(node);
  }

  async listAvailableAcNodes(tenantId: string, siteIds: readonly string[] | null): Promise<AcNodeOption[]> {
    const used = new Set(
      [...this.acUnits.values()]
        .filter((unit) => unit.tenantId === tenantId && unit.enabled)
        .map((unit) => `${unit.GwySerNo}|${unit.NodeSerNo ?? ""}`),
    );
    return this.acNodes
      .filter((node) => node.tenantId === tenantId && node.provisioned)
      .filter((node) => siteIds === null || siteIds.includes(node.siteId))
      .filter((node) => node.NodeType === 1 || !used.has(`${node.GwySerNo}|${node.NodeSerNo}`))
      .map(({ GwySerNo, NodeSerNo, ElementAddr, NodeType, siteId }) => ({ GwySerNo, NodeSerNo, ElementAddr, NodeType, siteId }))
      .sort((a, b) => a.GwySerNo.localeCompare(b.GwySerNo) || (a.NodeSerNo ?? "").localeCompare(b.NodeSerNo ?? ""));
  }

  private readonly acEvents: Array<{ tenantId: string; acId: string; receivedAt: Date; state: Record<string, unknown> }> = [];

  /** Stands in for a report ingest stored in the AC history. */
  seedAcEvent(event: { tenantId: string; acId: string; receivedAt: Date; state: Record<string, unknown> }): void {
    this.acEvents.push(event);
  }

  async acHistory(query: AcHistoryQuery): Promise<AcHistorySample[]> {
    return this.acEvents
      .filter((event) => event.tenantId === query.tenantId && event.acId === query.acId)
      .filter((event) => event.receivedAt >= query.from && event.receivedAt < query.to)
      .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
      .map(({ receivedAt, state }) => ({ receivedAt, state }));
  }

  seedAcUnit(unit: AcUnitRecord): void {
    this.acUnits.set(unit.acId, unit);
  }

  /** Stands in for ingest: the state an AC unit just reported. */
  recordAcState(tenantId: string, acId: string, state: Record<string, unknown>, at: Date): void {
    const unit = this.acUnits.get(acId);
    if (unit?.tenantId === tenantId) this.acUnits.set(acId, { ...unit, state, lastSeenAt: at });
  }

  async listAcUnits(tenantId: string, siteIds: readonly string[] | null): Promise<AcUnitRecord[]> {
    return [...this.acUnits.values()]
      .filter((unit) => unit.tenantId === tenantId && unit.enabled)
      .filter((unit) => siteIds === null || siteIds.includes(unit.siteId))
      .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime());
  }

  async getAcUnit(tenantId: string, acId: string): Promise<AcUnitRecord | null> {
    const unit = this.acUnits.get(acId);
    return unit && unit.tenantId === tenantId && unit.enabled ? unit : null;
  }

  async findAcUnitBySlot(
    tenantId: string,
    GwySerNo: string,
    NodeSerNo: string | null,
    SlaveAddr: number,
  ): Promise<AcUnitRecord | null> {
    return (
      [...this.acUnits.values()].find(
        (unit) =>
          unit.tenantId === tenantId &&
          unit.GwySerNo === GwySerNo &&
          (unit.NodeSerNo ?? null) === NodeSerNo &&
          unit.SlaveAddr === SlaveAddr,
      ) ?? null
    );
  }

  async insertAcUnit(unit: AcUnitRecord): Promise<boolean> {
    if (this.acUnits.has(unit.acId)) return false;
    this.acUnits.set(unit.acId, unit);
    return true;
  }

  async updateAcUnit(tenantId: string, acId: string, patch: AcUnitPatch, at: Date): Promise<AcUnitRecord | null> {
    const unit = this.acUnits.get(acId);
    if (!unit || unit.tenantId !== tenantId) return null;
    const updated = { ...unit, ...patch, updatedAt: at };
    this.acUnits.set(acId, updated);
    return updated;
  }

  readonly filterCleanings: FilterCleaningRecord[] = [];

  async insertFilterCleaning(record: FilterCleaningRecord): Promise<void> {
    this.filterCleanings.push(record);
  }

  async listFilterCleanings(tenantId: string, acId: string): Promise<FilterCleaningRecord[]> {
    return this.filterCleanings
      .filter((record) => record.tenantId === tenantId && record.acId === acId)
      .sort((left, right) => right.cleanedOn.localeCompare(left.cleanedOn) || right.createdAt.getTime() - left.createdAt.getTime());
  }

  async listMeterStatuses(tenantId: string, siteIds: readonly string[]): Promise<MeterStatusInfo[]> {
    return this.statuses
      .filter((status) => status.tenantId === tenantId && siteIds.includes(status.siteId))
      .map(({ tenantId: _tenantId, ...status }) => status);
  }

  async energyBuckets(query: EnergyBucketQuery): Promise<EnergyBucket[]> {
    const buckets = new Map<string, EnergyBucket>();
    const inRange = this.readings
      .filter(
        (reading) =>
          reading.tenantId === query.tenantId &&
          query.siteIds.includes(reading.siteId) &&
          reading.receivedAt >= query.from &&
          reading.receivedAt < query.to &&
          typeof reading.values[METER_PARAMETER.energy] === "number",
      )
      .sort((left, right) => left.receivedAt.getTime() - right.receivedAt.getTime());
    for (const reading of inRange) {
      const bucket = energyBucketKey(reading.receivedAt, query.grain, query.timeZone);
      const key = `${reading.meterId}|${bucket}`;
      const value = reading.values[METER_PARAMETER.energy] as number;
      const existing = buckets.get(key);
      if (existing) existing.last = value;
      else buckets.set(key, { meterId: reading.meterId, siteId: reading.siteId, bucket, first: value, last: value });
    }
    return [...buckets.values()];
  }

  async listAlerts(claims: Claims, query: AlertListQuery): Promise<AlertRecord[]> {
    const term = query.search.trim().toLocaleLowerCase();
    const alerts = this.alerts
      .filter((alert) => this.canViewSite(claims, alert.tenantId, alert.siteId))
      .filter((alert) => query.status === "all" || alert.status === query.status)
      .filter((alert) => {
        if (term.length === 0) return true;
        return [
          alert.id,
          alert.siteName,
          alert.deviceName,
          alert.deviceType,
          alert.category,
          alert.message,
        ].some((value) => value.toLocaleLowerCase().includes(term));
      })
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
    return query.limit === undefined ? alerts : alerts.slice(0, query.limit);
  }

  async countOpenAlerts(claims: Claims): Promise<number> {
    return this.alerts.filter(
      (alert) =>
        alert.status === "open" &&
        this.canViewSite(claims, alert.tenantId, alert.siteId),
    ).length;
  }

  async listGateways(tenantId: string, siteIds: readonly string[] | null): Promise<GatewayRecord[]> {
    return this.gateways
      .filter((g) => g.tenantId === tenantId && (siteIds === null || siteIds.includes(g.siteId)))
      .sort((left, right) => left.GwySerNo.localeCompare(right.GwySerNo));
  }

  async findGateway(tenantId: string, GwySerNo: string): Promise<GatewayRecord | null> {
    return this.gateways.find((g) => g.tenantId === tenantId && g.GwySerNo === GwySerNo) ?? null;
  }

  async nodeOwnedByOtherTenant(tenantId: string, NodeSerNo: string): Promise<boolean> {
    return [...this.meters.values()].some((m) => m.NodeSerNo === NodeSerNo && m.tenantId !== tenantId);
  }

  async listMeters(tenantId: string, siteIds: readonly string[] | null): Promise<MeterRecord[]> {
    return [...this.meters.values()].filter(
      (m) => m.tenantId === tenantId && (siteIds === null || siteIds.includes(m.siteId)),
    );
  }

  async getMeter(tenantId: string, meterId: string): Promise<MeterRecord | null> {
    const meter = this.meters.get(meterId);
    return meter && meter.tenantId === tenantId ? meter : null;
  }

  async countActiveMetersOnNode(GwySerNo: string, NodeSerNo: string): Promise<number> {
    return [...this.meters.values()].filter(
      (m) => m.GwySerNo === GwySerNo && m.NodeSerNo === NodeSerNo && m.enabled !== false,
    ).length;
  }

  async findMeterBySlot(
    tenantId: string,
    GwySerNo: string,
    NodeSerNo: string,
    SlaveAddr: number,
  ): Promise<MeterRecord | null> {
    return (
      [...this.meters.values()].find(
        (m) =>
          m.tenantId === tenantId &&
          m.GwySerNo === GwySerNo &&
          m.NodeSerNo === NodeSerNo &&
          m.SlaveAddr === SlaveAddr,
      ) ?? null
    );
  }

  async findNodeElementAddr(
    _tenantId: string,
    GwySerNo: string,
    NodeSerNo: string,
  ): Promise<number | null> {
    return this.nodeElementAddresses.get(`${GwySerNo}|${NodeSerNo}`) ?? null;
  }

  async listCommands(tenantId: string, meterId: string): Promise<CommandRecord[]> {
    return [...this.commands.values()]
      .filter((c) => c.tenantId === tenantId && c.meterId === meterId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.MsgSeqNo - a.MsgSeqNo);
  }

  async nextMsgSeqNo(GwySerNo: string, NodeSerNo: string): Promise<number> {
    const key = `${GwySerNo}|${NodeSerNo}`;
    const next = nextMsgSeqNo(this.sequences.get(key));
    this.sequences.set(key, next);
    return next;
  }

  async insertPendingCommand(command: NewCommand): Promise<CommandRecord | null> {
    const conflict = [...this.commands.values()].some(
      (c) =>
        c.status === "pending" &&
        c.GwySerNo === command.GwySerNo &&
        c.NodeSerNo === command.NodeSerNo &&
        c.SlaveAddr === command.SlaveAddr,
    );
    if (conflict) return null;
    this.counter += 1;
    const record: CommandRecord = { ...command, commandId: `cmd-${this.counter}` };
    this.commands.set(record.commandId, record);
    return record;
  }

  async getCommand(commandId: string): Promise<CommandRecord | null> {
    return this.commands.get(commandId) ?? null;
  }

  async closePendingCommand(
    commandId: string,
    status: Extract<CommandStatus, "failed" | "timeout">,
    fields: { errorMsg?: string } = {},
  ): Promise<boolean> {
    const command = this.commands.get(commandId);
    if (!command || command.status !== "pending") return false;
    Object.assign(command, { status, ...fields });
    this.notify(command);
    return true;
  }

  async applyAcknowledged(command: CommandRecord, siteName?: string): Promise<MeterRecord> {
    const record = applyAcknowledgedToMeter(this.meters.get(command.meterId), command, siteName);
    this.meters.set(record.meterId, record);
    return record;
  }

  /** Mimics the ingest worker: match a 160 ack (or gateway-side 151 error) to a pending command. */
  applyAck(ack: MeterCommandAcknowledgement): boolean {
    const command = [...this.commands.values()].find((c) =>
      matchesPendingMeterCommand(c as unknown as PendingMeterCommand, ack),
    );
    if (!command) return false;
    Object.assign(command, meterCommandAcknowledgementUpdate(ack, new Date()));
    this.notify(command);
    return true;
  }

  waitForResolution(commandId: string, timeoutMs: number): Promise<CommandRecord | null> {
    const current = this.commands.get(commandId);
    if (current && current.status !== "pending") return Promise.resolve(current);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.removeWaiter(commandId, waiter);
        resolve(null);
      }, timeoutMs);
      const waiter: Waiter = (command) => {
        clearTimeout(timer);
        resolve(command);
      };
      this.waiters.set(commandId, [...(this.waiters.get(commandId) ?? []), waiter]);
    });
  }

  private notify(command: CommandRecord): void {
    const waiting = this.waiters.get(command.commandId) ?? [];
    this.waiters.delete(command.commandId);
    for (const waiter of waiting) waiter(command);
  }

  private removeWaiter(commandId: string, waiter: Waiter): void {
    this.waiters.set(
      commandId,
      (this.waiters.get(commandId) ?? []).filter((w) => w !== waiter),
    );
  }

  private canViewSite(claims: Claims, tenantId: string, siteId: string): boolean {
    return (
      tenantId === claims.tenantId &&
      ((claims.role !== "site_manager" && claims.role !== "viewer") ||
        claims.siteIds.includes(siteId))
    );
  }
}
