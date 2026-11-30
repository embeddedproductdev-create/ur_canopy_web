import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";
import packetSchema from "./data/packet-schemas.json" with { type: "json" };
import routes from "./data/packet-routes.json" with { type: "json" };
import errorCodes from "./data/error-codes.json" with { type: "json" };
import type { DevicePacket, ErrorSource, PacketHandlerName } from "./types.js";

const ajv = new Ajv({ allErrors: true, strict: false });
const validatePacketSchema: ValidateFunction = ajv.compile(packetSchema);

const knownHandlerNames: readonly PacketHandlerName[] = [
  "nodeProvision",
  "nodeHeartbeat",
  "publishPeriodConfigAck",
  "energyMeterCommand",
  "energyMeterCommandAck",
  "energyMeterReadings",
  "acCommand",
  "acCommandAck",
  "acManualRemoteEvent",
  "groupCommandAck",
  "sumanAcStatus",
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

function protocolConstraintErrors(input: unknown): ErrorObject[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return [];
  const packet = input as Record<string, unknown>;
  const errors: ErrorObject[] = [];
  const addError = (instancePath: string, message: string): void => {
    errors.push({
      instancePath,
      schemaPath: "",
      keyword: "protocolConstraint",
      params: {},
      message,
    });
  };

  if (packet.JsonPacketID === 151 && Array.isArray(packet.RegisterMap)) {
    if (packet.RegCount !== packet.RegisterMap.length) {
      addError("/RegCount", "must equal the RegisterMap length");
    }
    const indices = packet.RegisterMap
      .filter(
        (register): register is Record<string, unknown> =>
          typeof register === "object" && register !== null && !Array.isArray(register),
      )
      .map((register) => register.ParamIdx);
    if (new Set(indices).size !== indices.length) {
      addError("/RegisterMap", "must not contain duplicate ParamIdx values");
    }
  }

  if (
    (packet.JsonPacketID === 152 || packet.JsonPacketID === 153) &&
    Array.isArray(packet.Readings) &&
    packet.ReadingCount !== undefined &&
    packet.ReadingCount !== packet.Readings.length
  ) {
    addError("/ReadingCount", "must equal the Readings length");
  }

  return errors;
}

export function validatePacket(input: unknown): PacketValidation {
  const valid = validatePacketSchema(input);
  if (!valid) {
    return { valid: false, errors: validatePacketSchema.errors ?? [] };
  }
  const errors = protocolConstraintErrors(input);
  if (errors.length > 0) return { valid: false, errors };

  return {
    valid: true,
    packet: input as DevicePacket,
    errors: [],
  };
}

export function isDevicePacket(input: unknown): input is DevicePacket {
  return validatePacket(input).valid;
}
