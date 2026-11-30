import { describe, expect, it } from "vitest";
import { decodeRegisterValue } from "./decode.js";

// DataType table of mqtt-rs485-node-v2.md: 0 FLOAT (IEEE 754 single, ABCD), 1 LONG_INVERSE (CDAB), 2 UINT16, 3 UINT32.
describe("raw register decoding by DataType", () => {
  it("decodes DataType 0 as an IEEE 754 single-precision float", () => {
    expect(decodeRegisterValue(0x3f80_0000, 0)).toBe(1);
    expect(decodeRegisterValue(0x4495_4000, 0)).toBe(1194);
    expect(decodeRegisterValue(1_150_631_936, 0)).toBe(1194);
    expect(decodeRegisterValue(0xc000_0000, 0)).toBe(-2);
    expect(decodeRegisterValue(0x0000_0000, 0)).toBe(0);
    expect(decodeRegisterValue(0x0000_0001, 0)).toBe(2 ** -149);
  });

  it("decodes DataType 1 (LONG_INVERSE) by swapping the two 16-bit words", () => {
    expect(decodeRegisterValue(0x0001_0002, 1)).toBe(0x0002_0001);
    expect(decodeRegisterValue(0xffff_0000, 1)).toBe(0x0000_ffff);
  });

  it("decodes DataType 2 as the low 16 bits and DataType 3 as the whole unsigned 32-bit value", () => {
    expect(decodeRegisterValue(0x0001_fffd, 2)).toBe(0xfffd);
    expect(decodeRegisterValue(0xffff_ffff, 3)).toBe(4_294_967_295);
  });

  it("accepts the DataType as the wire number or the name from the register map", () => {
    expect(decodeRegisterValue(0x3f80_0000, "FLOAT")).toBe(1);
    expect(decodeRegisterValue(0x0001_0002, "LONG_INVERSE")).toBe(0x0002_0001);
    expect(decodeRegisterValue(7, "UINT16")).toBe(7);
    expect(decodeRegisterValue(7, 3)).toBe(7);
  });

  it("rejects an unknown DataType instead of guessing", () => {
    expect(() => decodeRegisterValue(1, 4 as never)).toThrow(/Unsupported register DataType/);
    expect(() => decodeRegisterValue(1, "DOUBLE")).toThrow(/Unsupported register DataType/);
  });

  it("rejects a float that is NaN or infinite, which no meter can legitimately report", () => {
    expect(() => decodeRegisterValue(0x7fc0_0000, 0)).toThrow(/not a finite number/);
    expect(() => decodeRegisterValue(0x7f80_0000, 0)).toThrow(/not a finite number/);
    expect(() => decodeRegisterValue(0xff80_0000, 0)).toThrow(/not a finite number/);
  });

  it("rejects a raw value that is not an unsigned 32-bit integer", () => {
    expect(() => decodeRegisterValue(-1, 0)).toThrow(/unsigned 32-bit/);
    expect(() => decodeRegisterValue(2 ** 32, 3)).toThrow(/unsigned 32-bit/);
    expect(() => decodeRegisterValue(1.5, 3)).toThrow(/unsigned 32-bit/);
    expect(() => decodeRegisterValue("5", 3)).toThrow(/unsigned 32-bit/);
  });
});
