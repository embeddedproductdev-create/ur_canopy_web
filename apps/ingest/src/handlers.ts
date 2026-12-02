import {
  packetRoutes,
  type DevicePacket,
  type EnergyMeterCommandErrorPacket,
  type MeterCommandAcknowledgement,
  type EnergyMeterReadingsPacket,
  type MeterIdentity,
  type NodeHeartbeatPacket,
  type PublishPeriodConfigAckPacket,
  type NodeProvisionPacket,
  type PacketHandlerName,
  type ParameterCatalogEntry,
  type RegisterDefinition,
} from "@energy/contracts";
import { decodeRegisterValue } from "./decode.js";
import { sumanAcState } from "./suman-ac.js";
import type { AcStateUpdate, AcUnitIdentity, IngestStore } from "./store.js";

export class RejectPacketError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RejectPacketError";
  }
}

export interface PacketContext {
  store: IngestStore;
  receivedAt: Date;
}

export type PacketHandler = (
  packet: DevicePacket,
  context: PacketContext,
) => Promise<void>;

async function handleNodeProvision(
  packet: NodeProvisionPacket,
  context: PacketContext,
): Promise<void> {
  const scope = await context.store.findGatewayScope(packet.GwySerNo);
  if (!scope) {
    throw new RejectPacketError("Provisioned node belongs to an unknown gateway");
  }
  await context.store.provisionNode({
    ...scope,
    GwySerNo: packet.GwySerNo,
    NodeSerNo: packet.NodeSerNo,
    ElementAddr: packet.ElementAddr,
    NodeType: packet.NodeType,
    receivedAt: context.receivedAt,
    ErrorCode: packet.ErrorCode,
    ErrorMsg: packet.ErrorMsg,
  });
}

async function handleNodeHeartbeat(
  packet: NodeHeartbeatPacket,
  context: PacketContext,
): Promise<void> {
  const scope = await context.store.findGatewayScope(packet.GwySerNo);
  if (!scope) {
    throw new RejectPacketError("Heartbeat belongs to an unknown gateway");
  }
  await context.store.updateNodeHeartbeat({
    ...scope,
    heartbeat: packet,
    receivedAt: context.receivedAt,
  });
}

async function handlePublishPeriodAck(
  packet: PublishPeriodConfigAckPacket,
  context: PacketContext,
): Promise<void> {
  const scope = await context.store.findGatewayScope(packet.GwySerNo);
  if (!scope) {
    throw new RejectPacketError("Publish-period acknowledgement belongs to an unknown gateway");
  }
  await context.store.acknowledgeNodePublishPeriod({
    ...scope,
    packet,
    receivedAt: context.receivedAt,
  });
}

function isPublishPeriodAck(
  packet: DevicePacket,
): packet is PublishPeriodConfigAckPacket {
  return (
    packet.JsonPacketID === 107 &&
    "ErrorCode" in packet &&
    typeof packet.ErrorCode === "number" &&
    typeof packet.ErrorMsg === "string"
  );
}

function getIdentity(packet: DevicePacket): MeterIdentity {
  const { GwySerNo, NodeSerNo, SlaveAddr } = packet;
  if (
    typeof GwySerNo !== "string" ||
    typeof NodeSerNo !== "string" ||
    (typeof SlaveAddr !== "string" && typeof SlaveAddr !== "number")
  ) {
    throw new RejectPacketError("Packet is missing gateway, node, or slave identity");
  }
  return { GwySerNo, NodeSerNo, SlaveAddr };
}

/**
 * An AC packet names its unit by gateway serial and, for a node AC, node serial. A packet without a node
 * serial belongs to an AC attached to the gateway itself, which is registered with the gateway serial as
 * its node serial. A slave address is passed on only if the packet has one.
 */
function getAcIdentity(packet: DevicePacket): AcUnitIdentity {
  const { GwySerNo, NodeSerNo, SlaveAddr } = packet as unknown as Record<string, unknown>;
  if (typeof GwySerNo !== "string") {
    throw new RejectPacketError("AC packet is missing the gateway serial number");
  }
  return {
    GwySerNo,
    // The node serial is optional (an AC on the gateway itself has none): never invent one.
    ...(typeof NodeSerNo === "string" ? { NodeSerNo } : {}),
    ...(typeof SlaveAddr === "string" || typeof SlaveAddr === "number" ? { SlaveAddr } : {}),
  };
}

function isMeterCommandErrorAck(
  packet: DevicePacket,
): packet is EnergyMeterCommandErrorPacket {
  return (
    packet.JsonPacketID === 151 &&
    !("RegisterMap" in packet) &&
    typeof packet.ErrorCode === "number" &&
    typeof packet.ErrorMsg === "string"
  );
}

async function handleEnergyMeterAck(
  packet: MeterCommandAcknowledgement,
  context: PacketContext,
): Promise<void> {
  if (packet.MsgSeqNo === undefined) {
    throw new RejectPacketError("Meter acknowledgement is missing MsgSeqNo");
  }
  const matched = await context.store.acknowledgeMeterCommand(
    packet,
    context.receivedAt,
  );
  if (!matched) {
    throw new RejectPacketError(
      "No pending meter command matches acknowledgement identity and MsgSeqNo",
    );
  }
}

function isAvailable(value: number | boolean | undefined): boolean {
  return value !== 0 && value !== false;
}

function isRegisterDefinition(value: unknown): value is RegisterDefinition {
  if (typeof value !== "object" || value === null) return false;
  const register = value as Record<string, unknown>;
  return (
    typeof register.ParamIdx === "number" &&
    (typeof register.Available === "number" ||
      typeof register.Available === "boolean") &&
    typeof register.ModbusAddr === "number" &&
    typeof register.DataType === "string"
  );
}

function isParameterEntry(value: unknown): value is ParameterCatalogEntry {
  if (typeof value !== "object" || value === null) return false;
  const parameter = value as Record<string, unknown>;
  return (
    typeof parameter.ParamIdx === "number" &&
    typeof parameter.key === "string" &&
    typeof parameter.unit === "string"
  );
}

async function handleEnergyMeterReadings(
  packet: EnergyMeterReadingsPacket,
  context: PacketContext,
): Promise<void> {
  const identity = getIdentity(packet);
  if (!Array.isArray(packet.Readings)) {
    throw new RejectPacketError("Meter readings packet is missing Readings");
  }

  const meter = await context.store.findMeter(identity);
  if (!meter) {
    throw new RejectPacketError("No meter matches the packet device identity");
  }
  if (
    meter.ElementAddr !== packet.ElementAddr ||
    (meter.NodeType !== undefined && meter.NodeType !== packet.NodeType)
  ) {
    throw new RejectPacketError("Packet node address or type does not match the provisioned meter");
  }
  if (typeof meter.meterId !== "string" || !Array.isArray(meter.registerTemplate)) {
    throw new Error("Meter document has no usable register template");
  }

  if (!meter.registerTemplate.every(isRegisterDefinition)) {
    throw new Error("Meter register template contains an invalid mapping");
  }
  const template = meter.registerTemplate;
  if (packet.ErrorCode !== 0) {
    await context.store.updateMeterCommunication({
      tenantId: meter.tenantId,
      siteId: meter.siteId,
      meterId: meter.meterId,
      ...identity,
      ElementAddr: packet.ElementAddr,
      NodeType: packet.NodeType,
      status: "communication_lost",
      receivedAt: context.receivedAt,
      ErrorCode: packet.ErrorCode,
      ErrorMsg: packet.ErrorMsg,
    });
    return;
  }
  if (packet.Readings.length === 0) {
    throw new RejectPacketError("A successful meter poll must include at least one reading");
  }

  const parameters = await context.store.findParameterCatalog(meter);
  const parameterByIndex = new Map<number, ParameterCatalogEntry>();
  for (const parameter of parameters) {
    if (!isParameterEntry(parameter)) {
      throw new Error("Parameter catalog contains an invalid entry");
    }
    parameterByIndex.set(parameter.ParamIdx, parameter);
  }
  const registerByIndex = new Map(
    template.map((register) => [register.ParamIdx, register]),
  );
  /** The v2 document names the register index ParamIdx, the Addendum v1.1 names it Idx. */
  const indexOf = (reading: { ParamIdx?: unknown; Idx?: unknown }): unknown => reading.ParamIdx ?? reading.Idx;
  const values: Record<string, number | null> = {};
  const seenParamIdx = new Set<number>();

  for (const reading of packet.Readings) {
    const paramIdx = indexOf(reading);
    if (
      typeof paramIdx !== "number" ||
      (reading.Available !== 0 && reading.Available !== 1) ||
      !Number.isInteger(reading.Raw) ||
      reading.Raw < 0 ||
      reading.Raw > 0xffff_ffff
    ) {
      throw new RejectPacketError("Reading is missing valid ParamIdx, Available, or Raw");
    }

    if (seenParamIdx.has(paramIdx)) {
      throw new RejectPacketError(`Duplicate reading ParamIdx ${paramIdx}`);
    }
    seenParamIdx.add(paramIdx);
    const register = registerByIndex.get(paramIdx);
    const parameter = parameterByIndex.get(paramIdx);
    if (!register || !parameter) {
      throw new RejectPacketError(
        `No register and parameter catalog mapping exists for ParamIdx ${paramIdx}`,
      );
    }
    if (reading.ModbusAddr !== undefined && reading.ModbusAddr !== register.ModbusAddr) {
      throw new RejectPacketError(
        `ModbusAddr does not match the register map for ParamIdx ${paramIdx}`,
      );
    }

    if (!isAvailable(reading.Available) || !isAvailable(register.Available)) {
      values[parameter.key] = null;
      continue;
    }
    try {
      values[parameter.key] = decodeRegisterValue(
        reading.Raw,
        register.DataType,
      );
    } catch (error) {
      throw new RejectPacketError(
        `Unable to decode ParamIdx ${paramIdx}: ${
          error instanceof Error ? error.message : "invalid register value"
        }`,
      );
    }
  }

  await context.store.insertReadings([
    {
      tenantId: meter.tenantId,
      siteId: meter.siteId,
      meterId: meter.meterId,
      ElementAddr: packet.ElementAddr,
      NodeType: packet.NodeType,
      Label: packet.Label,
      ...identity,
      JsonPacketID: packet.JsonPacketID,
      MsgSeqNo: packet.MsgSeqNo,
      receivedAt: context.receivedAt,
      values,
    },
  ]);
  await context.store.updateMeterCommunication({
    tenantId: meter.tenantId,
    siteId: meter.siteId,
    meterId: meter.meterId,
    ...identity,
    ElementAddr: packet.ElementAddr,
    NodeType: packet.NodeType,
    status: "online",
    receivedAt: context.receivedAt,
    ErrorCode: packet.ErrorCode,
    ErrorMsg: packet.ErrorMsg,
  });
}

/**
 * AC state reports: 13/113 answer a command, 4/104 say the unit was changed by hand or remote.
 * The unit is found by gateway, node and slave address; the state is appended to the AC history.
 */
async function handleAcState(
  packet: DevicePacket,
  context: PacketContext,
  source: AcStateUpdate["source"],
): Promise<void> {
  const identity = getAcIdentity(packet);
  const state = (packet as { currACState?: unknown }).currACState;
  if (typeof state !== "object" || state === null || Array.isArray(state)) {
    throw new RejectPacketError("AC packet is missing currACState");
  }
  const unit = await context.store.findAcUnit(identity);
  if (!unit) {
    throw new RejectPacketError(
      `No AC unit matches gateway ${identity.GwySerNo}, node ${identity.NodeSerNo}, slave ${identity.SlaveAddr}`,
    );
  }
  await context.store.recordAcState({
    unit,
    JsonPacketID: packet.JsonPacketID,
    source,
    currACState: state as Record<string, unknown>,
    receivedAt: context.receivedAt,
  });
}

/**
 * Periodic status of a Suman AC controller (packet 157). Several devices share one RS485 node, so the slave
 * address is part of the identity and a packet without one cannot be matched.
 */
async function handleSumanAcStatus(packet: DevicePacket, context: PacketContext): Promise<void> {
  const identity = getAcIdentity(packet);
  if (identity.SlaveAddr === undefined) {
    throw new RejectPacketError("Suman AC status is missing the slave address");
  }
  const unit = await context.store.findAcUnit(identity);
  if (!unit) {
    throw new RejectPacketError(
      `No AC unit matches gateway ${identity.GwySerNo}, node ${identity.NodeSerNo}, slave ${identity.SlaveAddr}`,
    );
  }
  await context.store.recordAcState({
    unit,
    JsonPacketID: packet.JsonPacketID,
    source: "periodic",
    currACState: sumanAcState(packet as unknown as Record<string, unknown>),
    receivedAt: context.receivedAt,
  });
}

async function unsupportedPacketHandler(
  packet: DevicePacket,
): Promise<void> {
  throw new RejectPacketError(
    `JsonPacketID ${packet.JsonPacketID} has no implemented packet handler`,
  );
}

const handlers: Record<PacketHandlerName, PacketHandler> = {
  nodeProvision: (packet, context) => {
    if (packet.JsonPacketID !== 100) {
      throw new Error("Node provisioning route received another packet type");
    }
    return handleNodeProvision(packet, context);
  },
  nodeHeartbeat: (packet, context) => {
    if (packet.JsonPacketID !== 106) {
      throw new Error("Node heartbeat route received another packet type");
    }
    return handleNodeHeartbeat(packet, context);
  },
  publishPeriodConfigAck: (packet, context) => {
    if (!isPublishPeriodAck(packet)) {
      throw new RejectPacketError("Publish-period route requires an acknowledgement");
    }
    return handlePublishPeriodAck(packet, context);
  },
  energyMeterCommand: (packet, context) => {
    if (!isMeterCommandErrorAck(packet)) {
      throw new RejectPacketError(
        "Packet 151 from a device must be a gateway-side error acknowledgement",
      );
    }
    return handleEnergyMeterAck(packet, context);
  },
  energyMeterCommandAck: (packet, context) => {
    if (packet.JsonPacketID !== 160) {
      throw new Error("Energy meter acknowledgement route received another packet type");
    }
    return handleEnergyMeterAck(packet, context);
  },
  energyMeterReadings: (packet, context) => {
    if (packet.JsonPacketID !== 152 && packet.JsonPacketID !== 153) {
      throw new Error("Energy meter readings route received another packet type");
    }
    return handleEnergyMeterReadings(packet, context);
  },
  // 3/103 are cloud-to-device commands: a device never sends them, so they stay unsupported here.
  acCommand: unsupportedPacketHandler,
  acCommandAck: (packet, context) => handleAcState(packet, context, "command_ack"),
  acManualRemoteEvent: (packet, context) => handleAcState(packet, context, "manual_remote"),
  groupCommandAck: unsupportedPacketHandler,
  sumanAcStatus: handleSumanAcStatus,
};

export async function handlePacket(
  packet: DevicePacket,
  context: PacketContext,
): Promise<boolean> {
  const route = packetRoutes[packet.JsonPacketID];
  if (!route) return false;
  await handlers[route](packet, context);
  return true;
}
