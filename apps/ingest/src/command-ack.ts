import type { ErrorSource, MeterCommandAcknowledgement } from "@energy/contracts";

export interface PendingMeterCommand {
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: 1;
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

/** RS485 v2 section 11: the gateway reports a 20 s node timeout as GATEWAY / -1 / NODE_COMM_TIMEOUT. */
function isGatewayTimeout(acknowledgement: MeterCommandAcknowledgement): boolean {
  return (
    errorSourceOf(acknowledgement) === "GATEWAY" &&
    Number(acknowledgement.ErrorCode) === -1 &&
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
