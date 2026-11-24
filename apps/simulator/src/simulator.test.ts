import { describe, expect, it } from "vitest";
import {
  buildEnergyMeterAckPacket,
  validatePacket,
} from "@energy/contracts";
import { createAcPacket } from "./ac-packets.js";
import { resolveMqttUrl, ensurePublishTopicAllowed } from "./broker.js";
import { CommandResponder } from "./commands.js";
import { config, type ScenarioName } from "./config.js";
import { createFleet } from "./fleet.js";
import {
  generateSimulation,
  meterOffsetSeconds,
} from "./readings.js";
import { selectScenarioAssignments } from "./scenarios.js";

const startAt = new Date("2026-01-01T00:00:00.000Z");
const fleet = createFleet(10);

function decodeFloat(raw: unknown): number {
  if (typeof raw !== "number") throw new Error("Expected raw float bits");
  const buffer = new ArrayBuffer(4);
  const view = new DataView(buffer);
  view.setUint32(0, raw, false);
  return view.getFloat32(0, false);
}

function readingsForMeter(
  output: ReturnType<typeof generateSimulation>,
  meterId: string,
) {
  return output.events.filter(
    (event) =>
      event.meter.meterId === meterId &&
      (event.packet?.JsonPacketID === 152 || event.packet?.JsonPacketID === 153),
  );
}

describe("simulator packet generation", () => {
  it("generates schema-valid meter readings, acknowledgements, and AC packet variants", () => {
    const output = generateSimulation(fleet.meters, {
      days: 0.02,
      startAt,
      simClock: true,
    });
    for (const event of output.events) {
      expect(validatePacket(event.packet).valid).toBe(true);
    }
    expect(new Set(output.events.map((event) => event.packet?.JsonPacketID))).toEqual(
      new Set([152, 153]),
    );

    const meter = fleet.meters[0];
    expect(meter).toBeDefined();
    if (!meter) throw new Error("Missing sample meter");

    expect(
      validatePacket(
        buildEnergyMeterAckPacket({
          JsonPacketID: 160,
          GwySerNo: meter.GwySerNo,
          NodeSerNo: meter.NodeSerNo,
          ElementAddr: meter.ElementAddr,
          NodeType: 1,
          MsgSeqNo: 1,
          ErrorCode: 0,
          ErrorMsg: "SUCCESS",
        }),
      ).valid,
    ).toBe(true);
    for (const packetId of [13, 113, 4, 104, 119, 120, 20, 21] as const) {
      expect(
        validatePacket(
          createAcPacket(meter, packetId, 10, startAt, true),
        ).valid,
      ).toBe(true);
    }

    const reading = output.events.find((event) => event.packet !== null);
    expect(reading?.packet?._simTs).toEqual(expect.any(String));
    const unavailable = (
      reading?.packet?.Readings as Array<Record<string, unknown>> | undefined
    )    ?.find((entry) => entry.ParamIdx === 6);
    expect(unavailable).toMatchObject({ Available: 0, Raw: 0 });
  });

  it("keeps cumulative energy non-decreasing unless counter-reset is selected", () => {
    const meter = fleet.meters[0];
    if (!meter) throw new Error("Missing sample meter");
    const normal = generateSimulation([meter], {
      days: 1,
      startAt,
      simClock: false,
    });
    const counterValues = readingsForMeter(normal, meter.meterId).map((event) => {
      const values = event.packet?.Readings as Array<Record<string, unknown>>;
      return values.find((reading) => reading.ParamIdx === 0)?.Raw as number;
    });
    expect(counterValues.length).toBe(1440);
    expect(counterValues.every((value, index) => index === 0 || value >= (counterValues[index - 1] ?? 0))).toBe(true);

    const reset = generateSimulation([meter], {
      days: 1,
      startAt,
      simClock: false,
      scenarios: new Map([[meter.meterId, new Set(["counter-reset"] as const)]]),
    });
    const resetValues = readingsForMeter(reset, meter.meterId).map((event) => {
      const values = event.packet?.Readings as Array<Record<string, unknown>>;
      return values.find((reading) => reading.ParamIdx === 0)?.Raw as number;
    });
    expect(resetValues.some((value, index) => index > 0 && value < (resetValues[index - 1] ?? 0))).toBe(true);
  });

  it("spreads meters across offsets within the one-minute interval", () => {
    const offsets = fleet.meters.map((meter) => meterOffsetSeconds(meter.meterId));
    expect(offsets.every((offset) => offset >= 0 && offset < 60)).toBe(true);
    expect(new Set(offsets).size).toBeGreaterThan(7);
    expect(Math.max(...offsets) - Math.min(...offsets)).toBeGreaterThan(20);
  });

  it("reports hourly known-answer totals matching the generated power readings", () => {
    const meter = fleet.meters[0];
    if (!meter) throw new Error("Missing sample meter");
    const output = generateSimulation([meter], {
      days: 0.2,
      startAt,
      simClock: false,
    });
    const expected = output.expectedTotals[0];
    if (!expected) throw new Error("Missing expected totals");
    const independentlyCalculated: Record<string, number> = {};

    for (const event of readingsForMeter(output, meter.meterId)) {
      const readings = event.packet?.Readings as Array<Record<string, unknown>>;
      const rawPower = readings.find((reading) => reading.ParamIdx === 1)?.Raw;
      const power = decodeFloat(rawPower);
      const hour = new Date(event.simulatedAt);
      hour.setUTCMinutes(0, 0, 0);
      const key = hour.toISOString();
      independentlyCalculated[key] =
        (independentlyCalculated[key] ?? 0) +
        (power * config.simulation.intervalSeconds) / 3600;
    }

    expect(Object.keys(expected.hourlyKwh)).toEqual(
      Object.keys(independentlyCalculated),
    );
    for (const [hour, value] of Object.entries(independentlyCalculated)) {
      expect(Math.abs((expected.hourlyKwh[hour] ?? 0) - value)).toBeLessThan(0.01);
    }
  });

  it("creates each configured fault with its expected packet form or delivery outcome", () => {
    const scenarios = selectScenarioAssignments("faults", fleet.meters);
    const output = generateSimulation(fleet.meters, {
      days: 1,
      startAt,
      simClock: true,
      scenarios,
      random: () => 0,
    });

    const malformedJson = output.events.find((event) => event.kind === "raw");
    expect(malformedJson?.payloadText).toBe(config.faults.badJsonPayload);
    const missingField = output.events.find(
      (event) => event.scenario === "missing-required-field",
    );
    expect(missingField?.packet).not.toHaveProperty("MsgSeqNo");
    expect(validatePacket(missingField?.packet).valid).toBe(false);

    const outOfRange = output.events.find(
      (event) => event.scenario === "out-of-range-value",
    );
    const outOfRangeReadings = outOfRange?.packet?.Readings as
      | Array<Record<string, unknown>>
      | undefined;
    expect(
      outOfRangeReadings?.find((reading) => reading.ParamIdx === 2)?.Raw,
    ).toBeGreaterThan(config.simulation.valueRanges.voltageV.max);

    const duplicates = output.events.filter(
      (event) => event.scenario === "duplicate-delivery",
    );
    expect(duplicates.length).toBe(2);
    expect(duplicates[0]?.payloadText).toBe(duplicates[1]?.payloadText);

    const delayed = output.events.filter(
      (event) => event.scenario === "delayed-burst-of-old-messages",
    );
    expect(delayed).toHaveLength(config.faults.delayedBurstCount);
    expect(delayed.every((event) => event.deliverAt > event.simulatedAt)).toBe(true);

    const resetMeter = fleet.meters[1];
    if (!resetMeter) throw new Error("Missing reset meter");
    const resetValues = readingsForMeter(output, resetMeter.meterId).map((event) => {
      const readings = event.packet?.Readings as Array<Record<string, unknown>>;
      return Number(readings.find((reading) => reading.ParamIdx === 0)?.Raw);
    });
    expect(resetValues.some((value, index) => index > 0 && value < (resetValues[index - 1] ?? 0))).toBe(true);

    const offlineMeter = fleet.meters[2];
    if (!offlineMeter) throw new Error("Missing offline meter");
    expect(readingsForMeter(output, offlineMeter.meterId).length).toBeLessThan(1440);

    const outOfOrderMeter = fleet.meters[7];
    if (!outOfOrderMeter) throw new Error("Missing out-of-order meter");
    const outOfOrderTimes = output.events
      .filter(
        (event) =>
          event.meter.meterId === outOfOrderMeter.meterId &&
          event.scenario === "out-of-order-delivery",
      )
      .map((event) => event.simulatedAt);
    expect(outOfOrderTimes.some((time, index) => index > 0 && time < (outOfOrderTimes[index - 1] ?? 0))).toBe(true);

    const timeoutMeter = fleet.meters[8];
    if (!timeoutMeter) throw new Error("Missing timeout meter");
    const deliveredForTimedOutMeter = readingsForMeter(output, timeoutMeter.meterId);
    expect(deliveredForTimedOutMeter.length).toBeLessThan(1440);
  });

  it("does not add simulated timestamps outside development with SIM_CLOCK enabled", () => {
    const output = generateSimulation([fleet.meters[0]!], {
      days: 0.01,
      startAt,
      simClock: false,
    });
    expect(output.events[0]?.packet).not.toHaveProperty("_simTs");
  });
});

describe("scenario selection and broker safety", () => {
  it("assigns the full faults suite across the selected fleet", () => {
    const assignments = selectScenarioAssignments("faults", fleet.meters);
    expect([...assignments.values()].flatMap((set) => [...set])).toHaveLength(9);
  });

  it("refuses a remote broker unless explicitly allowed", () => {
    expect(() =>
      resolveMqttUrl({ MQTT_URL: "mqtts://broker.example.net:8883" }),
    ).toThrow(/Refusing non-local MQTT broker/);
    expect(
      resolveMqttUrl({
        MQTT_URL: "mqtts://broker.example.net:8883",
        ALLOW_REMOTE: "true",
      }).isLocal,
    ).toBe(false);
    expect(resolveMqttUrl({ MQTT_URL: "mqtt://node-red:1883" }).isLocal).toBe(true);
    expect(() => resolveMqttUrl({ MQTT_URL: "mqtt://mosquitto:1883" })).toThrow(/non-local/);
    expect(resolveMqttUrl({}).url).toBe("mqtt://localhost:1883");
  });

  it("never permits publishing to remote command topics", () => {
    expect(() =>
      ensurePublishTopicAllowed("GWY00013/command", false),
    ).toThrow(/Refusing to publish/);
    expect(() =>
      ensurePublishTopicAllowed("GWY00013/message", false),
    ).not.toThrow();
  });
});

describe("command responder", () => {
  function commandFor(
    meter: (typeof fleet.meters)[number],
    overrides: Record<string, unknown> = {},
  ) {
    return {
      JsonPacketID: 151,
      GwySerNo: meter.GwySerNo,
      NodeSerNo: meter.NodeSerNo,
      ElementAddr: meter.ElementAddr,
      NodeType: 1,
      SlaveAddr: meter.SlaveAddr,
      MsgSeqNo: 17,
      Action: 0,
      Label: "Meter",
      RegCount: 1,
      RegisterMap: [
        { ParamIdx: 0, Available: 1, ModbusAddr: 4000, DataType: 0 },
      ],
      ...overrides,
    };
  }

  it("returns duplicate and missing-node error codes for ADD and UPDATE commands", async () => {
    const meter = fleet.meters[0];
    if (!meter) throw new Error("Missing sample meter");
    const responses: Array<{ topic: string; packet: Record<string, unknown> }> = [];
    const responder = new CommandResponder({
      meters: fleet.meters,
      random: () => 1,
      wait: async () => undefined,
      publish: async (topic, body) => {
        responses.push({ topic, packet: JSON.parse(body) as Record<string, unknown> });
      },
    });
    const command = commandFor(meter);
    const duplicateAdd = await responder.handle(
      `${meter.GwySerNo}/command`,
      Buffer.from(JSON.stringify(command)),
    );
    const missingUpdate = await responder.handle(
      `${meter.GwySerNo}/command`,
      Buffer.from(
        JSON.stringify({
          ...command,
          Action: 1,
          NodeSerNo: "NODE-MISSING",
          SlaveAddr: 99,
        }),
      ),
    );
    expect(duplicateAdd).toBe(true);
    expect(missingUpdate).toBe(true);
    expect(responses[0]?.packet.ErrorCode).toBe(
      config.commandResponder.errorCodes.MODBUS_DEVICE_ALREADY_EXISTS,
    );
    expect(responses[1]?.packet.ErrorCode).toBe(
      config.commandResponder.errorCodes.MODBUS_DEVICE_NOT_FOUND,
    );
    expect(responses[0]?.topic).toBe(`${meter.GwySerNo}/message`);
  });

  it("reports missing labels and registry capacity with configured error codes", async () => {
    const meter = fleet.meters[0];
    if (!meter) throw new Error("Missing sample meter");
    const responses: Array<Record<string, unknown>> = [];
    const fullGatewayFleet = Array.from(
      { length: config.commandResponder.maxDevicesPerGateway },
      (_, index) => ({
        ...meter,
        meterId: `capacity-${index}`,
        NodeSerNo: `CAP${index}`,
        SlaveAddr: 1,
      }),
    );
    const responder = new CommandResponder({
      meters: fullGatewayFleet,
      random: () => 1,
      wait: async () => undefined,
      publish: async (_topic, body) => {
        responses.push(JSON.parse(body) as Record<string, unknown>);
      },
    });
    await responder.handle(
      `${meter.GwySerNo}/command`,
      Buffer.from(
        JSON.stringify(commandFor(meter, {
          NodeSerNo: "NODE-MISSING-LABEL",
          SlaveAddr: 99,
          MsgSeqNo: 18,
          Label: "",
        })),
      ),
    );
    await responder.handle(
      `${meter.GwySerNo}/command`,
      Buffer.from(
        JSON.stringify(commandFor(meter, {
          NodeSerNo: "NODE-REGISTRY-FULL",
          SlaveAddr: 99,
          MsgSeqNo: 19,
        })),
      ),
    );
    expect(responses[0]?.ErrorCode).toBe(
      config.commandResponder.errorCodes.MISSING_LABEL,
    );
    expect(responses[1]?.ErrorCode).toBe(
      -1,
    );
  });

  it("does not reply to a selected node timeout", async () => {
    const meter = fleet.meters[0];
    if (!meter) throw new Error("Missing sample meter");
    let responseCount = 0;
    const responder = new CommandResponder({
      meters: fleet.meters,
      timeoutMeterIds: new Set([meter.meterId]),
      random: () => 1,
      wait: async () => undefined,
      publish: async () => {
        responseCount += 1;
      },
    });
    await responder.handle(
      `${meter.GwySerNo}/command`,
      Buffer.from(
        JSON.stringify(commandFor(meter)),
      ),
    );
    expect(responseCount).toBe(0);
  });
});
