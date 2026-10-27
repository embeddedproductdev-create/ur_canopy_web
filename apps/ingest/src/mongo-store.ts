import {
  MongoClient,
  MongoServerError,
  type Collection,
  type Document,
} from "mongodb";
import type {
  EnergyMeterAckPacket,
  MeterIdentity,
  ParameterCatalogEntry,
  RegisterDefinition,
} from "@energy/contracts";
import type {
  DuplicatePacket,
  EnergyMeterRecord,
  IngestStore,
  ReadingDocument,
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
  private readonly rawPacketWriter: UnorderedBatchWriter<Document>;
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
      rawPackets: Collection<Document>;
      deadLetters: Collection<Document>;
      duplicates: Collection<Document>;
    },
  ) {
    this.rawPacketWriter = new UnorderedBatchWriter((documents, options) =>
      this.collections.rawPackets.insertMany(documents, options),
    );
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
    return new MongoIngestStore(client, {
      gateways: database.collection("gateways"),
      meters: database.collection("energy_meters"),
      parameters: database.collection("parameter_catalog"),
      commands: database.collection("meter_commands"),
      readings: database.collection("readings_energy"),
      rawPackets: database.collection("raw_packets"),
      deadLetters: database.collection("dead_letters"),
      duplicates: database.collection("packet_dedup"),
    });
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

  async insertRawPacket(document: Record<string, unknown>): Promise<void> {
    await this.rawPacketWriter.enqueue([document]);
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
        typeof register.ModbusAddr !== "number" ||
        typeof register.DataType !== "string"
      ) {
        throw new Error("Energy meter register template is missing mapping fields");
      }
      return {
        ParamIdx: register.ParamIdx,
        Available: register.Available,
        ModbusAddr: register.ModbusAddr,
        DataType: register.DataType,
      };
    });

    return {
      meterId: meter.meterId,
      tenantId: nullableString(meter.tenantId),
      siteId: nullableString(meter.siteId),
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
        typeof entry.unit !== "string" ||
        typeof entry.group !== "string" ||
        typeof entry.rollupType !== "string"
      ) {
        throw new Error("Parameter catalog document is missing required mapping fields");
      }
      return {
        ParamIdx: entry.ParamIdx,
        key: entry.key,
        unit: entry.unit,
        group: entry.group,
        rollupType: entry.rollupType,
      };
    });
  }

  async acknowledgeMeterCommand(
    packet: EnergyMeterAckPacket,
    receivedAt: Date,
  ): Promise<boolean> {
    if (
      typeof packet.GwySerNo !== "string" ||
      typeof packet.NodeSerNo !== "string" ||
      packet.SlaveAddr === undefined ||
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

  async close(): Promise<void> {
    await Promise.all([
      this.rawPacketWriter.flush(),
      this.deadLetterWriter.flush(),
      this.readingsWriter.flush(),
    ]);
    await this.client.close();
  }
}
