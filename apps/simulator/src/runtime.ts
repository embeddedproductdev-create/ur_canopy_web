import mqtt, { type IClientOptions, type MqttClient } from "mqtt";
import { config } from "./config.js";
import { CommandResponder } from "./commands.js";
import { ensurePublishTopicAllowed, resolveMqttUrl } from "./broker.js";
import { createAcEvents } from "./ac-units.js";
import { createFleet, seedFleet, type SimulatorMeter } from "./fleet.js";
import { generateSimulation, type PublishEvent } from "./readings.js";
import { selectScenarioAssignments } from "./scenarios.js";
import { createAcPacket, type SimulatorAcPacketId } from "./ac-packets.js";

export interface RunCommandOptions {
  meters: number;
  days: number;
  speed: number;
  scenario?: string;
  meterId?: string;
}

function mqttOptions(env: NodeJS.ProcessEnv): IClientOptions {
  return {
    ...(env.MQTT_USERNAME ? { username: env.MQTT_USERNAME } : {}),
    ...(env.MQTT_PASSWORD ? { password: env.MQTT_PASSWORD } : {}),
    reconnectPeriod: 0,
    connectTimeout: 10000,
  };
}

async function connectMqtt(
  env: NodeJS.ProcessEnv,
): Promise<{ client: MqttClient; isLocal: boolean }> {
  const { url, isLocal } = resolveMqttUrl(env);
  const client = mqtt.connect(url, mqttOptions(env));
  client.on("error", (error) => {
    console.error("MQTT connection error:", error.message);
  });
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      client.off("connect", onConnect);
      reject(error);
    };
    const onConnect = (): void => {
      client.off("error", onError);
      resolve();
    };
    client.once("error", onError);
    client.once("connect", onConnect);
  });
  return { client, isLocal };
}

function publish(
  client: MqttClient,
  topic: string,
  payloadText: string,
  isLocal: boolean,
): Promise<void> {
  ensurePublishTopicAllowed(topic, isLocal);
  return new Promise((resolve, reject) => {
    client.publish(topic, payloadText, { qos: 1, retain: false }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function closeMqtt(client: MqttClient): Promise<void> {
  return new Promise((resolve, reject) => {
    client.end(false, {}, (error?: Error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function waitUntil(time: number): Promise<void> {
  const waitMs = Math.max(0, time - Date.now());
  if (waitMs > 0) {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(waitMs, 2_147_000_000)),
    );
    if (waitMs > 2_147_000_000) await waitUntil(time);
  }
}

function shouldAddSimClock(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV === "development" && env.SIM_CLOCK === "true";
}

/** Whatever the schedule needs of an event: where, what, and when. */
type ScheduledPublish = Pick<PublishEvent, "topic" | "payloadText" | "deliverAt">;

async function publishEvents(
  client: MqttClient,
  events: readonly ScheduledPublish[],
  startAt: number,
  speed: number,
  isLocal: boolean,
): Promise<number> {
  const wallStart = Date.now();
  let published = 0;
  for (const event of events) {
    const deadline = wallStart + (event.deliverAt - startAt) / speed;
    await waitUntil(deadline);
    await publish(client, event.topic, event.payloadText, isLocal);
    published += 1;
  }
  return published;
}

function startCommandResponder(
  client: MqttClient,
  meters: readonly SimulatorMeter[],
  isLocal: boolean,
  timeoutMeterIds: ReadonlySet<string>,
  simClockEnabled: boolean,
): Promise<void> {
  return new Promise((resolve, reject) => {
    client.subscribe("+/command", { qos: 1 }, (error) => {
      if (error) {
        reject(error);
        return;
      }
      const responder = new CommandResponder({
        meters,
        timeoutMeterIds,
        simClockEnabled,
        publish: (topic, body) => publish(client, topic, body, isLocal),
      });
      client.on("message", (topic, payload) => {
        void responder.handle(topic, payload).catch((handlerError: unknown) => {
          console.error("Command response failed:", handlerError);
        });
      });
      resolve();
    });
  });
}

async function prepareFleet(meterCount: number, env: NodeJS.ProcessEnv) {
  const fleet = createFleet(meterCount);
  const mongoUri =
    env.MONGO_URI ??
    "mongodb://localhost:27017/energy?directConnection=true";
  await seedFleet(mongoUri, fleet);
  return fleet;
}

export async function runSimulation(
  options: RunCommandOptions,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (options.speed <= 0 || !Number.isFinite(options.speed)) {
    throw new Error("--speed must be greater than zero");
  }
  if (options.days <= 0 || !Number.isFinite(options.days)) {
    throw new Error("--days must be greater than zero");
  }

  const { url } = resolveMqttUrl(env);
  console.log(`Using MQTT broker ${new URL(url).host}`);
  const fleet = await prepareFleet(options.meters, env);
  const assignments = selectScenarioAssignments(
    options.scenario,
    fleet.meters,
    options.meterId,
  );
  const startAt = new Date();
  const output = generateSimulation(fleet.meters, {
    days: options.days,
    startAt,
    simClock: shouldAddSimClock(env),
    scenarios: assignments,
  });

  const { client, isLocal } = await connectMqtt(env);
  try {
    const timeoutMeterIds = new Set(
      [...assignments]
        .filter(([, scenarios]) =>
          scenarios.has("node-communication-timeout"),
        )
        .map(([meterId]) => meterId),
    );
    await startCommandResponder(
      client,
      fleet.meters,
      isLocal,
      timeoutMeterIds,
      shouldAddSimClock(env),
    );
    // AC units report on the same clock as the meters, so they stream alongside the readings.
    const acEvents = createAcEvents(
      fleet.acUnits,
      startAt.getTime(),
      startAt.getTime() + options.days * 86_400_000,
      shouldAddSimClock(env),
    );
    const schedule: ScheduledPublish[] = [...output.events, ...acEvents].sort(
      (left, right) => left.deliverAt - right.deliverAt,
    );
    const published = await publishEvents(
      client,
      schedule,
      startAt.getTime(),
      options.speed,
      isLocal,
    );
    console.log(
      `Published ${published} MQTT events for ${fleet.meters.length} sample meters and ${fleet.acUnits.length} AC units.`,
    );
    console.log(
      JSON.stringify(
        {
          title: "expected-hourly-energy-totals",
          intervalSeconds: config.simulation.intervalSeconds,
          simulatedDays: options.days,
          speed: options.speed,
          meters: output.expectedTotals,
        },
        null,
        2,
      ),
    );
  } finally {
    await closeMqtt(client);
  }
}

export async function publishAcEvent(
  meterCount: number,
  meterId: string,
  packetId: SimulatorAcPacketId,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  resolveMqttUrl(env);
  const fleet = await prepareFleet(meterCount, env);
  const meter = fleet.meters.find((entry) => entry.meterId === meterId);
  if (!meter) throw new Error(`Unknown meter "${meterId}"`);
  const { client, isLocal } = await connectMqtt(env);
  try {
    const packet = createAcPacket(
      meter,
      packetId,
      Date.now(),
      new Date(),
      shouldAddSimClock(env),
    );
    await publish(
      client,
      `${meter.GwySerNo}/message`,
      JSON.stringify(packet),
      isLocal,
    );
    console.log(`Published AC packet ${packetId} for ${meter.meterId}.`);
  } finally {
    await closeMqtt(client);
  }
}

export function availableAcPacketIds(): readonly SimulatorAcPacketId[] {
  return [13, 113, 4, 104, 119, 120, 20, 21];
}
