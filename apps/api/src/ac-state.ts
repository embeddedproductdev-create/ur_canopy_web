import type { AcUnitRecord } from "./types.js";

/**
 * What the UI shows of an AC unit's last `currACState`. The field names are the ones the simulator and
 * the sample packets use; a value of an unexpected type becomes null rather than being passed on.
 * This is the one place to change when the AC packet specification names its fields.
 */
export interface AcStateView {
  power: string | null;
  mode: string | null;
  setTemperature: number | null;
  roomTemperature: number | null;
  fanSpeed: string | null;
  ambientTemperature: number | null;
}

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
const number = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export function toAcStateView(state: Record<string, unknown> | null): AcStateView | null {
  if (state === null) return null;
  return {
    power: text(state.Power),
    mode: text(state.Mode),
    setTemperature: number(state.SetTemperature),
    roomTemperature: number(state.RoomTemperature),
    fanSpeed: text(state.FanSpeed),
    ambientTemperature: number(state.AmbientTemperature),
  };
}

/** Online means heard from within the window (3 publish periods by default). */
export function acIsOnline(unit: Pick<AcUnitRecord, "lastSeenAt">, now: Date, windowMs: number): boolean {
  return unit.lastSeenAt !== null && now.getTime() - unit.lastSeenAt.getTime() <= windowMs;
}

/** Switched on, as last reported. */
export function acIsOn(unit: Pick<AcUnitRecord, "state">): boolean {
  return toAcStateView(unit.state)?.power?.toUpperCase() === "ON";
}
