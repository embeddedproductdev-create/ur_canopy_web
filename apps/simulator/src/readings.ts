import {
  buildEnergyReadingPacket,
  type EnergyMeterReadingsPacket,
} from "@energy/contracts";
import { config, type ScenarioName } from "./config.js";
import type { SimulatorMeter } from "./fleet.js";
import { seededRandom, stableHash } from "./random.js";

export interface HourlyMeterTotals {
  meterId: string;
  totalKwh: number;
  hourlyKwh: Record<string, number>;
}

export interface PublishEvent {
  meter: SimulatorMeter;
  packet: Record<string, unknown> | null;
  topic: string;
  payloadText: string;
  simulatedAt: number;
  deliverAt: number;
  kind: "packet" | "raw";
  scenario?: ScenarioName;
}

export interface SimulationOutput {
  events: PublishEvent[];
  expectedTotals: HourlyMeterTotals[];
}

export interface ReadingRunOptions {
  days: number;
  startAt: Date;
  simClock: boolean;
  scenarios?: ReadonlyMap<string, ReadonlySet<ScenarioName>>;
  random?: () => number;
}

function round(value: number, precision = 3): number {
  const scale = 10 ** precision;
  return Math.round(value * scale) / scale;
}

function profileFactor(meter: SimulatorMeter, at: Date): number {
  const profile = config.simulation.siteTypes[meter.siteType];
  const hour = at.getUTCHours() + at.getUTCMinutes() / 60;
  const segment = profile.dailyLoad.find(
    (entry) => hour >= entry.fromHour && hour < entry.toHour,
  );
  if (!segment) {
    throw new Error(`No daily load profile for ${meter.siteType} at ${hour} UTC`);
  }
  return segment.factor;
}

function sampleRange(
  range: { min: number; max: number },
  random: () => number,
): number {
  return range.min + random() * (range.max - range.min);
}

function hourKey(timestamp: number): string {
  const date = new Date(timestamp);
  date.setUTCMinutes(0, 0, 0);
  return date.toISOString();
}

function scenarioFor(
  scenarios: ReadingRunOptions["scenarios"],
  meterId: string,
  name: ScenarioName,
): boolean {
  return scenarios?.get(meterId)?.has(name) ?? false;
}

function encodeRawValue(value: number, dataType: string): number {
  switch (dataType.trim().toUpperCase()) {
    case "FLOAT": {
      const buffer = new ArrayBuffer(4);
      const view = new DataView(buffer);
      view.setFloat32(0, value, false);
      return view.getUint32(0, false);
    }
    case "LONG_INVERSE": {
      if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) {
        throw new Error("LONG_INVERSE sample must be an unsigned 32-bit integer");
      }
      return (((value & 0xffff) << 16) | (value >>> 16)) >>> 0;
    }
    case "UINT16":
      if (!Number.isFinite(value)) throw new Error("UINT16 sample must be finite");
      return Math.trunc(value) & 0xffff;
    case "UINT32":
      if (!Number.isFinite(value) || value < 0 || value > 0xffff_ffff) {
        throw new Error("UINT32 sample must be an unsigned 32-bit value");
      }
      return Math.trunc(value);
    default:
      throw new Error(`Unsupported simulator DataType: ${dataType}`);
  }
}

function addSimulatedTimestamp(
  packet: EnergyMeterReadingsPacket,
  at: number,
  enabled: boolean,
): EnergyMeterReadingsPacket {
  return enabled ? { ...packet, _simTs: new Date(at).toISOString() } : packet;
}

function createMeterEvents(
  meter: SimulatorMeter,
  startAt: number,
  endAt: number,
  days: number,
  simClock: boolean,
  scenarios: ReadingRunOptions["scenarios"],
): { events: PublishEvent[]; expectedTotals: HourlyMeterTotals } {
  const events: PublishEvent[] = [];
  const hourlyKwh: Record<string, number> = {};
  const readingCount = Math.ceil((days * 86400) / config.simulation.intervalSeconds);
  const resetAt = Math.floor(
    readingCount * config.faults.counterResetAtFraction,
  );
  const shouldReset = scenarioFor(scenarios, meter.meterId, "counter-reset");
  const offsetSeconds =
    stableHash(meter.meterId) % config.simulation.intervalSeconds;
  const random = seededRandom(
    config.simulation.randomSeed ^
      stableHash(meter.meterId) ^
      Math.floor(startAt / 1000),
  );
  let cumulativeKwh = 0;
  let totalKwh = 0;
  let tick = 0;

  for (
    let timestamp = startAt + offsetSeconds * 1000;
    timestamp < endAt;
    timestamp += config.simulation.intervalSeconds * 1000
  ) {
    const simulatedAt = new Date(timestamp);
    const profile = config.simulation.siteTypes[meter.siteType];
    const rawPower =
      profile.maxPowerKw *
      profileFactor(meter, simulatedAt) *
      (1 +
        (random() * 2 - 1) * config.simulation.valueRanges.noiseFraction);
    const powerKw = Math.max(
      config.simulation.valueRanges.minimumPowerKw,
      rawPower,
    );
    const voltageV = round(
      sampleRange(config.simulation.valueRanges.voltageV, random),
    );
    const powerFactor = round(
      sampleRange(config.simulation.valueRanges.powerFactor, random),
      3,
    );
    const deltaKwh =
      (powerKw * config.simulation.intervalSeconds) / 3600;

    if (shouldReset && tick === resetAt) {
      cumulativeKwh = 0;
    } else {
      cumulativeKwh += deltaKwh;
    }
    totalKwh += deltaKwh;
    const bucket = hourKey(timestamp);
    hourlyKwh[bucket] = (hourlyKwh[bucket] ?? 0) + deltaKwh;

    const sampleValues: Record<string, number> = {
      energyKwh: round(cumulativeKwh),
      activePowerKw: round(powerKw),
      voltageV,
      frequencyHz: round(
        sampleRange(config.simulation.valueRanges.frequencyHz, random),
        2,
      ),
      powerFactor,
      thdPercent: round(
        sampleRange(config.simulation.valueRanges.thdPercent, random),
        2,
      ),
      unused: 0,
    };
    sampleValues.currentA = round(
      (powerKw * 1000) /
        (voltageV *
          config.simulation.valueRanges.phaseCount *
          Math.max(0.1, powerFactor)),
    );
    const parameterByIndex = new Map(
      config.parameters.map((parameter) => [parameter.ParamIdx, parameter]),
    );
    const readings = meter.registerTemplate.map((register) => {
      const parameter = parameterByIndex.get(register.ParamIdx);
      if (!parameter) {
        throw new Error(
          `No parameter mapping exists for ParamIdx ${register.ParamIdx}`,
        );
      }
      const available: 0 | 1 = register.Available === 0 ? 0 : 1;
      const sampleValue = sampleValues[parameter.semantic];
      if (available !== 0 && sampleValue === undefined) {
        throw new Error(
          `No sample value generator is configured for semantic "${parameter.semantic}"`,
        );
      }
      return {
        ParamIdx: register.ParamIdx,
        Available: available,
        ModbusAddr: register.ModbusAddr,
        Raw: available === 0 || sampleValue === undefined
          ? 0
          : encodeRawValue(sampleValue, register.DataType),
      };
    });

    const packet = addSimulatedTimestamp(
      buildEnergyReadingPacket({
        JsonPacketID: meter.readingPacketId,
        GwySerNo: meter.GwySerNo,
        NodeSerNo: meter.NodeSerNo,
        ElementAddr: meter.ElementAddr,
        NodeType: meter.NodeType,
        SlaveAddr: meter.SlaveAddr,
        MsgSeqNo: tick + 1,
        Label:
          meter.label ??
          `${config.meterDefaults.labelPrefix} ${meter.meterId.slice(-5)}`.slice(0, 19),
        ReadingCount: readings.length,
        Readings: readings,
        ErrorCode: 0,
        ErrorMsg: "SUCCESS",
      }),
      timestamp,
      simClock,
    );
    events.push({
      meter,
      packet,
      topic: `${meter.GwySerNo}/message`,
      payloadText: JSON.stringify(packet),
      simulatedAt: timestamp,
      deliverAt: timestamp,
      kind: "packet",
    });
    tick += 1;
  }

  return {
    events,
    expectedTotals: {
      meterId: meter.meterId,
      totalKwh: round(totalKwh, 6),
      hourlyKwh: Object.fromEntries(
        Object.entries(hourlyKwh).map(([key, value]) => [key, round(value, 6)]),
      ),
    },
  };
}

export function meterOffsetSeconds(meterId: string): number {
  return stableHash(meterId) % config.simulation.intervalSeconds;
}

function applyScenario(
  events: PublishEvent[],
  meter: SimulatorMeter,
  scenario: ScenarioName,
  startAt: number,
  endAt: number,
): PublishEvent[] {
  const selected = events
    .filter((event) => event.meter.meterId === meter.meterId)
    .sort((left, right) => left.simulatedAt - right.simulatedAt);
  if (selected.length === 0) return events;
  const first = selected[0];
  const last = selected.at(-1);
  if (!first || !last) return events;

  if (scenario === "node-communication-timeout") {
    return events.filter((event) => event !== first);
  }

  if (scenario === "offline-gap") {
    const gapStart = startAt + config.faults.offlineGapStartHour * 3600000;
    const gapEnd =
      gapStart + config.faults.offlineGapDurationHours * 3600000;
    return events.filter(
      (event) =>
        event.meter.meterId !== meter.meterId ||
        event.simulatedAt < gapStart ||
        event.simulatedAt >= gapEnd,
    );
  }

  if (scenario === "bad-json") {
    first.kind = "raw";
    first.packet = null;
    first.payloadText = config.faults.badJsonPayload;
    first.scenario = scenario;
    return events;
  }

  if (scenario === "missing-required-field") {
    const packet = { ...first.packet };
    delete packet.MsgSeqNo;
    first.packet = packet;
    first.payloadText = JSON.stringify(packet);
    first.scenario = scenario;
    return events;
  }

  if (scenario === "out-of-range-value") {
    const packet = first.packet;
    const readings = packet?.Readings;
    if (!Array.isArray(readings)) throw new Error("Generated reading packet has no readings");
    const voltageParameter = config.parameters.find(
      (parameter) => parameter.semantic === "voltageV",
    );
    if (!voltageParameter) {
      throw new Error("Sample parameter config has no voltageV mapping");
    }
    const voltage = readings.find(
      (reading) =>
        typeof reading === "object" &&
        reading !== null &&
        (reading as Record<string, unknown>).ParamIdx === voltageParameter.ParamIdx,
    );
    if (!voltage || typeof voltage !== "object") {
      throw new Error("Configured voltage parameter is missing from sample readings");
    }
    (voltage as Record<string, unknown>).Raw =
      config.simulation.valueRanges.voltageV.max *
      config.faults.outOfRangeMultiplier;
    first.payloadText = JSON.stringify(packet);
    first.scenario = scenario;
    return events;
  }

  if (scenario === "duplicate-delivery") {
    first.scenario = scenario;
    const duplicate: PublishEvent = {
      ...first,
      deliverAt: first.deliverAt + 1,
      scenario,
    };
    const index = events.indexOf(first);
    events.splice(index + 1, 0, duplicate);
    return events;
  }

  if (scenario === "delayed-burst-of-old-messages") {
    const delayed = selected.slice(
      0,
      Math.min(config.faults.delayedBurstCount, selected.length),
    );
    for (const event of delayed) {
      const index = events.indexOf(event);
      if (index >= 0) events.splice(index, 1);
      event.deliverAt =
        endAt + (delayed.indexOf(event) + 1) * config.simulation.intervalSeconds * 1000;
      event.scenario = scenario;
      events.push(event);
    }
    return events;
  }

  if (scenario === "out-of-order-delivery" && selected.length > 1) {
    const left = selected[0];
    const right = selected[1];
    if (left && right) {
      const deliveryTime = left.deliverAt;
      left.deliverAt = right.deliverAt;
      right.deliverAt = deliveryTime;
      left.scenario = scenario;
      right.scenario = scenario;
    }
    return events;
  }

  return events;
}

export function generateSimulation(
  meters: readonly SimulatorMeter[],
  options: ReadingRunOptions,
): SimulationOutput {
  if (!Number.isFinite(options.days) || options.days <= 0) {
    throw new Error("Days must be a positive number");
  }
  const startAt = options.startAt.getTime();
  const endAt = startAt + options.days * 86400000;
  const random = options.random ?? seededRandom(config.simulation.randomSeed);
  const activeScenarios = new Map<string, Set<ScenarioName>>();
  for (const [meterId, scenarios] of options.scenarios ?? []) {
    const active = new Set<ScenarioName>();
    for (const scenario of scenarios) {
      if (random() <= config.faults.scenarioRates[scenario]) {
        active.add(scenario);
      }
    }
    activeScenarios.set(meterId, active);
  }
  const generated = meters.map((meter) =>
    createMeterEvents(
      meter,
      startAt,
      endAt,
      options.days,
      options.simClock,
      activeScenarios,
    ),
  );
  let events = generated.flatMap((result) => result.events);

  for (const [meterId, scenarios] of activeScenarios) {
    const meter = meters.find((entry) => entry.meterId === meterId);
    if (!meter) continue;
    for (const scenario of scenarios) {
      events = applyScenario(events, meter, scenario, startAt, endAt);
    }
  }

  events.sort(
    (left, right) =>
      left.deliverAt - right.deliverAt ||
      left.meter.meterId.localeCompare(right.meter.meterId),
  );
  return {
    events,
    expectedTotals: generated.map((result) => result.expectedTotals),
  };
}
