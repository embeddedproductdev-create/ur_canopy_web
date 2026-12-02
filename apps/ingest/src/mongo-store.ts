import {
  MongoClient,
  MongoServerError,
  type Collection,
  type Document,
} from "mongodb";
import {
  normalizeRegisterDataType,
  type MeterCommandAcknowledgement,
  type MeterIdentity,
  type ParameterCatalogEntry,
  type RegisterDataType,
  type RegisterDefinition,
} from "@energy/contracts";
import type {
  AcStateUpdate,
  AcUnitIdentity,
  AcUnitRecord,
  DuplicatePacket,
  EnergyMeterRecord,
  IngestStore,
  ReadingDocument,
  MeterCommunicationUpdate,
  NodeProvisionUpdate,
  NodeHeartbeatUpdate,
  NodePublishPeriodAckUpdate,
  TenantSiteScope,
} from "./store.js";
import {
  meterCommandAcknowledgementUpdate,
  pendingMeterCommandFilter,
} from "./command-ack.js";
import { UnorderedBatchWriter } from "./batch-writer.js";
import {
  DUPLICATE_WINDOW_MS,
  isDuplicateWithinWindow,
} from "./duplicate.js";

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function hasDuplicateKeyCode(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === 11000;
}

export class MongoIngestStore implements IngestStore {
  private readonly deadLetterWriter: UnorderedBatchWriter<Document>;
  private readonly readingsWriter: UnorderedBatchWriter<Document>;

  private constructor(
    private readonly client: MongoClient,
    private readonly collections: {
      gateways: Collection<Document>;
      meters: Collection<Document>;
      parameters: Collection<Document>;
      commands: Collection<Document>;
      readings: Collection<Document>;
      meterStatus: Collection<Document>;
      nodes: Collection<Document>;
      deadLetters: Collection<Document>;
      duplicates: Collection<Document>;
      acUnits: Collection<Document>;
      acEvents: Collection<Document>;
    },
  ) {
    this.deadLetterWriter = new UnorderedBatchWriter((documents, options) =>
      this.collections.deadLetters.insertMany(documents, options),
    );
    this.readingsWriter = new UnorderedBatchWriter((documents, options) =>
      this.collections.readings.insertMany(documents, options),
    );
  }

  static async connect(uri: string): Promise<MongoIngestStore> {
    const client = new MongoClient(uri);
    await client.connect();
    const database = client.db();
    const store = new MongoIngestStore(client, {
      gateways: database.collection("gateways"),
      meters: database.collection("energy_meters"),
      parameters: database.collection("parameter_catalog"),
      commands: database.collection("meter_commands"),
      readings: database.collection("readings_energy"),
      meterStatus: database.collection("meter_status"),
      nodes: database.collection("nodes"),
      deadLetters: database.collection("dead_letters"),
      duplicates: database.collection("packet_dedup"),
      acUnits: database.collection("ac_units"),
      acEvents: database.collection("ac_state_events"),
    });
    await store.collections.meterStatus.createIndex(
      { tenantId: 1, GwySerNo: 1, NodeSerNo: 1, SlaveAddr: 1 },
      { unique: true },
    );
    await store.collections.nodes.createIndex(
      { GwySerNo: 1, NodeSerNo: 1 },
      { unique: true },
    );
    return store;
  }

  async findGatewayScope(GwySerNo: string): Promise<TenantSiteScope | null> {
    const gateway = await this.collections.gateways.findOne(
      { GwySerNo },
      { projection: { tenantId: 1, siteId: 1 } },
    );
    if (!gateway) return null;
    return {
      tenantId: nullableString(gateway.tenantId),
      siteId: nullableString(gateway.siteId),
    };
  }

  async insertDeadLetter(document: Record<string, unknown>): Promise<void> {
    await this.deadLetterWriter.enqueue([document]);
  }

  async findMeter(identity: MeterIdentity): Promise<EnergyMeterRecord | null> {
    const meter = await this.collections.meters.findOne(identity);
    if (!meter) return null;
    if (
      typeof meter.meterId !== "string" ||
      typeof meter.GwySerNo !== "string" ||
      typeof meter.NodeSerNo !== "string" ||
      (typeof meter.SlaveAddr !== "string" &&
        typeof meter.SlaveAddr !== "number") ||
      !Array.isArray(meter.registerTemplate)
    ) {
      throw new Error("Energy meter document is missing identity or register template data");
    }

    const registerTemplate = meter.registerTemplate.map((value) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("Energy meter register template contains an invalid entry");
      }
      const register = value as Document;
      if (
        typeof register.ParamIdx !== "number" ||
        (typeof register.Available !== "number" &&
          typeof register.Available !== "boolean") ||
        (typeof register.Available === "number" &&
          register.Available !== 0 &&
          register.Available !== 1) ||
        typeof register.ModbusAddr !== "number" ||
        typeof register.DataType !== "string" ||
        normalizeRegisterDataType(register.DataType) === null
      ) {
        throw new Error("Energy meter register template is missing mapping fields");
      }
      return {
        ParamIdx: register.ParamIdx,
        Available: register.Available as 0 | 1 | boolean,
        ModbusAddr: register.ModbusAddr,
        DataType: normalizeRegisterDataType(register.DataType) as RegisterDataType,
      };
    });

    return {
      meterId: meter.meterId,
      tenantId: nullableString(meter.tenantId),
      siteId: nullableString(meter.siteId),
      ...(typeof meter.ElementAddr === "number" ? { ElementAddr: meter.ElementAddr } : {}),
      ...(meter.NodeType === 1 || meter.NodeType === 2 ? { NodeType: meter.NodeType } : {}),
      GwySerNo: meter.GwySerNo,
      NodeSerNo: meter.NodeSerNo,
      SlaveAddr: meter.SlaveAddr,
      registerTemplate,
    };
  }

  async findParameterCatalog(
    scope: TenantSiteScope,
  ): Promise<ParameterCatalogEntry[]> {
    const entries = await this.collections.parameters
      .find({ tenantId: scope.tenantId, siteId: scope.siteId })
      .toArray();
    return entries.map((entry) => {
      if (
        typeof entry.ParamIdx !== "number" ||
        typeof entry.key !== "string" ||
        typeof entry.unit !== "string"
      ) {
        throw new Error("Parameter catalog document is missing required mapping fields");
      }
      return {
        ParamIdx: entry.ParamIdx,
        key: entry.key,
        unit: entry.unit,
        ...(typeof entry.description === "string" ? { description: entry.description } : {}),
      };
    });
  }

  async provisionNode(node: NodeProvisionUpdate): Promise<void> {
    const { ErrorCode, ErrorMsg, receivedAt, ...identity } = node;
    await this.collections.nodes.updateOne(
      { GwySerNo: identity.GwySerNo, NodeSerNo: identity.NodeSerNo },
      {
        $set: {
          ...identity,
          lastProvisionAttemptAt: receivedAt,
          lastProvisionErrorCode: ErrorCode,
          lastProvisionErrorMsg: ErrorMsg,
          updatedAt: receivedAt,
          ...(ErrorCode === 0
            ? { provisioned: true, provisionedAt: receivedAt }
            : {}),
        },
        $setOnInsert: {
          createdAt: receivedAt,
          ...(ErrorCode === 0 ? {} : { provisioned: false }),
        },
      },
      { upsert: true },
    );
  }

  async updateNodeHeartbeat(update: NodeHeartbeatUpdate): Promise<void> {
    const { heartbeat, receivedAt } = update;
    await this.collections.nodes.updateOne(
      { GwySerNo: heartbeat.GwySerNo, NodeSerNo: heartbeat.NodeSerNo },
      {
        $set: {
          tenantId: update.tenantId,
          siteId: update.siteId,
          ElementAddr: heartbeat.ElementAddr,
          NodeType: heartbeat.NodeType,
          MajVersion: heartbeat.MajVersion,
          MinVersion: heartbeat.MinVersion,
          PatchVersion: heartbeat.PatchVersion,
          UptimeHrs: heartbeat.UptimeHrs,
          PublishPeriodSec: heartbeat.PublishPeriodSec,
          // The API only configures nodes with provisioned === true; the packet sends 0/1.
          provisioned: heartbeat.Provisioned === 1,
          lastHeartbeatAt: receivedAt,
          lastHeartbeatMsgSeqNo: heartbeat.MsgSeqNo,
          lastHeartbeatErrorCode: heartbeat.ErrorCode,
          lastHeartbeatErrorMsg: heartbeat.ErrorMsg,
          updatedAt: receivedAt,
        },
        $setOnInsert: { createdAt: receivedAt },
      },
      { upsert: true },
    );
    // The node is alive, so the ACs on it are online: a heartbeat extends their presence (offline after
    // presence.acOfflineAfterSec without one). Their state is untouched and their time never moves back.
    await this.collections.acUnits.updateMany(
      {
        tenantId: update.tenantId,
        siteId: update.siteId,
        GwySerNo: heartbeat.GwySerNo,
        NodeSerNo: heartbeat.NodeSerNo,
        enabled: true,
        lastSeenAt: { $not: { $gt: receivedAt } },
      },
      { $set: { lastSeenAt: receivedAt } },
    );
  }

  async acknowledgeNodePublishPeriod(
    update: NodePublishPeriodAckUpdate,
  ): Promise<void> {
    const { packet, receivedAt } = update;
    await this.collections.nodes.updateOne(
      { GwySerNo: packet.GwySerNo, NodeSerNo: packet.NodeSerNo },
      {
        $set: {
          tenantId: update.tenantId,
          siteId: update.siteId,
          ElementAddr: packet.ElementAddr,
          NodeType: packet.NodeType,
          lastPublishPeriodAckAt: receivedAt,
          lastPublishPeriodAckMsgSeqNo: packet.MsgSeqNo,
          lastPublishPeriodAckErrorCode: packet.ErrorCode,
          lastPublishPeriodAckErrorMsg: packet.ErrorMsg,
          updatedAt: receivedAt,
          ...(packet.ErrorCode === 0
            ? { PublishPeriodSec: packet.PublishPeriodSec }
            : {}),
        },
        $setOnInsert: {
          createdAt: receivedAt,
          provisioned: false,
        },
      },
      { upsert: true },
    );
  }

  async acknowledgeMeterCommand(
    packet: MeterCommandAcknowledgement,
    receivedAt: Date,
  ): Promise<boolean> {
    if (
      typeof packet.GwySerNo !== "string" ||
      typeof packet.NodeSerNo !== "string" ||
      packet.MsgSeqNo === undefined ||
      packet.ErrorCode === undefined
    ) {
      throw new Error("Validated meter acknowledgement is missing match or error fields");
    }

    const result = await this.collections.commands.updateOne(
      pendingMeterCommandFilter(packet),
      {
        $set: meterCommandAcknowledgementUpdate(packet, receivedAt),
      },
    );
    return result.matchedCount > 0;
  }

  async claimDuplicate(packet: DuplicatePacket): Promise<boolean> {
    const record = {
      ...packet,
      SlaveAddrKey: String(packet.SlaveAddr),
      MsgSeqNoKey: String(packet.MsgSeqNo),
      expiresAt: new Date(packet.firstSeenAt.getTime() + DUPLICATE_WINDOW_MS),
    };
    try {
      await this.collections.duplicates.insertOne(record);
      return true;
    } catch (error) {
      if (!hasDuplicateKeyCode(error)) throw error;
    }

    const key = {
      tenantId: packet.tenantId,
      siteId: packet.siteId,
      GwySerNo: packet.GwySerNo,
      NodeSerNo: packet.NodeSerNo,
      SlaveAddrKey: String(packet.SlaveAddr),
      MsgSeqNoKey: String(packet.MsgSeqNo),
      payloadHash: packet.payloadHash,
    };
    const existing = await this.collections.duplicates.findOne(key);
    if (
      existing &&
      existing.firstSeenAt instanceof Date &&
      isDuplicateWithinWindow(existing.firstSeenAt, packet.firstSeenAt)
    ) {
      return false;
    }

    if (existing?._id !== undefined) {
      await this.collections.duplicates.deleteOne({ _id: existing._id });
    }
    try {
      await this.collections.duplicates.insertOne(record);
      return true;
    } catch (error) {
      if (hasDuplicateKeyCode(error)) return false;
      throw error;
    }
  }

  async releaseDuplicate(packet: DuplicatePacket): Promise<void> {
    await this.collections.duplicates.deleteOne({
      tenantId: packet.tenantId,
      siteId: packet.siteId,
      GwySerNo: packet.GwySerNo,
      NodeSerNo: packet.NodeSerNo,
      SlaveAddrKey: String(packet.SlaveAddr),
      MsgSeqNoKey: String(packet.MsgSeqNo),
      payloadHash: packet.payloadHash,
      firstSeenAt: packet.firstSeenAt,
    });
  }

  async insertReadings(documents: ReadingDocument[]): Promise<void> {
    await this.readingsWriter.enqueue(documents);
  }

  async updateMeterCommunication(update: MeterCommunicationUpdate): Promise<void> {
    await this.collections.meterStatus.updateOne(
      {
        tenantId: update.tenantId,
        GwySerNo: update.GwySerNo,
        NodeSerNo: update.NodeSerNo,
        SlaveAddr: update.SlaveAddr,
      },
      {
        $set: {
          ...update,
          lastCommunicationAt: update.receivedAt,
          updatedAt: update.receivedAt,
        },
        $setOnInsert: { createdAt: update.receivedAt },
      },
      { upsert: true },
    );
  }

  async findAcUnit(identity: AcUnitIdentity): Promise<AcUnitRecord | null> {
    const filter = {
      GwySerNo: identity.GwySerNo,
      // null also matches a unit stored without a node serial (an AC on the gateway itself).
      NodeSerNo: identity.NodeSerNo ?? null,
      ...(identity.SlaveAddr === undefined ? {} : { SlaveAddr: identity.SlaveAddr }),
      enabled: true,
    };
    let unit;
    if (identity.SlaveAddr === undefined) {
      // No slave address in the packet: the unit must be the only one on that gateway and node.
      const matches = await this.collections.acUnits.find(filter).limit(2).toArray();
      unit = matches.length === 1 ? matches[0] : null;
    } else {
      unit = await this.collections.acUnits.findOne(filter);
    }
    if (!unit) return null;
    if (
      typeof unit.tenantId !== "string" ||
      typeof unit.siteId !== "string" ||
      typeof unit.acId !== "string"
    ) {
      throw new Error("AC unit document is missing tenant, site or id");
    }
    return {
      tenantId: unit.tenantId,
      siteId: unit.siteId,
      acId: unit.acId,
      GwySerNo: identity.GwySerNo,
      ...(identity.NodeSerNo === undefined ? {} : { NodeSerNo: identity.NodeSerNo }),
      SlaveAddr: unit.SlaveAddr ?? identity.SlaveAddr ?? 1,
    };
  }

  async recordAcState(update: AcStateUpdate): Promise<void> {
    const { unit } = update;
    // History is append-only: every report is kept, whatever order it arrives in.
    await this.collections.acEvents.insertOne({
      tenantId: unit.tenantId,
      siteId: unit.siteId,
      acId: unit.acId,
      deviceId: unit.acId,
      GwySerNo: unit.GwySerNo,
      ...(unit.NodeSerNo === undefined ? {} : { NodeSerNo: unit.NodeSerNo }),
      SlaveAddr: unit.SlaveAddr,
      JsonPacketID: update.JsonPacketID,
      source: update.source,
      currACState: update.currACState,
      receivedAt: update.receivedAt,
    });
    // The unit's current state only moves forward in time.
    await this.collections.acUnits.updateOne(
      {
        tenantId: unit.tenantId,
        siteId: unit.siteId,
        acId: unit.acId,
        lastSeenAt: { $not: { $gt: update.receivedAt } },
      },
      {
        $set: {
          state: update.currACState,
          lastSeenAt: update.receivedAt,
          updatedAt: update.receivedAt,
        },
      },
    );
  }

  async close(): Promise<void> {
    await Promise.all([
      this.deadLetterWriter.flush(),
      this.readingsWriter.flush(),
    ]);
    await this.client.close();
  }
}
