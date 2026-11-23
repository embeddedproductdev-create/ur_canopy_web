import { createHash } from "node:crypto";
import {
  validatePacket,
  type DevicePacket,
} from "@energy/contracts";
import {
  resolveReceivedAt,
  systemClock,
  type Clock,
  type ClockEnvironment,
} from "./clock.js";
import { handlePacket, RejectPacketError } from "./handlers.js";
import type { DuplicatePacket, IngestStore, TenantSiteScope } from "./store.js";

export interface PipelineEnvironment extends ClockEnvironment {
  MQTT_URL?: string;
}

export interface PipelineContext {
  store: IngestStore;
  clock?: Clock;
  environment?: PipelineEnvironment;
}

export type ProcessingResult =
  | { status: "processed" }
  | { status: "duplicate" }
  | { status: "rejected"; reason: string }
  | { status: "unrouted" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableValue(value: unknown, parentKey?: string): unknown {
  if (Array.isArray(value)) {
    const values = value.map((item) => stableValue(item));
    if (parentKey === "Readings") {
      return values.sort((left, right) => {
      const leftIndex = isRecord(left) && typeof left.ParamIdx === "number" ? left.ParamIdx : 0;
        const rightIndex =
        isRecord(right) && typeof right.ParamIdx === "number" ? right.ParamIdx : 0;
        return leftIndex - rightIndex;
      });
    }
    return values;
  }
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => key !== "_simTs")
      .sort()
      .map((key) => [key, stableValue(value[key], key)]),
  );
}

export function packetFingerprint(packet: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify(stableValue(packet)))
    .digest("hex");
}

function validationReason(errors: readonly { instancePath: string; message?: string }[]): string {
  return errors
    .map((error) => `${error.instancePath || "/"} ${error.message ?? "is invalid"}`)
    .join("; ");
}

function getScopeOrUnknown(scope: TenantSiteScope | null): TenantSiteScope {
  return scope ?? { tenantId: null, siteId: null };
}

function getDuplicateIdentity(
  packet: DevicePacket,
  scope: TenantSiteScope,
  payloadHash: string,
  receivedAt: Date,
  firstSeenAt: Date,
): DuplicatePacket | null {
  const { GwySerNo, NodeSerNo, SlaveAddr, MsgSeqNo } = packet;
  if (
    typeof GwySerNo !== "string" ||
    typeof NodeSerNo !== "string" ||
    (typeof SlaveAddr !== "number" && typeof SlaveAddr !== "string") ||
    (typeof MsgSeqNo !== "number" && typeof MsgSeqNo !== "string")
  ) {
    return null;
  }
  return {
    ...scope,
    GwySerNo,
    NodeSerNo,
    SlaveAddr,
    MsgSeqNo,
    payloadHash,
    receivedAt,
    firstSeenAt,
  };
}

async function rejectPacket(
  context: PipelineContext,
  details: {
    tenantId: string | null;
    siteId: string | null;
    topic: string;
    payloadText: string;
    receivedAt: Date;
    reason: string;
    packet?: Record<string, unknown>;
  },
): Promise<ProcessingResult> {
  await context.store.insertDeadLetter({
    tenantId: details.tenantId,
    siteId: details.siteId,
    topic: details.topic,
    payloadText: details.payloadText,
    receivedAt: details.receivedAt,
    reason: details.reason,
    ...(details.packet?.JsonPacketID === undefined
      ? {}
      : { JsonPacketID: details.packet.JsonPacketID }),
    ...(typeof details.packet?.GwySerNo === "string"
      ? { GwySerNo: details.packet.GwySerNo }
      : {}),
  });
  return { status: "rejected", reason: details.reason };
}

export async function processIncomingMessage(
  topic: string,
  payload: Uint8Array,
  context: PipelineContext,
): Promise<ProcessingResult> {
  const clock = context.clock ?? systemClock;
  const environment = context.environment ?? process.env;
  const payloadText = Buffer.from(payload).toString("utf8");
  const topicMatch = /^([^/]+)\/message$/.exec(topic);
  const topicGateway = topicMatch?.[1];
  let packetValue: unknown;
  let parseReason: string | undefined;

  try {
    packetValue = JSON.parse(payloadText) as unknown;
  } catch (error) {
    parseReason = error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON";
  }

  const firstSeenAt = clock.now();
  let receivedAt = firstSeenAt;
  let clockReason: string | undefined;
  if (isRecord(packetValue)) {
    try {
      receivedAt = resolveReceivedAt(packetValue, clock, environment, receivedAt);
    } catch (error) {
      clockReason = error instanceof Error ? error.message : "Invalid simulated timestamp";
    }
  }

  const scope = getScopeOrUnknown(
    topicGateway ? await context.store.findGatewayScope(topicGateway) : null,
  );
  const rawHash = createHash("sha256").update(payload).digest("hex");
  await context.store.insertRawPacket({
    tenantId: scope.tenantId,
    siteId: scope.siteId,
    topic,
    payloadText,
    rawHash,
    receivedAt,
    ...(topicGateway === undefined ? {} : { GwySerNo: topicGateway }),
    ...(isRecord(packetValue) && typeof packetValue.JsonPacketID === "number"
      ? { JsonPacketID: packetValue.JsonPacketID }
      : {}),
  });

  const rejection = parseReason ?? clockReason;
  if (rejection) {
    return rejectPacket(context, {
      ...scope,
      topic,
      payloadText,
      receivedAt,
      reason: rejection,
      ...(isRecord(packetValue) ? { packet: packetValue } : {}),
    });
  }
  if (!topicGateway) {
    return rejectPacket(context, {
      ...scope,
      topic,
      payloadText,
      receivedAt,
      reason: "MQTT topic must be <GwySerNo>/message",
      ...(isRecord(packetValue) ? { packet: packetValue } : {}),
    });
  }

  const validation = validatePacket(packetValue);
  if (!validation.valid || !validation.packet) {
    return rejectPacket(context, {
      ...scope,
      topic,
      payloadText,
      receivedAt,
      reason: validationReason(validation.errors),
      ...(isRecord(packetValue) ? { packet: packetValue } : {}),
    });
  }
  const packet = validation.packet;
  if (packet.GwySerNo !== undefined && packet.GwySerNo !== topicGateway) {
    return rejectPacket(context, {
      ...scope,
      topic,
      payloadText,
      receivedAt,
      reason: "Packet gateway identity does not match its MQTT topic",
      packet,
    });
  }

  const fingerprint = packetFingerprint(packet);
  const duplicate = getDuplicateIdentity(
    packet,
    scope,
    fingerprint,
    receivedAt,
    firstSeenAt,
  );
  if (duplicate && !(await context.store.claimDuplicate(duplicate))) {
    return { status: "duplicate" };
  }

  try {
    const routed = await handlePacket(packet, {
      store: context.store,
      receivedAt,
    });
    if (!routed) {
      return rejectPacket(context, {
        ...scope,
        topic,
        payloadText,
        receivedAt,
        reason: `No handler is configured for JsonPacketID ${packet.JsonPacketID}`,
        packet,
      });
    }
    return { status: "processed" };
  } catch (error) {
    if (error instanceof RejectPacketError) {
      return rejectPacket(context, {
        ...scope,
        topic,
        payloadText,
        receivedAt,
        reason: error.message,
        packet,
      });
    }
    if (duplicate) await context.store.releaseDuplicate(duplicate);
    throw error;
  }
}
