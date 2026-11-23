import { describe, expect, it } from "vitest";
import { errorCodeTables, packetRoutes, validatePacket } from "./index.js";

const nodeIdentity = {
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  ElementAddr: 5,
  NodeType: 1,
};
const identity = {
  ...nodeIdentity,
  SlaveAddr: 1,
  MsgSeqNo: 7,
};

const samples: unknown[] = [
  {
    JsonPacketID: 151,
    ...identity,
    Action: 0,
    Label: "Sample meter",
    RegCount: 1,
    RegisterMap: [
      { ParamIdx: 0, Available: 1, ModbusAddr: 0, DataType: 0 },
    ],
  },
  {
    JsonPacketID: 160,
    ...nodeIdentity,
    MsgSeqNo: 7,
    ErrorCode: 0,
    ErrorMsg: "SUCCESS",
  },
  {
    JsonPacketID: 152,
    ...identity,
    Label: "Sample meter",
    ReadingCount: 1,
    ErrorCode: 0,
    ErrorMsg: "SUCCESS",
    Readings: [{ ParamIdx: 0, Available: 1, ModbusAddr: 0, Raw: 1_065_353_216 }],
  },
  {
    JsonPacketID: 153,
    ...identity,
    Label: "Sample meter",
    ReadingCount: 1,
    ErrorCode: 0,
    ErrorMsg: "SUCCESS",
    Readings: [{ ParamIdx: 1, Available: 0, ModbusAddr: 2, Raw: 0 }],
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
  {
    JsonPacketID: 100,
    ...nodeIdentity,
    MsgSeqNo: 8,
    ErrorCode: 0,
    ErrorMsg: "SUCCESS",
  },
  {
    JsonPacketID: 106,
    ...nodeIdentity,
    MsgSeqNo: 9,
    MajVersion: 1,
    MinVersion: 2,
    PatchVersion: 3,
    UptimeHrs: 72.5,
    PublishPeriodSec: 60,
    Provisioned: 1,
    ErrorCode: 0,
    ErrorMsg: "SUCCESS",
  },
  {
    JsonPacketID: 107,
    ...nodeIdentity,
    MsgSeqNo: 10,
    PublishPeriodSec: 60,
  },
  {
    JsonPacketID: 107,
    ...nodeIdentity,
    MsgSeqNo: 10,
    PublishPeriodSec: 60,
    ErrorCode: 0,
    ErrorMsg: "SUCCESS",
  },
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
    { ...samples[0] as object, Label: "A label that exceeds nineteen" },
    { ...samples[0] as object, RegCount: 31 },
    { JsonPacketID: 160, ...nodeIdentity, MsgSeqNo: 7, NodeType: 0, ErrorCode: 0, ErrorMsg: "" },
    {
      JsonPacketID: 106,
      ...nodeIdentity,
      MsgSeqNo: 12,
      MajVersion: 1,
      MinVersion: 0,
      PatchVersion: 0,
      UptimeHrs: 72.5,
      PublishPeriodSec: 60,
      Provisioned: true,
      ErrorCode: 0,
      ErrorMsg: "SUCCESS",
    },
    {
      JsonPacketID: 107,
      ...nodeIdentity,
      MsgSeqNo: 3,
      PublishPeriodSec: 9,
    },
    {
      JsonPacketID: 152,
      ...identity,
      Label: "Sample",
      ReadingCount: 1,
      ErrorCode: 0,
      ErrorMsg: "SUCCESS",
      Readings: [{ ParamIdx: 0, Available: 1, ModbusAddr: 0 }],
    },
    { JsonPacketID: 3, currACState: null },
    { JsonPacketID: 119 },
  ])("rejects malformed packet %#", (sample) => {
    expect(validatePacket(sample).valid).toBe(false);
  });

  it("routes each configured packet ID and keeps error tables per source", () => {
    expect(packetRoutes[100]).toBe("nodeProvision");
    expect(packetRoutes[106]).toBe("nodeHeartbeat");
    expect(packetRoutes[107]).toBe("publishPeriodConfigAck");
    expect(packetRoutes[160]).toBe("energyMeterCommandAck");
    expect(packetRoutes[152]).toBe("energyMeterReadings");
    expect(packetRoutes[119]).toBe("groupCommandAck");
    expect(errorCodeTables.NODE["28"]).toBe("No response from RS485 device within timeout");
    expect(errorCodeTables.GATEWAY["35"]).toContain("16 devices");
  });

  it("enforces register counts and reading counts from the wire examples", () => {
    expect(
      validatePacket({
        ...samples[0] as object,
        RegCount: 2,
      }).valid,
    ).toBe(false);
    expect(
      validatePacket({
        ...samples[2] as object,
        ReadingCount: 0,
      }).valid,
    ).toBe(false);
  });
});
