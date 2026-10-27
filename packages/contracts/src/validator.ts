import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";
import packetSchema from "./data/packet-schemas.json" with { type: "json" };
import routes from "./data/packet-routes.json" with { type: "json" };
import errorCodes from "./data/error-codes.json" with { type: "json" };
import type { DevicePacket, ErrorSource, PacketHandlerName } from "./types.js";

const ajv = new Ajv({ allErrors: true, strict: false });
const validatePacketSchema: ValidateFunction = ajv.compile(packetSchema);

const knownHandlerNames: readonly PacketHandlerName[] = [
  "energyMeterCommand",
  "energyMeterCommandAck",
  "energyMeterReadings",
  "acCommand",
  "acCommandAck",
  "acManualRemoteEvent",
  "groupCommandAck",
];

const configuredRoutes: Record<number, PacketHandlerName> = {};
for (const [packetId, handler] of Object.entries(routes)) {
  if (
    typeof handler !== "string" ||
    !knownHandlerNames.includes(handler as PacketHandlerName)
  ) {
    throw new Error(`Invalid handler configured for packet ${packetId}`);
  }
  configuredRoutes[Number(packetId)] = handler as PacketHandlerName;
}
export const packetRoutes: Readonly<Record<number, PacketHandlerName>> =
  Object.freeze(configuredRoutes);

export const errorCodeTables: Readonly<
  Record<ErrorSource, Readonly<Record<string, string>>>
> = {
  GATEWAY: errorCodes.GATEWAY,
  NODE: errorCodes.NODE,
};

export interface PacketValidation {
  valid: boolean;
  packet?: DevicePacket;
  errors: readonly ErrorObject[];
}

export function validatePacket(input: unknown): PacketValidation {
  const valid = validatePacketSchema(input);
  if (!valid) {
    return { valid: false, errors: validatePacketSchema.errors ?? [] };
  }

  return {
    valid: true,
    packet: input as DevicePacket,
    errors: [],
  };
}

export function isDevicePacket(input: unknown): input is DevicePacket {
  return validatePacketSchema(input);
}
