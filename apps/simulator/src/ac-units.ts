import { buildPacket, type SumanAcStatusPacket } from "@energy/contracts";
import { config } from "./config.js";
import type { SimulatorAcUnit } from "./fleet.js";
import { stableHash } from "./random.js";

/**
 * The state an AC unit reports in `currACState`: the fields of the MQTT AC control specification.
 * `Temperature` is the set point; `AmbientTemperature(Analog)` is the room temperature the NTC sensor reads.
 */
export interface AcStateSample {
  Power: 0 | 1;
  Mode: string;
  FanSpeed: number;
  Temperature: number;
  "AmbientTemperature(Analog)": number;
  SwingH: number;
  SwingV: number;
  OnTimer: number;
  OffTimer: number;
  Locking: number;
  TempLockUpLimit: number;
  TempLockLowLimit: number;
}

/** One scheduled AC report; the same shape the runtime publishes for meter readings. */
export interface AcPublishEvent {
  topic: string;
  payloadText: string;
  simulatedAt: number;
  deliverAt: number;
}

/** A unit runs while its site is busy: the site's daily load profile is at least this high. */
const ON_LOAD_FACTOR = 0.3;

const round = (value: number): number => Math.round(value * 10) / 10;

function siteLoadFactor(unit: SimulatorAcUnit, at: Date): number {
  const hour = at.getUTCHours() + at.getUTCMinutes() / 60;
  const segment = config.simulation.siteTypes[unit.siteType].dailyLoad.find(
    (entry) => hour >= entry.fromHour && hour < entry.toHour,
  );
  return segment?.factor ?? 0;
}

/** Deterministic: the same unit and moment always give the same state. */
export function acStateAt(unit: SimulatorAcUnit, at: Date): AcStateSample {
  const base = config.simulation.acState;
  const hour = at.getUTCHours() + at.getUTCMinutes() / 60;
  const outside = round(base["AmbientTemperature(Analog)"] + 2 * Math.sin(((hour - 9) / 24) * 2 * Math.PI));
  const on = siteLoadFactor(unit, at) >= ON_LOAD_FACTOR;
  const phase = (stableHash(unit.acId) % 360) * (Math.PI / 180);
  const minuteOfDay = at.getUTCHours() * 60 + at.getUTCMinutes();
  const room = on
    ? round(unit.setTemperature + 0.8 * Math.sin((minuteOfDay / 45) * 2 * Math.PI + phase))
    : round(Math.min(outside - 1, unit.setTemperature + 4));
  return {
    Power: on ? 1 : 0,
    Mode: base.Mode,
    FanSpeed: base.FanSpeed,
    Temperature: unit.setTemperature,
    "AmbientTemperature(Analog)": room,
    SwingH: base.SwingH,
    SwingV: base.SwingV,
    OnTimer: base.OnTimer,
    OffTimer: base.OffTimer,
    Locking: base.Locking,
    TempLockUpLimit: base.TempLockUpLimit,
    TempLockLowLimit: base.TempLockLowLimit,
  };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
/** RS485 document 10: a node publishes every publish period (default 60 s); the AC controller shares it. */
const LABEL_LENGTH = 19;

/** Tenths of a degree, as a Suman controller reports temperatures (RS485 document, section 9.5). */
const tenths = (celsius: number): number => Math.round(celsius * 10);

/**
 * The status packet a Suman AC controller pushes (packet 157). The controller is identified by gateway, node and
 * slave address. It has no power register, so on means the fan and compressor run.
 */
function sumanStatusPacket(unit: SimulatorAcUnit, at: number, eventDriven: boolean, simClock: boolean) {
  const state = acStateAt(unit, new Date(at));
  const running = state.Power;
  const runHours = 700 + (stableHash(unit.acId) % 500) + (Math.floor(at / HOUR_MS) % 10_000);
  return {
    JsonPacketID: 157,
    MsgSeqNo: Math.floor(at / 1000) % 65_536,
    GwySerNo: unit.GwySerNo,
    NodeSerNo: unit.NodeSerNo,
    ElementAddr: unit.ElementAddr,
    NodeType: 1,
    SlaveAddr: unit.SlaveAddr,
    Label: unit.name.slice(0, LABEL_LENGTH),
    IsEventDriven: eventDriven,
    PcSetTemp: tenths(state.Temperature),
    PcOperatingMode: 0,
    ControlOption: 0,
    HandsetCtrlTime: 0,
    NumCompressors: 1,
    ModelType: 1,
    CtrlSetTemp: tenths(state.Temperature),
    CtrlOperatingMode: 0,
    FaultResetActive: 0,
    ReturnAirTemp: tenths(state["AmbientTemperature(Analog)"]),
    Comp1RunHours: runHours,
    Comp2RunHours: 0,
    FanRunHours: runHours + 120,
    CompressorStatus: running,
    FanStatus: running,
    AlarmStatus: 0,
    SystemFault: 0,
    SensorFault: 0,
    Comp1Fault: 0,
    Comp2Fault: 0,
    SupplyAirTemp: tenths(state.Temperature - 4),
    Humidity1: 600,
    Humidity2: 600,
    Comp1Current: running === 1 ? 85 : 0,
    Comp2Current: 0,
    ErrorCode: 0,
    ErrorMsg: "SUCCESS",
    ...(simClock ? { _simTs: new Date(at).toISOString() } : {}),
  };
}

/**
 * What each unit publishes: its status every publish period (each unit has its own offset so they do not all
 * publish at once), plus an event-driven status at the minute the unit switches on or off.
 */
export function createAcEvents(
  units: readonly SimulatorAcUnit[],
  startAt: number,
  endAt: number,
  simClock: boolean,
): AcPublishEvent[] {
  const periodSeconds = config.simulation.intervalSeconds;
  const periodMs = periodSeconds * 1000;
  const events: AcPublishEvent[] = [];
  for (const unit of units) {
    const publish = (at: number, eventDriven: boolean): void => {
      events.push({
        topic: `${unit.GwySerNo}/message`,
        payloadText: JSON.stringify(buildPacket(sumanStatusPacket(unit, at, eventDriven, simClock) as SumanAcStatusPacket)),
        simulatedAt: at,
        deliverAt: at,
      });
    };
    const periodic = new Set<number>();
    const offsetMs = (stableHash(unit.acId) % periodSeconds) * 1000;
    for (let at = startAt + offsetMs; at < endAt; at += periodMs) {
      periodic.add(at);
      publish(at, false);
    }
    for (let at = Math.ceil(startAt / MINUTE_MS) * MINUTE_MS; at < endAt; at += MINUTE_MS) {
      const changed = acStateAt(unit, new Date(at)).Power !== acStateAt(unit, new Date(at - MINUTE_MS)).Power;
      if (changed && !periodic.has(at)) publish(at, true);
    }
  }
  return events;
}
