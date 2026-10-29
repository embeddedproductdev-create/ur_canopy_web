import type {
  AcPacket,
  DevicePacket,
  EnergyMeterAckPacket,
  EnergyMeterReadingsPacket,
} from "./types.js";
import { validatePacket } from "./validator.js";

export function buildPacket<T extends DevicePacket>(packet: T): T {
  const validation = validatePacket(packet);
  if (!validation.valid) {
    const reason = validation.errors
      .map((error) => `${error.instancePath || "/"} ${error.message ?? "is invalid"}`)
      .join("; ");
    throw new Error(`Generated packet does not match its contract: ${reason}`);
  }
  return packet;
}

export function buildEnergyReadingPacket(
  packet: EnergyMeterReadingsPacket,
): EnergyMeterReadingsPacket {
  return buildPacket(packet);
}

export function buildEnergyMeterAckPacket(
  packet: EnergyMeterAckPacket,
): EnergyMeterAckPacket {
  return buildPacket(packet);
}

export function buildAcPacket(packet: AcPacket): AcPacket {
  return buildPacket(packet);
}
