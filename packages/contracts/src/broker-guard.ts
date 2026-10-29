import { URL } from "node:url";

const localHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "mosquitto"]);

export function resolveMqttUrl(
  env: NodeJS.ProcessEnv,
): { url: string; isLocal: boolean } {
  const url = env.MQTT_URL ?? "mqtt://localhost:1883";
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`MQTT_URL is not a valid broker URL: ${url}`);
  }
  if (!["mqtt:", "mqtts:", "ws:", "wss:"].includes(parsedUrl.protocol)) {
    throw new Error(`MQTT_URL uses unsupported protocol "${parsedUrl.protocol}"`);
  }
  const hostname = parsedUrl.hostname.toLowerCase();
  const isLocal = localHosts.has(hostname);
  if (!isLocal && env.ALLOW_REMOTE !== "true") {
    throw new Error(
      `Refusing non-local MQTT broker "${hostname}". Set ALLOW_REMOTE=true to explicitly allow it.`,
    );
  }
  return { url, isLocal };
}

export function ensurePublishTopicAllowed(
  topic: string,
  isLocalBroker: boolean,
): void {
  if (!isLocalBroker && /(?:^|\/)command(?:\/|$)/.test(topic)) {
    throw new Error("Refusing to publish to a /command topic on a remote broker");
  }
}
