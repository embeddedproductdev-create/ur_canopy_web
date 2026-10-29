import { MongoClient, ObjectId, type ChangeStream, type Collection, type Document } from "mongodb";
import type { RegisterDefinition } from "@energy/contracts";
import { applyAcknowledgedToMeter } from "./meter-outcome.js";
import type { CommandWatcher, GatewayRecord, MeterStore, NewCommand } from "./ports.js";
import type { Claims, CommandRecord, CommandStatus, MeterRecord } from "./types.js";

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
    registerTemplate: (doc.registerTemplate ?? []) as RegisterDefinition[],
    enabled: doc.enabled !== false,
    ...(typeof doc.configStatus === "string"
      ? { configStatus: doc.configStatus as NonNullable<MeterRecord["configStatus"]> }
      : {}),
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt : new Date(0),
  };
}

/** MongoDB-backed MeterStore. Command resolution is watched through a change stream. */
export class MongoMeterStore implements MeterStore, CommandWatcher {
  private readonly waiters = new Map<string, Waiter[]>();
  private stream: ChangeStream | undefined;
  private closed = false;

  private constructor(
    private readonly client: MongoClient,
    private readonly gateways: Collection,
    private readonly meters: Collection,
    private readonly commands: Collection,
    private readonly sites: Collection,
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
      database.collection("sites"),
    );
    store.watchCommands();
    return store;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.stream?.close();
    await this.client.close();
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

  async listSites(claims: Claims) {
    const scoped = claims.role === "site_manager" || claims.role === "viewer";
    const filter: Document = {
      tenantId: claims.tenantId,
      ...(scoped ? { siteId: { $in: [...claims.siteIds] } } : {}),
    };
    return (await this.sites.find(filter).toArray()).map((site) => ({
      id: String(site.siteId),
      tenantId: claims.tenantId,
      name: String(site.name ?? site.siteId),
    }));
  }

  async getMeter(tenantId: string, meterId: string): Promise<MeterRecord | null> {
    const doc = await this.meters.findOne({ tenantId, meterId });
    return doc ? toMeter(doc) : null;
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

  async nextMsgSeqNo(GwySerNo: string): Promise<number> {
    const updated = await this.gateways.findOneAndUpdate(
      { GwySerNo },
      [{ $set: { msgSeq: { $mod: [{ $add: [{ $ifNull: ["$msgSeq", -1] }, 1] }, 65536] } } }],
      { returnDocument: "after" },
    );
    if (!updated) throw new Error(`Gateway ${GwySerNo} not found`);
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
