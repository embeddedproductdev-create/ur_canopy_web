import mqtt, { type IClientOptions, type MqttClient } from "mqtt";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { MongoIngestStore } from "./mongo-store.js";
import { processIncomingMessage } from "./pipeline.js";
import type { IngestStore } from "./store.js";

export interface IngestRuntime {
  client: MqttClient;
  store: IngestStore;
  close(): Promise<void>;
}

export async function startIngest(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<IngestRuntime> {
  const mqttUrl = environment.MQTT_URL || "mqtt://localhost:1883";
  const mongoUri =
    environment.MONGO_URI ??
    "mongodb://localhost:27017/energy?directConnection=true";
  const store = await MongoIngestStore.connect(mongoUri);
  const options: IClientOptions = {
    reconnectPeriod: 2_000,
    clean: environment.MQTT_CLEAN_SESSION !== "false",
    ...(environment.MQTT_CLIENT_ID
      ? { clientId: environment.MQTT_CLIENT_ID }
      : {}),
    ...(environment.MQTT_USERNAME
      ? { username: environment.MQTT_USERNAME }
      : {}),
    ...(environment.MQTT_PASSWORD
      ? { password: environment.MQTT_PASSWORD }
      : {}),
  };
  const client = mqtt.connect(mqttUrl, options);
  const connected = new Promise<void>((resolve, reject) => {
    const onConnect = (): void => {
      client.removeListener("error", onInitialError);
      resolve();
    };
    const onInitialError = (error: Error): void => {
      client.removeListener("connect", onConnect);
      reject(error);
    };
    client.once("connect", onConnect);
    client.once("error", onInitialError);
  });
  client.on("error", (error) => {
    console.error("MQTT client error:", error);
  });

  client.handleMessage = (packet, callback): void => {
    const payload =
      typeof packet.payload === "string"
        ? Buffer.from(packet.payload)
        : packet.payload;
    void processIncomingMessage(packet.topic, payload, {
      store,
      environment,
    }).then(
      () => callback(),
      (error: unknown) =>
        callback(error instanceof Error ? error : new Error(String(error))),
    );
  };

  try {
    await connected;
    await new Promise<void>((resolve, reject) => {
      client.subscribe("+/message", { qos: 1 }, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  } catch (error) {
    client.end(true);
    await store.close();
    throw error;
  }

  return {
    client,
    store,
    async close(): Promise<void> {
      await new Promise<void>((resolve, reject) => {
        client.end(false, {}, (error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      await store.close();
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  void startIngest().then(
    (runtime) => {
      console.info("Ingest service subscribed to +/message.");
      const shutdown = (): void => {
        void runtime.close().then(
          () => {
            process.exitCode = 0;
          },
          (error: unknown) => {
            console.error("Failed to close ingest service:", error);
            process.exitCode = 1;
          },
        );
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    },
    (error: unknown) => {
      console.error("Failed to start ingest service:", error);
      process.exitCode = 1;
    },
  );
}
