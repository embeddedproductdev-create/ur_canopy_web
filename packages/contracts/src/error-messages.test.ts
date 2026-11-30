import { describe, expect, it } from "vitest";
import { describeAcDeviceError, describeDeviceError, TIMEOUT_MESSAGE } from "./error-messages.js";
import { ensurePublishTopicAllowed, resolveMqttUrl } from "./broker-guard.js";

describe("device error messages", () => {
  it("maps known codes to clear messages per error source", () => {
    expect(describeDeviceError("NODE", 36)).toMatch(/already exists/i);
    expect(describeDeviceError("NODE", 34)).toMatch(/not in the node registry/i);
    expect(describeDeviceError("NODE", 28)).toMatch(/within timeout/i);
    expect(describeDeviceError("GATEWAY", 35)).toMatch(/16 devices/i);
  });

  it("keeps separate tables per source", () => {
    expect(describeDeviceError("NODE", 35)).toBe("Maximum 16 devices are already configured");
    expect(describeDeviceError("GATEWAY", 35)).toBe("Maximum 16 devices are already configured");
  });

  it("shows the raw code when it is unknown", () => {
    expect(describeDeviceError("GATEWAY", "SOMETHING_NEW")).toBe("SOMETHING_NEW");
    expect(describeDeviceError("NODE", 77)).toBe("77");
  });

  it("maps the AC-control error table separately from RS485 (AC spec section 5)", () => {
    expect(describeAcDeviceError(0)).toMatch(/IR transmitted/i);
    expect(describeAcDeviceError(9)).toMatch(/BLE Mesh timeout/i);
    expect(describeAcDeviceError(15)).toMatch(/not yet configured/i);
    expect(describeAcDeviceError(18)).toMatch(/18.32/);
    expect(describeAcDeviceError(23)).toMatch(/Mode field missing/i);
    expect(describeAcDeviceError(40)).toMatch(/300/);
    // Code 1 differs by family: generic failure for AC, malformed JSON for RS485.
    expect(describeAcDeviceError(1)).toMatch(/generic failure/i);
    expect(describeDeviceError("NODE", 1)).toMatch(/malformed json/i);
    expect(describeAcDeviceError(77)).toBe("77");
  });

  it("exposes a timed out message", () => {
    expect(TIMEOUT_MESSAGE).toMatch(/timed out/i);
  });
});

describe("broker guard", () => {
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

describe("Addendum v1.1 error codes", () => {
  it("names the node codes 41, 43, 44 and 45", () => {
    expect(describeDeviceError("NODE", 41)).toMatch(/slave address/i);
    expect(describeDeviceError("NODE", 43)).toMatch(/not found/i);
    expect(describeDeviceError("NODE", 44)).toMatch(/registry full/i);
    expect(describeDeviceError("NODE", 45)).toMatch(/already exists/i);
  });

  it("names the gateway codes 8 and 104 from lte.h", () => {
    expect(describeDeviceError("GATEWAY", 8)).toMatch(/timeout/i);
    expect(describeDeviceError("GATEWAY", 104)).toMatch(/label/i);
  });
});
