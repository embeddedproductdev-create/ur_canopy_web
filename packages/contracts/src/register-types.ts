import type { RegisterDataType, WireDataType } from "./types.js";

const wireDataTypes: Readonly<Record<RegisterDataType, WireDataType>> = {
  FLOAT: 0,
  LONG_INVERSE: 1,
  UINT16: 2,
  UINT32: 3,
};

const registerDataTypes: Readonly<Record<WireDataType, RegisterDataType>> = {
  0: "FLOAT",
  1: "LONG_INVERSE",
  2: "UINT16",
  3: "UINT32",
};

export function normalizeRegisterDataType(value: string): RegisterDataType | null {
  switch (value.trim().toUpperCase()) {
    case "FLOAT":
    case "FLOAT32":
      return "FLOAT";
    case "LONG_INVERSE":
      return "LONG_INVERSE";
    case "UINT16":
      return "UINT16";
    case "UINT32":
      return "UINT32";
    default:
      return null;
  }
}

export function toWireDataType(dataType: RegisterDataType): WireDataType {
  return wireDataTypes[dataType];
}

export function fromWireDataType(dataType: WireDataType): RegisterDataType {
  return registerDataTypes[dataType];
}

export function toWireAction(action: "ADD" | "UPDATE" | "REMOVE"): 0 | 1 | 2 {
  switch (action) {
    case "ADD":
      return 0;
    case "UPDATE":
      return 1;
    case "REMOVE":
      return 2;
  }
}
