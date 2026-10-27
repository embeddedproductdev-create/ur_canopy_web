import {
  packetRoutes,
  type DevicePacket,
  type EnergyMeterAckPacket,
  type EnergyMeterReadingsPacket,
  type MeterIdentity,
  type PacketHandlerName,
  type ParameterCatalogEntry,
  type RegisterDefinition,
} from "@energy/contracts";
import { decodeRegisterValue } from "./decode.js";
import type { IngestStore } from "./store.js";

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

async function handleEnergyMeterAck(
  packet: EnergyMeterAckPacket,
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
    typeof parameter.unit === "string" &&
    typeof parameter.group === "string" &&
    typeof parameter.rollupType === "string"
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
  if (typeof meter.meterId !== "string" || !Array.isArray(meter.registerTemplate)) {
    throw new Error("Meter document has no usable register template");
  }

  if (!meter.registerTemplate.every(isRegisterDefinition)) {
    throw new Error("Meter register template contains an invalid mapping");
  }
  const template = meter.registerTemplate;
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
  const values: Record<string, number | null> = {};

  for (const reading of packet.Readings) {
    if (
      typeof reading.Idx !== "number" ||
      (typeof reading.Available !== "number" &&
        typeof reading.Available !== "boolean") ||
      !Object.hasOwn(reading, "Raw")
    ) {
      throw new RejectPacketError("Reading is missing Idx, Available, or Raw");
    }

    const register = registerByIndex.get(reading.Idx);
    const parameter = parameterByIndex.get(reading.Idx);
    if (!register || !parameter) {
      throw new RejectPacketError(
        `No register and parameter catalog mapping exists for ParamIdx ${reading.Idx}`,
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
        `Unable to decode ParamIdx ${reading.Idx}: ${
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
      ...identity,
      JsonPacketID: packet.JsonPacketID,
      ...(packet.MsgSeqNo === undefined ? {} : { MsgSeqNo: packet.MsgSeqNo }),
      receivedAt: context.receivedAt,
      values,
    },
  ]);
}

async function stubHandler(): Promise<void> {
  return;
}

const handlers: Record<PacketHandlerName, PacketHandler> = {
  energyMeterCommand: stubHandler,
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
  acCommand: stubHandler,
  acCommandAck: stubHandler,
  acManualRemoteEvent: stubHandler,
  groupCommandAck: stubHandler,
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
