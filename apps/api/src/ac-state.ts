import type { AcUnitRecord } from "./types.js";

/** An AC is offline after six minutes without data (it sends a heartbeat every five minutes). */
export const AC_ONLINE_WINDOW_MS = 6 * 60_000;

/**
 * What the UI shows of an AC unit's last `currACState`. The field names are the ones in the MQTT AC
 * control specification (`Power` 1/0, `Temperature` = set point, `AmbientTemperature(Analog)` = room
 * temperature, integer `FanSpeed`). State stored before that (simulator names such as `SetTemperature`)
 * is still readable. A value of an unexpected type becomes null rather than being passed on.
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

/** Official Power is 1 or 0; older state stored "ON" or "OFF". */
function power(value: unknown): string | null {
  if (value === 1) return "ON";
  if (value === 0) return "OFF";
  return text(value);
}

/** Official FanSpeed is an integer level; older state stored a word such as "AUTO". */
function fanSpeed(value: unknown): string | null {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : text(value);
}

export function toAcStateView(state: Record<string, unknown> | null): AcStateView | null {
  if (state === null) return null;
  const analogAmbient = number(state["AmbientTemperature(Analog)"]);
  return {
    power: power(state.Power),
    mode: text(state.Mode),
    setTemperature: number(state.Temperature) ?? number(state.SetTemperature),
    roomTemperature: analogAmbient ?? number(state.RoomTemperature),
    fanSpeed: fanSpeed(state.FanSpeed),
    ambientTemperature: analogAmbient ?? number(state.AmbientTemperature),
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
