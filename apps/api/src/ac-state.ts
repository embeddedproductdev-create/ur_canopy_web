import { appSettings } from "@energy/contracts";
import type { AcUnitRecord } from "./types.js";

/** An AC is offline after presence.acOfflineAfterSec without data (config/app-settings.json; 6 minutes). */
export const AC_ONLINE_WINDOW_MS = appSettings().presence.acOfflineAfterSec * 1000;

/**
 * What the UI shows of an AC unit's last `currACState`. The field names are the ones in the MQTT AC
 * control specification (`Power` 1/0, `Temperature` = set point, `AmbientTemperature(Analog)` = room
 * temperature, integer `FanSpeed`). Only these names are read; a value of an unexpected type becomes null.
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

/** Power is 1 (on) or 0 (off). */
function power(value: unknown): string | null {
  if (value === 1) return "ON";
  if (value === 0) return "OFF";
  return null;
}

/** FanSpeed is an integer level: 0 = Auto, 1 to 5. */
function fanSpeed(value: unknown): string | null {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : null;
}

export function toAcStateView(state: Record<string, unknown> | null): AcStateView | null {
  if (state === null) return null;
  const analogAmbient = number(state["AmbientTemperature(Analog)"]);
  return {
    power: power(state.Power),
    mode: text(state.Mode),
    setTemperature: number(state.Temperature),
    roomTemperature: analogAmbient,
    fanSpeed: fanSpeed(state.FanSpeed),
    ambientTemperature: analogAmbient,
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
