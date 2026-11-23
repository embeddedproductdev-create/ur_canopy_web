import { config } from "./config.js";
import type { SimulatorAcUnit } from "./fleet.js";
import { stableHash } from "./random.js";

/** The state an AC unit reports in `currACState`. Field names follow the simulator's sample state. */
export interface AcStateSample {
  Power: "ON" | "OFF";
  Mode: string;
  SetTemperature: number;
  RoomTemperature: number;
  FanSpeed: string;
  AmbientTemperature: number;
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
  const ambient = round(base.AmbientTemperature + 2 * Math.sin(((hour - 9) / 24) * 2 * Math.PI));
  const on = siteLoadFactor(unit, at) >= ON_LOAD_FACTOR;
  const phase = (stableHash(unit.acId) % 360) * (Math.PI / 180);
  const minuteOfDay = at.getUTCHours() * 60 + at.getUTCMinutes();
  const room = on
    ? round(unit.setTemperature + 0.8 * Math.sin((minuteOfDay / 45) * 2 * Math.PI + phase))
    : round(Math.min(ambient - 1, unit.setTemperature + 4));
  return {
    Power: on ? "ON" : "OFF",
    Mode: base.Mode,
    SetTemperature: unit.setTemperature,
    RoomTemperature: room,
    FanSpeed: base.FanSpeed,
    AmbientTemperature: ambient,
  };
}

/**
 * One report per unit per interval. Each unit has its own offset inside the interval so they do not
 * all publish at once. Packet 4 is the unit-initiated state report.
 */
export function createAcEvents(
  units: readonly SimulatorAcUnit[],
  startAt: number,
  endAt: number,
  simClock: boolean,
): AcPublishEvent[] {
  const intervalMs = config.simulation.intervalSeconds * 1000;
  const events: AcPublishEvent[] = [];
  for (const unit of units) {
    const offsetMs = (stableHash(unit.acId) % config.simulation.intervalSeconds) * 1000;
    for (let at = startAt + offsetMs; at < endAt; at += intervalMs) {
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
    }
  }
  return events;
}
