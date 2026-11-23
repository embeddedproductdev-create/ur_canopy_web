import mqtt from "mqtt";
import { ensurePublishTopicAllowed, resolveMqttUrl } from "@energy/contracts";
import type { CommandBus } from "./ports.js";

/** Publishes commands to the broker named by MQTT_URL; remote brokers need ALLOW_REMOTE=true. */
export async function connectCommandBus(
  env: NodeJS.ProcessEnv,
): Promise<CommandBus & { connected(): boolean; close(): Promise<void> }> {
  const { url, isLocal } = resolveMqttUrl(env);
  const client = await mqtt.connectAsync(url, {
    clientId: env.MQTT_API_CLIENT_ID ?? `unimation-api-${process.pid}`,
    ...(env.MQTT_USERNAME ? { username: env.MQTT_USERNAME } : {}),
    ...(env.MQTT_PASSWORD ? { password: env.MQTT_PASSWORD } : {}),
  });
  return {
    async publish(topic, payload) {
      ensurePublishTopicAllowed(topic, isLocal);
      await client.publishAsync(topic, payload, { qos: 1 });
    },
    connected() {
      return client.connected;
    },
    async close() {
      await client.endAsync();
    },
  };
}
