import { describe, expect, it } from "vitest";
import { AC_ONLINE_WINDOW_MS, acIsOn, acIsOnline, toAcStateView } from "./ac-state.js";

/** The state object in the MQTT AC control specification (packets 13, 113, 4, 104). */
const official = {
  Power: 1,
  Mode: "Cool",
  FanSpeed: 3,
  Temperature: 24,
  "AmbientTemperature(Digital)": 109,
  "AmbientTemperature(Analog)": 28,
  SwingH: 0,
  SwingV: 1,
  OnTimer: 0,
  OffTimer: 0,
  Locking: 1,
  TempLockUpLimit: 28,
  TempLockLowLimit: 22,
};

describe("reading the official AC state", () => {
  it("maps the specification's fields: Temperature is the set point, the analog ambient sensor is the room temperature", () => {
    expect(toAcStateView(official)).toEqual({
      power: "ON",
      mode: "Cool",
      setTemperature: 24,
      roomTemperature: 28,
      fanSpeed: "3",
      ambientTemperature: 28,
    });
  });

  it("does not use the uncalibrated digital ambient sensor", () => {
    const view = toAcStateView({ Power: 1, "AmbientTemperature(Digital)": 109 });
    expect(view?.roomTemperature).toBeNull();
    expect(view?.ambientTemperature).toBeNull();
  });

  it("reads Power 0 as OFF and any other number as unknown", () => {
    expect(toAcStateView({ Power: 0 })?.power).toBe("OFF");
    expect(toAcStateView({ Power: 2 })?.power).toBeNull();
  });

  it("treats an integer fan speed of 0 as a value, not as missing", () => {
    expect(toAcStateView({ FanSpeed: 0 })?.fanSpeed).toBe("0");
  });
});

describe("only the official AC state names are read", () => {
  it("ignores the old simulator names (SetTemperature, RoomTemperature, AmbientTemperature, ON, AUTO)", () => {
    expect(
      toAcStateView({ Power: "ON", Mode: "COOL", SetTemperature: 23, RoomTemperature: 26.5, FanSpeed: "AUTO", AmbientTemperature: 28.5 }),
    ).toEqual({
      power: null,
      mode: "COOL",
      setTemperature: null,
      roomTemperature: null,
      fanSpeed: null,
      ambientTemperature: null,
    });
  });
});

describe("AC power and online rules", () => {
  it("is on for Power 1 only", () => {
    expect(acIsOn({ state: { Power: 1 } })).toBe(true);
    expect(acIsOn({ state: { Power: "ON" } })).toBe(false);
    expect(acIsOn({ state: { Power: 0 } })).toBe(false);
  });

  it("is offline after six minutes without data (heartbeat every five minutes)", () => {
    const now = new Date("2026-11-25T10:00:00.000Z");
    const heardAgo = (minutes: number) => ({ lastSeenAt: new Date(now.getTime() - minutes * 60_000) });
    expect(AC_ONLINE_WINDOW_MS).toBe(6 * 60_000);
    expect(acIsOnline(heardAgo(5.9), now, AC_ONLINE_WINDOW_MS)).toBe(true);
    expect(acIsOnline(heardAgo(6.1), now, AC_ONLINE_WINDOW_MS)).toBe(false);
    expect(acIsOnline({ lastSeenAt: null }, now, AC_ONLINE_WINDOW_MS)).toBe(false);
  });
});
