import type { RegisterDataType, WireDataType } from "@energy/contracts";

function dataTypeCode(dataType: RegisterDataType | WireDataType | string): WireDataType {
  if (typeof dataType === "number") {
    if (dataType === 0 || dataType === 1 || dataType === 2 || dataType === 3) {
      return dataType;
    }
    throw new Error(`Unsupported register DataType: ${dataType}`);
  }

  switch (dataType.trim().toUpperCase()) {
    case "FLOAT":
    case "FLOAT32":
      return 0;
    case "LONG_INVERSE":
      return 1;
    case "UINT16":
      return 2;
    case "UINT32":
      return 3;
    default:
      throw new Error(`Unsupported register DataType: ${dataType}`);
  }
}

export function decodeRegisterValue(
  raw: unknown,
  dataType: RegisterDataType | WireDataType | string,
): number {
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 0 ||
    raw > 0xffff_ffff
  ) {
    throw new Error("Raw register value must be an unsigned 32-bit integer");
  }

  switch (dataTypeCode(dataType)) {
    case 0: {
      const buffer = new ArrayBuffer(4);
      const view = new DataView(buffer);
      view.setUint32(0, raw, false);
      const value = view.getFloat32(0, false);
      if (!Number.isFinite(value)) {
        throw new Error("FLOAT register value is not a finite number (NaN or infinity)");
      }
      return value;
    }
    case 1:
      return (((raw & 0xffff) << 16) | (raw >>> 16)) >>> 0;
    case 2:
      return raw & 0xffff;
    case 3:
      return raw >>> 0;
  }
}
