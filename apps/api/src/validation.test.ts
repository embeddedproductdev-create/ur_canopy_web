import { describe, expect, it } from "vitest";
import { nextMsgSeqNo, validateMeterInput } from "./validation.js";

const register = (ParamIdx: number) => ({
  ParamIdx,
  Available: 1,
  ModbusAddr: ParamIdx * 2,
  DataType: "FLOAT",
});

function input(overrides: Record<string, unknown> = {}) {
  return {
    GwySerNo: "GWY00013",
    NodeSerNo: "NODE00099",
    SlaveAddr: 5,
    Label: "Main incomer",
    RegCount: 2,
    RegisterMap: [register(1), register(2)],
    ...overrides,
  };
}

describe("validateMeterInput", () => {
  it("accepts a well-formed meter", () => {
    const result = validateMeterInput(input());
    expect(result.ok).toBe(true);
  });

  it("limits the label to 1-19 characters", () => {
    expect(validateMeterInput(input({ Label: "" })).ok).toBe(false);
    expect(validateMeterInput(input({ Label: "1234567890123456789" })).ok).toBe(true);
    const tooLong = validateMeterInput(input({ Label: "12345678901234567890" }));
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.errors.join(" ")).toMatch(/Label/);
  });

  it("requires RegCount between 1 and 26 and equal to the RegisterMap length", () => {
    expect(validateMeterInput(input({ RegCount: 3 })).ok).toBe(false);
    expect(validateMeterInput(input({ RegCount: 0, RegisterMap: [] })).ok).toBe(false);
    const twentySeven = Array.from({ length: 27 }, (_, i) => register(i));
    expect(validateMeterInput(input({ RegCount: 27, RegisterMap: twentySeven })).ok).toBe(false);
    const twentySix = Array.from({ length: 26 }, (_, i) => register(i));
    expect(validateMeterInput(input({ RegCount: 26, RegisterMap: twentySix })).ok).toBe(true);
  });

  it("requires unique ParamIdx values", () => {
    const result = validateMeterInput(input({ RegisterMap: [register(1), register(1)] }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(" ")).toMatch(/ParamIdx/);
  });

  it("requires a valid slave address and serial numbers", () => {
    expect(validateMeterInput(input({ SlaveAddr: 0 })).ok).toBe(false);
    expect(validateMeterInput(input({ SlaveAddr: 248 })).ok).toBe(false);
    expect(validateMeterInput(input({ SlaveAddr: "x" })).ok).toBe(false);
    expect(validateMeterInput(input({ GwySerNo: "" })).ok).toBe(false);
    expect(validateMeterInput(input({ NodeSerNo: undefined })).ok).toBe(false);
  });
});

describe("register data types", () => {
  it("stores DataType in lower case as the ingest decoder expects", () => {
    const result = validateMeterInput(
      input({ RegisterMap: [{ ParamIdx: 0, Available: 1, ModbusAddr: 0, DataType: "FLOAT32" }], RegCount: 1 }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.RegisterMap[0]?.DataType).toBe("FLOAT");
    expect(
      validateMeterInput(
        input({ RegisterMap: [{ ParamIdx: 0, Available: 1, ModbusAddr: 0, DataType: "INT16" }], RegCount: 1 }),
      ).ok,
    ).toBe(false);
  });

  it("requires ParamIdx values from 0 through 25", () => {
    expect(validateMeterInput(input({ RegisterMap: [register(0), register(25)], RegCount: 2 })).ok).toBe(true);
    expect(validateMeterInput(input({ RegisterMap: [register(26), register(1)], RegCount: 2 })).ok).toBe(false);
    expect(validateMeterInput(input({ RegisterMap: [register(-1)], RegCount: 1 })).ok).toBe(false);
  });
});

describe("nextMsgSeqNo", () => {
  it("wraps within 0 to 65535", () => {
    expect(nextMsgSeqNo(undefined)).toBe(0);
    expect(nextMsgSeqNo(0)).toBe(1);
    expect(nextMsgSeqNo(65534)).toBe(65535);
    expect(nextMsgSeqNo(65535)).toBe(0);
  });
});
