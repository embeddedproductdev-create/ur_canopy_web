function isByteArray(values: unknown[]): values is number[] {
  return values.every(
    (value) =>
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 0xff,
  );
}

function wordsToBytes(raw: unknown, dataType: string): Uint8Array {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    if (raw < 0 || raw > 0xffff) {
      throw new Error("Register value is outside the unsigned 16-bit range");
    }
    return new Uint8Array([raw >>> 8, raw & 0xff]);
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("Raw register value must be an integer or a non-empty word array");
  }

  const expectedBytes: Record<string, number> = {
    float32: 4,
    int32: 4,
    uint32: 4,
    float64: 8,
    int16: 2,
    uint16: 2,
    int8: 1,
    uint8: 1,
  };
  const byteWidth = expectedBytes[dataType];
  if (
    byteWidth === raw.length &&
    isByteArray(raw)
  ) {
    return Uint8Array.from(raw);
  }

  const bytes = new Uint8Array(raw.length * 2);
  raw.forEach((word, index) => {
    if (typeof word !== "number" || !Number.isInteger(word) || word < 0 || word > 0xffff) {
      throw new Error("Raw register words must be unsigned 16-bit integers");
    }
    bytes[index * 2] = word >>> 8;
    bytes[index * 2 + 1] = word & 0xff;
  });
  return bytes;
}

export function decodeRegisterValue(raw: unknown, dataType: string): number {
  const normalizedType = dataType.trim().toLowerCase();
  if (typeof raw === "number" && Number.isFinite(raw)) {
    switch (normalizedType) {
      case "float32":
      case "float64":
        return raw;
      case "int8":
        return (raw << 24) >> 24;
      case "uint8":
        return raw & 0xff;
      case "int16":
        return (raw << 16) >> 16;
      case "uint16":
        return raw & 0xffff;
      case "int32":
        return raw | 0;
      case "uint32":
        return raw >>> 0;
    }
  }

  const bytes = wordsToBytes(raw, normalizedType);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (normalizedType) {
    case "float32":
      if (bytes.byteLength < 4) throw new Error("float32 requires two registers");
      return view.getFloat32(0, false);
    case "float64":
      if (bytes.byteLength < 8) throw new Error("float64 requires four registers");
      return view.getFloat64(0, false);
    case "int8":
      return view.getInt8(bytes.byteLength - 1);
    case "uint8":
      return view.getUint8(bytes.byteLength - 1);
    case "int16":
      return view.getInt16(bytes.byteLength - 2, false);
    case "uint16":
      return view.getUint16(bytes.byteLength - 2, false);
    case "int32":
      if (bytes.byteLength < 4) throw new Error("int32 requires two registers");
      return view.getInt32(0, false);
    case "uint32":
      if (bytes.byteLength < 4) throw new Error("uint32 requires two registers");
      return view.getUint32(0, false);
    default:
      throw new Error(`Unsupported register DataType: ${dataType}`);
  }
}
