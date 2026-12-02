import { MongoClient, MongoServerError, ObjectId, type ChangeStream, type Collection, type Document } from "mongodb";
import { METER_PARAMETER, type RegisterDefinition } from "@energy/contracts";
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

const BUCKET_FORMATS = { hour: "%Y-%m-%dT%H", day: "%Y-%m-%d", month: "%Y-%m" } as const;
import type {
  AcDetails,
  AcUnitRecord,
  AlertListQuery,
  AlertRecord,
  AlertRuleKey,
  AlertSeverity,
  AlertStatus,
  Claims,
  CommandRecord,
  CommandStatus,
  FilterCleaningRecord,
  MeterRecord,
} from "./types.js";

type Waiter = (command: CommandRecord) => void;

function toCommand(doc: Document): CommandRecord {
  const { _id, ...rest } = doc;
  return { ...(rest as Omit<CommandRecord, "commandId">), commandId: String(_id) };
}

function toMeter(doc: Document): MeterRecord {
  return {
    meterId: doc.meterId as string,
    tenantId: doc.tenantId as string,
    siteId: doc.siteId as string,
    ...(typeof doc.siteName === "string" ? { siteName: doc.siteName } : {}),
    GwySerNo: doc.GwySerNo as string,
    NodeSerNo: doc.NodeSerNo as string,
    SlaveAddr: Number(doc.SlaveAddr),
    ...(typeof doc.label === "string" ? { label: doc.label } : {}),
    ...(typeof doc.ElementAddr === "number" ? { ElementAddr: doc.ElementAddr } : {}),
    ...(doc.NodeType === 1 || doc.NodeType === 2 ? { NodeType: doc.NodeType } : {}),
    registerTemplate: (doc.registerTemplate ?? []) as RegisterDefinition[],
    enabled: doc.enabled !== false,
    ...(typeof doc.configStatus === "string"
      ? { configStatus: doc.configStatus as NonNullable<MeterRecord["configStatus"]> }
      : {}),
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt : new Date(0),
  };
}

function toAcUnit(doc: Document): AcUnitRecord {
  const location = (doc.location ?? {}) as Document;
  const coordinate = (value: unknown): number | null => (typeof value === "number" ? value : null);
  const hasState = typeof doc.state === "object" && doc.state !== null && !Array.isArray(doc.state);
  return {
    acId: String(doc.acId),
    tenantId: String(doc.tenantId),
    siteId: String(doc.siteId),
    name: String(doc.name ?? doc.acId),
    GwySerNo: String(doc.GwySerNo),
    ...(typeof doc.NodeSerNo === "string" ? { NodeSerNo: doc.NodeSerNo } : {}),
    SlaveAddr: Number(doc.SlaveAddr),
    location: {
      label: typeof location.label === "string" ? location.label : "",
      lat: coordinate(location.lat),
      lng: coordinate(location.lng),
    },
    ...(typeof doc.details === "object" && doc.details !== null ? { details: doc.details as Partial<AcDetails> } : {}),
    enabled: doc.enabled !== false,
    state: hasState ? (doc.state as Record<string, unknown>) : null,
    lastSeenAt: doc.lastSeenAt instanceof Date ? doc.lastSeenAt : null,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt : new Date(0),
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt : new Date(0),
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isAlertSeverity(value: unknown): value is AlertSeverity {
  return value === "critical" || value === "warning" || value === "info";
}

function isAlertStatus(value: unknown): value is AlertStatus {
  return value === "open" || value === "acknowledged" || value === "resolved";
}

function toAlert(doc: Document, siteName: string | undefined): AlertRecord {
  const createdAt = doc.createdAt instanceof Date ? doc.createdAt : new Date(doc.createdAt);
  const resolvedSiteName = typeof doc.siteName === "string" ? doc.siteName : siteName;
  const id =
    typeof doc.alertId === "string"
      ? doc.alertId
      : doc._id instanceof ObjectId
        ? doc._id.toHexString()
        : String(doc._id ?? "");
  if (
    id.length === 0 ||
    typeof doc.tenantId !== "string" ||
    typeof doc.siteId !== "string" ||
    typeof resolvedSiteName !== "string" ||
    typeof doc.deviceName !== "string" ||
    typeof doc.deviceType !== "string" ||
    typeof doc.category !== "string" ||
    typeof doc.message !== "string" ||
    !isAlertSeverity(doc.severity) ||
    !isAlertStatus(doc.status) ||
    Number.isNaN(createdAt.getTime())
  ) {
    throw new Error("Alert document is missing required fields or contains invalid values");
  }
  return {
    id,
    tenantId: doc.tenantId,
    siteId: doc.siteId,
    siteName: resolvedSiteName,
    deviceName: doc.deviceName,
    deviceType: doc.deviceType,
    category: doc.category,
    message: doc.message,
    severity: doc.severity,
    status: doc.status,
    createdAt,
    ...(typeof doc.ruleKey === "string" ? { ruleKey: doc.ruleKey as AlertRuleKey } : {}),
    ...(typeof doc.deviceId === "string" ? { deviceId: doc.deviceId } : {}),
    ...(doc.acknowledgedAt instanceof Date ? { acknowledgedAt: doc.acknowledgedAt } : {}),
    ...(doc.resolvedAt instanceof Date ? { resolvedAt: doc.resolvedAt } : {}),
  };
}

function toSite(site: Document): SiteInfo {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const coordinate = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  return {
    id: String(site.siteId),
    tenantId: String(site.tenantId),
    name: String(site.name ?? site.siteId),
    state: text(site.state),
    city: text(site.city),
    zone: text(site.zone),
    address: text(site.address),
    lat: coordinate(site.lat),
    lng: coordinate(site.lng),
  };
}

/** MongoDB-backed MeterStore. Command resolution is watched through a change stream. */
export class MongoMeterStore implements MeterStore, CommandWatcher, InsightsStore, AcStore, SiteStore, AlertStore {
  private readonly waiters = new Map<string, Waiter[]>();
  private stream: ChangeStream | undefined;
  private closed = false;

  private constructor(
    private readonly client: MongoClient,
    private readonly gateways: Collection,
    private readonly meters: Collection,
    private readonly commands: Collection,
    private readonly nodeSequences: Collection,
    private readonly nodes: Collection,
    private readonly sites: Collection,
    private readonly alerts: Collection,
    private readonly readings: Collection,
    private readonly meterStatus: Collection,
    private readonly acUnits: Collection,
    private readonly acEvents: Collection,
    private readonly filterCleanings: Collection,
  ) {}

  static async connect(uri: string): Promise<MongoMeterStore> {
    const client = new MongoClient(uri);
    await client.connect();
    const database = client.db();
    const store = new MongoMeterStore(
      client,
      database.collection("gateways"),
      database.collection("energy_meters"),
      database.collection("meter_commands"),
      database.collection("node_sequences"),
      database.collection("nodes"),
      database.collection("sites"),
      database.collection("alerts"),
      database.collection("readings_energy"),
      database.collection("meter_status"),
      database.collection("ac_units"),
      database.collection("ac_state_events"),
      database.collection("filter_cleanings"),
    );
    await store.nodeSequences.createIndex(
      { GwySerNo: 1, NodeSerNo: 1 },
      { unique: true },
    );
    await store.alerts.createIndex(
      { tenantId: 1, siteId: 1, status: 1, createdAt: -1 },
      { name: "scoped_alert_status_created" },
    );
    store.watchCommands();
    return store;
  }

  /** True when MongoDB answers a ping. */
  async ping(): Promise<boolean> {
    try {
      await this.client.db().command({ ping: 1 });
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.stream?.close();
    await this.client.close();
  }

  async listAlerts(claims: Claims, query: AlertListQuery): Promise<AlertRecord[]> {
    const filter = this.alertFilter(claims, query.status);
    const term = query.search.trim();
    if (term.length > 0) {
      const expression = new RegExp(escapeRegex(term), "i");
      filter.$or = [
        { alertId: expression },
        { deviceName: expression },
        { deviceType: expression },
        { category: expression },
        { message: expression },
        { siteName: expression },
      ];
    }

    let cursor = this.alerts.find(filter).sort({ createdAt: -1, _id: -1 });
    if (query.limit !== undefined) cursor = cursor.limit(query.limit);
    const documents = await cursor.toArray();
    const siteIds = [...new Set(
      documents
        .map((document) => document.siteId)
        .filter((siteId): siteId is string => typeof siteId === "string"),
    )];
    const sites = siteIds.length === 0
      ? []
      : await this.sites.find(
          { tenantId: claims.tenantId, siteId: { $in: siteIds } },
          { projection: { siteId: 1, name: 1 } },
        ).toArray();
    const siteNameById = new Map(
      sites.map((site) => [String(site.siteId), String(site.name ?? site.siteId)]),
    );
    return documents.map((document) =>
      toAlert(
        document,
        typeof document.siteId === "string"
          ? siteNameById.get(document.siteId)
          : undefined,
      ),
    );
  }

  async listTenantIds(): Promise<string[]> {
    return (await this.sites.distinct("tenantId")).filter((id): id is string => typeof id === "string");
  }

  async insertAlert(alert: AlertRecord): Promise<void> {
    await this.alerts.insertOne({
      alertId: alert.id,
      tenantId: alert.tenantId,
      siteId: alert.siteId,
      siteName: alert.siteName,
      deviceName: alert.deviceName,
      deviceType: alert.deviceType,
      category: alert.category,
      message: alert.message,
      severity: alert.severity,
      status: alert.status,
      createdAt: alert.createdAt,
      ...(alert.ruleKey === undefined ? {} : { ruleKey: alert.ruleKey }),
      ...(alert.deviceId === undefined ? {} : { deviceId: alert.deviceId }),
    });
  }

  async setAlertStatus(
    tenantId: string,
    siteIds: readonly string[] | null,
    alertId: string,
    status: "acknowledged" | "resolved",
    at: Date,
  ): Promise<AlertRecord | null> {
    const byId: Document[] = [{ alertId }];
    if (ObjectId.isValid(alertId)) byId.push({ _id: new ObjectId(alertId) });
    const filter: Document = { tenantId, $or: byId, ...(siteIds === null ? {} : { siteId: { $in: [...siteIds] } }) };
    const document = await this.alerts.findOneAndUpdate(
      filter,
      { $set: { status, ...(status === "acknowledged" ? { acknowledgedAt: at } : { resolvedAt: at }) } },
      { returnDocument: "after" },
    );
    if (document === null) return null;
    const site = await this.sites.findOne({ tenantId, siteId: document.siteId }, { projection: { name: 1 } });
    return toAlert(document, site ? String(site.name) : undefined);
  }

  async listUnalertedFailedCommands(tenantId: string): Promise<CommandRecord[]> {
    const documents = await this.commands
      .find({ tenantId, status: { $in: ["failed", "timeout"] }, alertId: { $exists: false } })
      .limit(200)
      .toArray();
    return documents.map((document) => toCommand(document));
  }

  async markCommandAlerted(commandId: string, alertId: string): Promise<void> {
    await this.commands.updateOne({ _id: new ObjectId(commandId) }, { $set: { alertId } });
  }

  async countOpenAlerts(claims: Claims): Promise<number> {
    return this.alerts.countDocuments(this.alertFilter(claims, "open"));
  }

  private alertFilter(claims: Claims, status: AlertStatus | "all"): Document {
    const siteScoped = claims.role === "site_manager" || claims.role === "viewer";
    return {
      tenantId: claims.tenantId,
      ...(siteScoped ? { siteId: { $in: [...claims.siteIds] } } : {}),
      ...(status === "all" ? {} : { status }),
    };
  }

  async listGateways(tenantId: string, siteIds: readonly string[] | null): Promise<GatewayRecord[]> {
    const gateways = await this.gateways
      .find({ tenantId, ...(siteIds === null ? {} : { siteId: { $in: [...siteIds] } }) })
      .sort({ GwySerNo: 1 })
      .toArray();
    return gateways.map((gateway) => ({ tenantId, GwySerNo: String(gateway.GwySerNo), siteId: String(gateway.siteId) }));
  }

  async findGateway(tenantId: string, GwySerNo: string): Promise<GatewayRecord | null> {
    const gateway = await this.gateways.findOne({ tenantId, GwySerNo });
    return gateway
      ? { tenantId, GwySerNo, siteId: String(gateway.siteId) }
      : null;
  }

  async nodeOwnedByOtherTenant(tenantId: string, NodeSerNo: string): Promise<boolean> {
    return (await this.meters.findOne({ NodeSerNo, tenantId: { $ne: tenantId } })) !== null;
  }

  async listMeters(tenantId: string, siteIds: readonly string[] | null): Promise<MeterRecord[]> {
    const filter: Document = { tenantId, ...(siteIds === null ? {} : { siteId: { $in: [...siteIds] } }) };
    return (await this.meters.find(filter).sort({ meterId: 1 }).toArray()).map(toMeter);
  }

  async listAcUnits(tenantId: string, siteIds: readonly string[] | null): Promise<AcUnitRecord[]> {
    const filter: Document = {
      tenantId,
      enabled: { $ne: false },
      ...(siteIds === null ? {} : { siteId: { $in: [...siteIds] } }),
    };
    return (await this.acUnits.find(filter).sort({ createdAt: 1, acId: 1 }).toArray()).map(toAcUnit);
  }

  async getAcUnit(tenantId: string, acId: string): Promise<AcUnitRecord | null> {
    const unit = await this.acUnits.findOne({ tenantId, acId, enabled: { $ne: false } });
    return unit ? toAcUnit(unit) : null;
  }

  async findAcUnitBySlot(
    tenantId: string,
    GwySerNo: string,
    NodeSerNo: string | null,
    SlaveAddr: number,
  ): Promise<AcUnitRecord | null> {
    // A null filter also matches a unit stored without a node serial.
    const unit = await this.acUnits.findOne({ tenantId, GwySerNo, NodeSerNo, SlaveAddr });
    return unit ? toAcUnit(unit) : null;
  }

  async insertAcUnit(unit: AcUnitRecord): Promise<boolean> {
    try {
      await this.acUnits.insertOne({ ...unit });
      return true;
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) return false;
      throw error;
    }
  }

  async updateAcUnit(
    tenantId: string,
    acId: string,
    patch: AcUnitPatch,
    at: Date,
  ): Promise<AcUnitRecord | null> {
    const updated = await this.acUnits.findOneAndUpdate(
      { tenantId, acId },
      { $set: { ...patch, updatedAt: at } },
      { returnDocument: "after" },
    );
    return updated ? toAcUnit(updated) : null;
  }

  async insertFilterCleaning(record: FilterCleaningRecord): Promise<void> {
    await this.filterCleanings.insertOne({ ...record });
  }

  async listFilterCleanings(tenantId: string, acId: string): Promise<FilterCleaningRecord[]> {
    const rows = await this.filterCleanings.find({ tenantId, acId }).sort({ cleanedOn: -1, createdAt: -1 }).toArray();
    return rows.map((row) => ({
      tenantId,
      siteId: String(row.siteId),
      acId,
      cleanedOn: String(row.cleanedOn),
      technician: String(row.technician),
      remarks: typeof row.remarks === "string" ? row.remarks : "",
      createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(0),
    }));
  }

  async listSites(claims: Claims): Promise<SiteInfo[]> {
    const scoped = claims.role === "site_manager" || claims.role === "viewer";
    const filter: Document = {
      tenantId: claims.tenantId,
      ...(scoped ? { siteId: { $in: [...claims.siteIds] } } : {}),
    };
    return (await this.sites.find(filter).sort({ name: 1 }).toArray()).map(toSite);
  }

  async insertSite(site: SiteInfo): Promise<boolean> {
    const { id, ...fields } = site;
    const now = new Date();
    try {
      await this.sites.insertOne({ ...fields, siteId: id, createdAt: now, updatedAt: now });
      return true;
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) return false;
      throw error;
    }
  }

  async updateSite(tenantId: string, siteId: string, patch: SitePatch, at: Date): Promise<SiteInfo | null> {
    const updated = await this.sites.findOneAndUpdate(
      { tenantId, siteId },
      { $set: { ...patch, updatedAt: at } },
      { returnDocument: "after" },
    );
    return updated ? toSite(updated) : null;
  }

  async deleteSite(tenantId: string, siteId: string): Promise<boolean> {
    return (await this.sites.deleteOne({ tenantId, siteId })).deletedCount > 0;
  }

  async listMeterStatuses(tenantId: string, siteIds: readonly string[]): Promise<MeterStatusInfo[]> {
    const documents = await this.meterStatus
      .find(
        { tenantId, siteId: { $in: [...siteIds] } },
        { projection: { meterId: 1, siteId: 1, status: 1, lastCommunicationAt: 1 } },
      )
      .toArray();
    return documents
      .filter((doc) => typeof doc.meterId === "string" && doc.lastCommunicationAt instanceof Date)
      .map((doc) => ({
        meterId: doc.meterId as string,
        siteId: String(doc.siteId),
        status: doc.status === "online" ? "online" : "communication_lost",
        lastCommunicationAt: doc.lastCommunicationAt as Date,
      }));
  }

  async energyBuckets(query: EnergyBucketQuery): Promise<EnergyBucket[]> {
    if (query.siteIds.length === 0) return [];
    const documents = await this.readings
      .aggregate([
        {
          $match: {
            tenantId: query.tenantId,
            siteId: { $in: [...query.siteIds] },
            receivedAt: { $gte: query.from, $lt: query.to },
            [`values.${METER_PARAMETER.energy}`]: { $type: "number" },
          },
        },
        { $sort: { receivedAt: 1 } },
        {
          $group: {
            _id: {
              meterId: "$meterId",
              siteId: "$siteId",
              bucket: {
                $dateToString: {
                  format: BUCKET_FORMATS[query.grain],
                  date: "$receivedAt",
                  timezone: query.timeZone,
                },
              },
            },
            first: { $first: `$values.${METER_PARAMETER.energy}` },
            last: { $last: `$values.${METER_PARAMETER.energy}` },
          },
        },
      ])
      .toArray();
    return documents.map((doc) => ({
      meterId: String(doc._id.meterId),
      siteId: String(doc._id.siteId),
      bucket: String(doc._id.bucket),
      first: Number(doc.first),
      last: Number(doc.last),
    }));
  }

  async latestMeterValues(tenantId: string, siteIds: readonly string[]): Promise<MeterLatestValues[]> {
    if (siteIds.length === 0) return [];
    const documents = await this.readings
      .aggregate([
        { $match: { tenantId, siteId: { $in: [...siteIds] } } },
        { $sort: { receivedAt: -1 } },
        {
          $group: {
            _id: "$meterId",
            siteId: { $first: "$siteId" },
            receivedAt: { $first: "$receivedAt" },
            values: { $first: "$values" },
          },
        },
      ])
      .toArray();
    return documents.map((doc) => ({
      meterId: String(doc._id),
      siteId: String(doc.siteId),
      receivedAt: doc.receivedAt as Date,
      values: (doc.values ?? {}) as Record<string, number | null>,
    }));
  }

  async acTemperatureByDay(query: AcTemperatureQuery): Promise<AcTemperatureDay[]> {
    if (query.siteIds.length === 0) return [];
    const documents = await this.acEvents
      .aggregate([
        {
          $match: {
            tenantId: query.tenantId,
            siteId: { $in: [...query.siteIds] },
            receivedAt: { $gte: query.from, $lt: query.to },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: BUCKET_FORMATS.day, date: "$receivedAt", timezone: query.timeZone } },
            // The AC specification names: Temperature = set point, AmbientTemperature(Analog) = room.
            set: { $avg: "$currACState.Temperature" },
            room: { $avg: { $getField: { field: "AmbientTemperature(Analog)", input: "$currACState" } } },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .toArray();
    const average = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
    return documents.map((doc) => ({ bucket: String(doc._id), set: average(doc.set), room: average(doc.room) }));
  }

  async acHistory(query: AcHistoryQuery): Promise<AcHistorySample[]> {
    const documents = await this.acEvents
      .find({ tenantId: query.tenantId, acId: query.acId, receivedAt: { $gte: query.from, $lt: query.to } })
      .sort({ receivedAt: 1 })
      .toArray();
    return documents.map((doc) => ({
      receivedAt: doc.receivedAt as Date,
      state: (doc.currACState ?? {}) as Record<string, unknown>,
    }));
  }

  async listAvailableAcNodes(tenantId: string, siteIds: readonly string[] | null): Promise<AcNodeOption[]> {
    const nodeFilter: Document = {
      tenantId,
      NodeType: { $in: [0, 1] },
      provisioned: true,
      ...(siteIds === null ? {} : { siteId: { $in: [...siteIds] } }),
    };
    const [nodes, units] = await Promise.all([
      this.nodes.find(nodeFilter).sort({ GwySerNo: 1, NodeSerNo: 1 }).toArray(),
      this.acUnits.find({ tenantId, enabled: true }).toArray(),
    ]);
    const used = new Set(units.map((unit) => `${unit.GwySerNo}|${unit.NodeSerNo ?? ""}`));
    return nodes
      // An RS485 node stays on offer: several devices share it, told apart by slave address.
      .filter((node) => node.NodeType === 1 || !used.has(`${node.GwySerNo}|${node.NodeSerNo}`))
      .map((node) => ({
        GwySerNo: String(node.GwySerNo),
        NodeSerNo: String(node.NodeSerNo),
        ElementAddr: typeof node.ElementAddr === "number" ? node.ElementAddr : null,
        NodeType: node.NodeType === 1 ? (1 as const) : (0 as const),
        siteId: String(node.siteId),
      }));
  }

  async getMeter(tenantId: string, meterId: string): Promise<MeterRecord | null> {
    const doc = await this.meters.findOne({ tenantId, meterId });
    return doc ? toMeter(doc) : null;
  }

  async findNodeElementAddr(
    tenantId: string,
    GwySerNo: string,
    NodeSerNo: string,
  ): Promise<number | null> {
    const node = await this.nodes.findOne({
      tenantId,
      GwySerNo,
      NodeSerNo,
      NodeType: 1,
      provisioned: true,
    });
    if (typeof node?.ElementAddr === "number") return node.ElementAddr;

    const meter = await this.meters.findOne(
      { tenantId, GwySerNo, NodeSerNo, NodeType: 1 },
      { projection: { ElementAddr: 1 } },
    );
    return typeof meter?.ElementAddr === "number" ? meter.ElementAddr : null;
  }

  async countActiveMetersOnNode(GwySerNo: string, NodeSerNo: string): Promise<number> {
    return this.meters.countDocuments({ GwySerNo, NodeSerNo, enabled: { $ne: false } });
  }

  async findMeterBySlot(
    tenantId: string,
    GwySerNo: string,
    NodeSerNo: string,
    SlaveAddr: number,
  ): Promise<MeterRecord | null> {
    const doc = await this.meters.findOne({ tenantId, GwySerNo, NodeSerNo, SlaveAddr });
    return doc ? toMeter(doc) : null;
  }

  async listCommands(tenantId: string, meterId: string): Promise<CommandRecord[]> {
    const docs = await this.commands.find({ tenantId, meterId }).sort({ createdAt: -1 }).limit(50).toArray();
    return docs.map(toCommand);
  }

  async nextMsgSeqNo(GwySerNo: string, NodeSerNo: string): Promise<number> {
    const updated = await this.nodeSequences.findOneAndUpdate(
      { GwySerNo, NodeSerNo },
      [
        {
          $set: {
            msgSeq: {
              $mod: [{ $add: [{ $ifNull: ["$msgSeq", -1] }, 1] }, 65536],
            },
          },
        },
      ],
      { returnDocument: "after", upsert: true },
    );
    if (!updated) {
      throw new Error(`Could not allocate MsgSeqNo for ${GwySerNo}/${NodeSerNo}`);
    }
    return Number(updated.msgSeq);
  }

  async insertPendingCommand(command: NewCommand): Promise<CommandRecord | null> {
    try {
      const { insertedId } = await this.commands.insertOne({ ...command });
      return { ...command, commandId: String(insertedId) };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return null;
      throw error;
    }
  }

  async getCommand(commandId: string): Promise<CommandRecord | null> {
    const doc = await this.commands.findOne({ _id: new ObjectId(commandId) });
    return doc ? toCommand(doc) : null;
  }

  async closePendingCommand(
    commandId: string,
    status: Extract<CommandStatus, "failed" | "timeout">,
    fields: { errorMsg?: string } = {},
  ): Promise<boolean> {
    const result = await this.commands.updateOne(
      { _id: new ObjectId(commandId), status: "pending" },
      { $set: { status, closedAt: new Date(), ...fields } },
    );
    return result.modifiedCount === 1;
  }

  async applyAcknowledged(command: CommandRecord): Promise<MeterRecord> {
    const existing = await this.meters.findOne({ tenantId: command.tenantId, meterId: command.meterId });
    const site = await this.sites.findOne({ tenantId: command.tenantId, siteId: command.siteId });
    const siteName = typeof site?.name === "string" ? site.name : undefined;
    const record = applyAcknowledgedToMeter(existing ? toMeter(existing) : undefined, command, siteName);
    await this.meters.updateOne(
      { tenantId: record.tenantId, meterId: record.meterId },
      {
        $set: {
          ...(record.label === undefined ? {} : { label: record.label }),
          ElementAddr: record.ElementAddr,
          NodeType: record.NodeType,
          registerTemplate: record.registerTemplate,
          enabled: record.enabled,
          configStatus: record.configStatus,
          updatedAt: record.updatedAt,
        },
        $setOnInsert: {
          siteId: record.siteId,
          ...(siteName === undefined ? {} : { siteName }),
          GwySerNo: record.GwySerNo,
          NodeSerNo: record.NodeSerNo,
          SlaveAddr: record.SlaveAddr,
          // ElementAddr/NodeType are in $set (which also applies on insert); MongoDB rejects
          // a field named in both $set and $setOnInsert.
          createdAt: record.updatedAt,
        },
      },
      { upsert: true },
    );
    return record;
  }

  async waitForResolution(commandId: string, timeoutMs: number): Promise<CommandRecord | null> {
    return new Promise((resolve) => {
      const waiter: Waiter = (command) => {
        clearTimeout(timer);
        resolve(command);
      };
      const timer = setTimeout(() => {
        this.waiters.set(
          commandId,
          (this.waiters.get(commandId) ?? []).filter((candidate) => candidate !== waiter),
        );
        resolve(null);
      }, timeoutMs);
      this.waiters.set(commandId, [...(this.waiters.get(commandId) ?? []), waiter]);
      // The ack may have landed before the waiter was registered.
      void this.getCommand(commandId).then((current) => {
        if (current && current.status !== "pending") this.notify(current);
      });
    });
  }

  private notify(command: CommandRecord): void {
    const waiting = this.waiters.get(command.commandId) ?? [];
    this.waiters.delete(command.commandId);
    for (const waiter of waiting) waiter(command);
  }

  private watchCommands(): void {
    if (this.closed) return;
    const stream = this.commands.watch(
      [{ $match: { operationType: { $in: ["update", "replace"] } } }],
      { fullDocument: "updateLookup" },
    );
    this.stream = stream;
    stream.on("change", (change) => {
      const doc = "fullDocument" in change ? change.fullDocument : undefined;
      if (doc && doc.status !== "pending") this.notify(toCommand(doc));
    });
    stream.on("error", (error) => {
      console.error("meter_commands change stream failed; reopening", error);
      void stream.close().catch(() => undefined);
      setTimeout(() => this.watchCommands(), 1000);
    });
  }
}
