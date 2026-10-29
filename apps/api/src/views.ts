import type { CommandRecord, MeterRecord } from "./types.js";

export interface MeterView {
  id: string;
  tenantId: string;
  siteId: string;
  siteName: string;
  gatewaySerial: string;
  nodeSerial: string;
  slaveAddress: number;
  label: string;
  status: "online" | "offline";
  enabled: boolean;
  configStatus: string;
  lastSeen: string;
  registers: Array<{ ParamIdx: number; Available: 0 | 1; ModbusAddr: number; DataType: string }>;
}

export interface CommandView {
  id: string;
  meterId: string;
  action: string;
  status: "pending" | "success" | "error" | "timeout";
  message: string | null;
  msgSeqNo: number;
  createdAt: string;
  acknowledgedAt: string | null;
  errorSource: string | null;
  errorCode: number | string | null;
}

export function toMeterView(meter: MeterRecord): MeterView {
  return {
    id: meter.meterId,
    tenantId: meter.tenantId,
    siteId: meter.siteId,
    siteName: meter.siteName ?? meter.siteId,
    gatewaySerial: meter.GwySerNo,
    nodeSerial: meter.NodeSerNo,
    slaveAddress: meter.SlaveAddr,
    label: meter.label ?? meter.meterId,
    status: meter.enabled ? "online" : "offline",
    enabled: meter.enabled,
    configStatus: meter.configStatus ?? "ok",
    lastSeen: meter.updatedAt.toISOString(),
    registers: meter.registerTemplate.map((register) => ({
      ParamIdx: register.ParamIdx,
      Available: register.Available === 0 || register.Available === false ? 0 : 1,
      ModbusAddr: register.ModbusAddr,
      DataType: register.DataType.toUpperCase(),
    })),
  };
}

export function toCommandView(command: CommandRecord, message: string | null = null): CommandView {
  const status =
    command.status === "acknowledged" ? "success" : command.status === "failed" ? "error" : command.status;
  return {
    id: command.commandId,
    meterId: command.meterId,
    action: command.Action,
    status,
    message,
    msgSeqNo: command.MsgSeqNo,
    createdAt: command.createdAt.toISOString(),
    acknowledgedAt: command.acknowledgedAt?.toISOString() ?? null,
    errorSource: command.errorSource ?? null,
    errorCode: command.errorCode ?? null,
  };
}
