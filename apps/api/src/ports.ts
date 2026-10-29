import type { CommandRecord, CommandStatus, MeterRecord } from "./types.js";

export interface GatewayRecord {
  tenantId: string;
  siteId: string;
  GwySerNo: string;
}

export type NewCommand = Omit<CommandRecord, "commandId">;

export interface MeterStore {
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
  listCommands(tenantId: string, meterId: string): Promise<CommandRecord[]>;
  /** Allocates the next MsgSeqNo (0-65535, wrapping) for the gateway. */
  nextMsgSeqNo(GwySerNo: string): Promise<number>;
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

export interface CommandWatcher {
  /** Resolves with the command once it leaves pending; null when the wait times out. */
  waitForResolution(commandId: string, timeoutMs: number): Promise<CommandRecord | null>;
}

export interface CommandBus {
  publish(topic: string, payload: string): Promise<void>;
}
