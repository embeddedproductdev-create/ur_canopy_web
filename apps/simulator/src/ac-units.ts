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

/**
 * What each unit publishes: a heartbeat every `acHeartbeatSeconds` (each unit has its own offset so they
 * do not all publish at once), plus a status report at the minute the unit switches on or off.
 * Packet 4 is the unit-initiated state report.
 */
export function createAcEvents(
  units: readonly SimulatorAcUnit[],
  startAt: number,
  endAt: number,
  simClock: boolean,
): AcPublishEvent[] {
  const heartbeatMs = config.simulation.acHeartbeatSeconds * 1000;
  const events: AcPublishEvent[] = [];
  for (const unit of units) {
    const publish = (at: number): void => {
      const packet = {
        JsonPacketID: 4,
        GwySerNo: unit.GwySerNo,
        NodeSerNo: unit.NodeSerNo,
        SlaveAddr: unit.SlaveAddr,
        currACState: acStateAt(unit, new Date(at)),
        ...(simClock ? { _simTs: new Date(at).toISOString() } : {}),
      };
      events.push({
        topic: `${unit.GwySerNo}/message`,
        payloadText: JSON.stringify(packet),
        simulatedAt: at,
        deliverAt: at,
      });
    };
    const heartbeats = new Set<number>();
    const offsetMs = (stableHash(unit.acId) % config.simulation.acHeartbeatSeconds) * 1000;
    for (let at = startAt + offsetMs; at < endAt; at += heartbeatMs) {
      heartbeats.add(at);
      publish(at);
    }
    for (let at = Math.ceil(startAt / MINUTE_MS) * MINUTE_MS; at < endAt; at += MINUTE_MS) {
      const changed = acStateAt(unit, new Date(at)).Power !== acStateAt(unit, new Date(at - MINUTE_MS)).Power;
      if (changed && !heartbeats.has(at)) publish(at);
    }
  }
  return events;
}
