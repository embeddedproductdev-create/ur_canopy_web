import type { EnergyMeterAckPacket } from "@energy/contracts";
import {
  matchesPendingMeterCommand,
  meterCommandAcknowledgementUpdate,
  type PendingMeterCommand,
} from "../../ingest/src/command-ack.js";
import { applyAcknowledgedToMeter } from "./meter-outcome.js";
import type { CommandWatcher, GatewayRecord, MeterStore, NewCommand } from "./ports.js";
import type { CommandRecord, CommandStatus, MeterRecord } from "./types.js";
import { nextMsgSeqNo } from "./validation.js";

type Waiter = (command: CommandRecord) => void;

/** In-memory MeterStore and CommandWatcher used by tests. */
export class MemoryMeterStore implements MeterStore, CommandWatcher {
  readonly meters = new Map<string, MeterRecord>();
  readonly commands = new Map<string, CommandRecord>();
  private readonly gateways: GatewayRecord[] = [];
  private readonly sequences = new Map<string, number>();
  private readonly waiters = new Map<string, Waiter[]>();
  private counter = 0;

  seedGateway(gateway: GatewayRecord): void {
    this.gateways.push(gateway);
  }

  seedMeter(meter: Omit<MeterRecord, "updatedAt"> & { updatedAt?: Date }): MeterRecord {
    const record: MeterRecord = { updatedAt: new Date(0), ...meter };
    this.meters.set(record.meterId, record);
    return record;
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

  async listCommands(tenantId: string, meterId: string): Promise<CommandRecord[]> {
    return [...this.commands.values()]
      .filter((c) => c.tenantId === tenantId && c.meterId === meterId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.MsgSeqNo - a.MsgSeqNo);
  }

  async nextMsgSeqNo(GwySerNo: string): Promise<number> {
    const next = nextMsgSeqNo(this.sequences.get(GwySerNo));
    this.sequences.set(GwySerNo, next);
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

  /** Mimics the ingest worker: match a 160 ack to a pending command and update it. */
  applyAck(ack: EnergyMeterAckPacket): boolean {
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
}
