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

/** Suman AC controller status, as printed in the RS485 document (section 9.5). */
const sumanStatus = {
    JsonPacketID: 157,
    MsgSeqNo: 50,
    GwySerNo: "GWY00012",
    NodeSerNo: "NODE00001",
    ElementAddr: 5,
    NodeType: 1,
    SlaveAddr: 2,
    Label: "AHU-01",
    IsEventDriven: false,
    PcSetTemp: 230,
    PcOperatingMode: 1,
    ControlOption: 0,
    HandsetCtrlTime: 0,
    NumCompressors: 2,
    ModelType: 1,
    CtrlSetTemp: 230,
    CtrlOperatingMode: 1,
    FaultResetActive: 0,
    ReturnAirTemp: 215,
    Comp1RunHours: 720,
    Comp2RunHours: 680,
    FanRunHours: 1440,
    CompressorStatus: 1,
    FanStatus: 1,
    AlarmStatus: 0,
    SystemFault: 0,
    SensorFault: 0,
    Comp1Fault: 0,
    Comp2Fault: 0,
    SupplyAirTemp: 180,
    Humidity1: 650,
    Humidity2: 640,
    Comp1Current: 85,
    Comp2Current: 82,
    ErrorCode: 0,
    ErrorMsg: "SUCCESS",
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
  sumanStatus,
];

describe("packet contracts", () => {
  it.each(samples)("validates sample packet %#", (sample) => {
    expect(validatePacket(sample).valid).toBe(true);
  });

  it("routes the Suman AC status packet 157 to its own handler", () => {
    expect(packetRoutes[157]).toBe("sumanAcStatus");
  });

  it("refuses a Suman AC status packet that does not name its slave address, or is not from an RS485 node", () => {
    const { SlaveAddr: _omitted, ...withoutSlave } = sumanStatus;
    expect(validatePacket(withoutSlave).valid).toBe(false);
    expect(validatePacket({ ...sumanStatus, NodeType: 0 }).valid).toBe(false);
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

/** Meter packets as printed in the RS485 Energy Meter Addendum v1.1 (it wins for packets 151/152/153/160). */
describe("Addendum v1.1 meter packets", () => {
  const addendumIdentity = { GwySerNo: "GWY00012", NodeSerNo: "NODE00001", ElementAddr: 5, NodeType: 2, SlaveAddr: 1 };
  const registers = (count: number) =>
    Array.from({ length: count }, (_unused, index) => ({ ParamIdx: index, Available: 1, ModbusAddr: 40101 + index * 2, DataType: 0 }));

  it("accepts the string Action ADD, UPDATE and REMOVE and up to 30 registers", () => {
    for (const Action of ["ADD", "UPDATE"]) {
      const packet = { JsonPacketID: 151, MsgSeqNo: 1, ...addendumIdentity, Action, Label: "DB1-INCOMER", RegCount: 30, RegisterMap: registers(30) };
      expect(validatePacket(packet).valid).toBe(true);
    }
    const remove = { JsonPacketID: 151, MsgSeqNo: 2, ...addendumIdentity, Action: "REMOVE", Label: "", RegCount: 0, RegisterMap: [] };
    expect(validatePacket(remove).valid).toBe(true);
  });

  it("refuses an unknown Action and a 31st register", () => {
    const base = { JsonPacketID: 151, MsgSeqNo: 1, ...addendumIdentity, Action: "ADD", Label: "DB1", RegCount: 1, RegisterMap: registers(1) };
    expect(validatePacket({ ...base, Action: "DELETE" }).valid).toBe(false);
    expect(validatePacket({ ...base, RegCount: 31, RegisterMap: registers(31) }).valid).toBe(false);
  });

  it("accepts the full acknowledgement 160 with ErrorSource and Rssi for a node and for the gateway", () => {
    const ack = { JsonPacketID: 160, MsgSeqNo: 1, ...addendumIdentity, Action: "ADD", Label: "DB1-INCOMER", RegCount: 10, ErrorSource: "NODE", ErrorCode: 0, ErrorMsg: "SUCCESS", Rssi: -62 };
    expect(validatePacket(ack).valid).toBe(true);
    expect(validatePacket({ ...ack, ErrorSource: "GATEWAY", ErrorCode: 8, ErrorMsg: "NODE_COMM_TIMEOUT", Rssi: -128 }).valid).toBe(true);
    expect(validatePacket({ ...ack, ErrorSource: "CLOUD" }).valid).toBe(false);
  });

  it("accepts readings keyed Idx without ModbusAddr and without ReadingCount", () => {
    const reading = {
      JsonPacketID: 152, MsgSeqNo: 45, ...addendumIdentity, Label: "DB1-INCOMER",
      Readings: [{ Idx: 0, Available: 1, Raw: 1_150_631_936 }, { Idx: 1, Available: 0, Raw: 0 }],
      ErrorCode: 0, ErrorMsg: "SUCCESS",
    };
    expect(validatePacket(reading).valid).toBe(true);
    expect(validatePacket({ ...reading, Readings: [{ Available: 1, Raw: 5 }] }).valid).toBe(false);
  });

  it("keeps NodeType 1 (RS485 document v2) valid too", () => {
    const ack = { JsonPacketID: 160, MsgSeqNo: 1, ...addendumIdentity, NodeType: 1, ErrorCode: 0, ErrorMsg: "SUCCESS" };
    expect(validatePacket(ack).valid).toBe(true);
  });
});
