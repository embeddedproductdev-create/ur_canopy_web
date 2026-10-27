import { describe, expect, it } from "vitest";
import { errorCodeTables, packetRoutes, validatePacket } from "./index.js";

const identity = {
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  SlaveAddr: 1,
  MsgSeqNo: 7,
};

const samples: unknown[] = [
  {
    JsonPacketID: 151,
    Action: "ADD",
    Label: "Sample meter",
    RegCount: 1,
    RegisterMap: [
      { ParamIdx: 1, Available: 1, ModbusAddr: 0, DataType: "float32" },
    ],
  },
  {
    JsonPacketID: 160,
    ...identity,
    ErrorSource: "GATEWAY",
    ErrorCode: 0,
    ErrorMsg: "",
    Rssi: -72,
  },
  {
    JsonPacketID: 152,
    ...identity,
    ErrorCode: 0,
    ErrorMsg: "",
    Readings: [{ Idx: 1, Available: 1, Raw: [16_256, 0] }],
  },
  {
    JsonPacketID: 153,
    ...identity,
    ErrorCode: 0,
    ErrorMsg: "",
    Readings: [{ Idx: 2, Available: 0, Raw: 0 }],
  },
  { JsonPacketID: 3, currACState: { AmbientTemperature: 24.5 } },
  { JsonPacketID: 103, currACState: { AmbientTemperature: 25 } },
  { JsonPacketID: 13, currACState: { AmbientTemperature: 24 } },
  { JsonPacketID: 113, currACState: { AmbientTemperature: 23 } },
  { JsonPacketID: 4, currACState: { AmbientTemperature: 22 } },
  { JsonPacketID: 104, currACState: { AmbientTemperature: 21 } },
  { JsonPacketID: 119, Seq: 10 },
  { JsonPacketID: 120, Seq: "11" },
  { JsonPacketID: 20, Seq: 12 },
  { JsonPacketID: 21, Seq: "13" },
];

describe("packet contracts", () => {
  it.each(samples)("validates sample packet %#", (sample) => {
    expect(validatePacket(sample).valid).toBe(true);
  });

  it("accepts extra packet and state fields", () => {
    expect(
      validatePacket({
        JsonPacketID: 3,
        currACState: { AmbientTemperature: 23, VendorField: "kept" },
        FuturePacketField: true,
      }).valid,
    ).toBe(true);
  });

  it.each([
    null,
    {},
    { JsonPacketID: 999 },
    { JsonPacketID: 151, Label: "A label that exceeds nineteen" },
    { JsonPacketID: 151, RegCount: 31 },
    { JsonPacketID: 160, ...identity, ErrorSource: "OTHER", ErrorCode: 0 },
    {
      JsonPacketID: 152,
      ...identity,
      Readings: [{ Idx: 1, Available: 1 }],
    },
    { JsonPacketID: 3, currACState: null },
    { JsonPacketID: 119 },
  ])("rejects malformed packet %#", (sample) => {
    expect(validatePacket(sample).valid).toBe(false);
  });

  it("routes each configured packet ID and keeps error tables per source", () => {
    expect(packetRoutes[160]).toBe("energyMeterCommandAck");
    expect(packetRoutes[152]).toBe("energyMeterReadings");
    expect(packetRoutes[119]).toBe("groupCommandAck");
    expect(errorCodeTables).toEqual({ GATEWAY: {}, NODE: {} });
  });
});
