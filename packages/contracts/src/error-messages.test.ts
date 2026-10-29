import { describe, expect, it } from "vitest";
import { describeDeviceError, TIMEOUT_MESSAGE } from "./error-messages.js";
import { ensurePublishTopicAllowed, resolveMqttUrl } from "./broker-guard.js";

describe("device error messages", () => {
  it("maps known codes to clear messages per error source", () => {
    expect(describeDeviceError("NODE", "MODBUS_DEVICE_ALREADY_EXISTS")).toMatch(/already exists/i);
    expect(describeDeviceError("NODE", "MODBUS_DEVICE_NOT_FOUND")).toMatch(/not found/i);
    expect(describeDeviceError("NODE", "MISSING_LABEL")).toMatch(/label/i);
    expect(describeDeviceError("NODE", "NODE_TIMEOUT")).toMatch(/did not respond/i);
    expect(describeDeviceError("GATEWAY", "REGISTRY_FULL")).toMatch(/full/i);
  });

  it("keeps separate tables per source", () => {
    expect(describeDeviceError("NODE", "REGISTRY_FULL")).toBe("REGISTRY_FULL");
  });

  it("shows the raw code when it is unknown", () => {
    expect(describeDeviceError("GATEWAY", "SOMETHING_NEW")).toBe("SOMETHING_NEW");
    expect(describeDeviceError("NODE", 77)).toBe("77");
  });

  it("exposes a timed out message", () => {
    expect(TIMEOUT_MESSAGE).toMatch(/timed out/i);
  });
});

describe("broker guard (shared with the simulator)", () => {
  it("refuses a remote broker unless explicitly allowed", () => {
    expect(() => resolveMqttUrl({ MQTT_URL: "mqtts://broker.example.net:8883" })).toThrow(
      /Refusing non-local MQTT broker/,
    );
    expect(resolveMqttUrl({}).isLocal).toBe(true);
  });

  it("never permits publishing to remote command topics", () => {
    expect(() => ensurePublishTopicAllowed("GWY00013/command", false)).toThrow(/Refusing to publish/);
  });
});
