import type { ErrorSource, MeterCommandAcknowledgement, Rs485NodeType } from "@energy/contracts";

export interface PendingMeterCommand {
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: Rs485NodeType;
  MsgSeqNo: number;
  status: string;
  [key: string]: unknown;
}

export function matchesPendingMeterCommand(
  command: PendingMeterCommand,
  acknowledgement: MeterCommandAcknowledgement,
): boolean {
  return Object.entries(pendingMeterCommandFilter(acknowledgement)).every(
    ([field, value]) => command[field] === value,
  );
}

export function pendingMeterCommandFilter(
  acknowledgement: MeterCommandAcknowledgement,
): Record<string, unknown> {
  return {
    GwySerNo: acknowledgement.GwySerNo,
    NodeSerNo: acknowledgement.NodeSerNo,
    ElementAddr: acknowledgement.ElementAddr,
    NodeType: acknowledgement.NodeType,
    MsgSeqNo: acknowledgement.MsgSeqNo,
    status: "pending",
  };
}

/** RS485 v2 section 11: an ACK without ErrorSource is node-side. */
function errorSourceOf(acknowledgement: MeterCommandAcknowledgement): ErrorSource {
  return acknowledgement.ErrorSource ?? "NODE";
}

/**
 * The gateway reports a node timeout as GATEWAY / NODE_COMM_TIMEOUT: code -1 in RS485 v2 section 11, code 8 in the
 * Addendum v1.1 (lte.h numbering).
 */
function isGatewayTimeout(acknowledgement: MeterCommandAcknowledgement): boolean {
  const code = Number(acknowledgement.ErrorCode);
  return (
    errorSourceOf(acknowledgement) === "GATEWAY" &&
    (code === -1 || code === 8) &&
    acknowledgement.ErrorMsg === "NODE_COMM_TIMEOUT"
  );
}

export function meterCommandAcknowledgementUpdate(
  acknowledgement: MeterCommandAcknowledgement,
  receivedAt: Date,
): Record<string, unknown> {
  const status = isGatewayTimeout(acknowledgement)
    ? "timeout"
    : Number(acknowledgement.ErrorCode) === 0
      ? "acknowledged"
      : "failed";
  return {
    status,
    acknowledgedAt: receivedAt,
    errorSource: errorSourceOf(acknowledgement),
    errorCode: acknowledgement.ErrorCode,
    errorMsg: acknowledgement.ErrorMsg,
  };
}
