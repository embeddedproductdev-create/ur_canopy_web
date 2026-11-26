import { describe, expect, it } from "vitest";
import { sumanAcState } from "./suman-ac.js";

/** Packet 157 as printed in the RS485 document (section 9.5). */
const status = {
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

describe("turning a Suman AC status packet into the AC state the app stores", () => {
  it("uses the official AC state names: set point, room (return air) temperature, power and mode", () => {
    const state = sumanAcState(status);
    expect(state).toMatchObject({
      Power: 1,
      Mode: "Hot",
      Temperature: 23,
      "AmbientTemperature(Analog)": 21.5,
    });
  });

  it("is on when the fan or a compressor runs, and off when neither does", () => {
    expect(sumanAcState({ ...status, CompressorStatus: 0, FanStatus: 1 }).Power).toBe(1);
    expect(sumanAcState({ ...status, CompressorStatus: 1, FanStatus: 0 }).Power).toBe(1);
    expect(sumanAcState({ ...status, CompressorStatus: 0, FanStatus: 0 }).Power).toBe(0);
  });

  it("names the operating mode from the document's table (0 Cool, 1 Heat, 2 Fan only, 3 Auto)", () => {
    const mode = (value: number) => sumanAcState({ ...status, CtrlOperatingMode: value }).Mode;
    expect([0, 1, 2, 3].map(mode)).toEqual(["Cool", "Hot", "Fan", "Auto"]);
  });

  it("keeps the controller's own fields (run hours, faults, supply air, humidity) next to the standard ones", () => {
    const state = sumanAcState(status);
    expect(state).toMatchObject({
      Comp1RunHours: 720,
      Comp2RunHours: 680,
      FanRunHours: 1440,
      AlarmStatus: 0,
      SystemFault: 0,
      SupplyAirTemp: 180,
      Humidity1: 650,
      Label: "AHU-01",
      IsEventDriven: false,
    });
  });

  it("leaves a temperature out when the controller did not send a number", () => {
    const { CtrlSetTemp: _a, PcSetTemp: _b, ReturnAirTemp: _c, ...partial } = status;
    const state = sumanAcState(partial);
    expect(state).not.toHaveProperty("Temperature");
    expect(state).not.toHaveProperty("AmbientTemperature(Analog)");
  });
});
