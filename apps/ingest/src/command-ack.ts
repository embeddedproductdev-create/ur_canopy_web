import type { EnergyMeterAckPacket } from "@energy/contracts";

export interface PendingMeterCommand {
  GwySerNo: string;
  NodeSerNo: string;
  SlaveAddr: number | string;
  MsgSeqNo: number | string;
  status: string;
  [key: string]: unknown;
}

export function matchesPendingMeterCommand(
  command: PendingMeterCommand,
  acknowledgement: EnergyMeterAckPacket,
): boolean {
  return Object.entries(pendingMeterCommandFilter(acknowledgement)).every(
    ([field, value]) => command[field] === value,
  );
}

export function pendingMeterCommandFilter(
  acknowledgement: EnergyMeterAckPacket,
): Record<string, unknown> {
  return {
    GwySerNo: acknowledgement.GwySerNo,
    NodeSerNo: acknowledgement.NodeSerNo,
    SlaveAddr: acknowledgement.SlaveAddr,
    MsgSeqNo: acknowledgement.MsgSeqNo,
    status: "pending",
  };
}

export function meterCommandAcknowledgementUpdate(
  acknowledgement: EnergyMeterAckPacket,
  receivedAt: Date,
): Record<string, unknown> {
  return {
    status: Number(acknowledgement.ErrorCode) === 0 ? "acknowledged" : "failed",
    acknowledgedAt: receivedAt,
    errorSource: acknowledgement.ErrorSource,
    errorCode: acknowledgement.ErrorCode,
    errorMsg: acknowledgement.ErrorMsg,
    rssi: acknowledgement.Rssi,
  };
}
