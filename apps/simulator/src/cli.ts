#!/usr/bin/env node
import { availableAcPacketIds, publishAcEvent, runSimulation } from "./runtime.js";
import { isAcPacketId } from "./ac-packets.js";
import { createFleet } from "./fleet.js";
import { listScenarioDescriptions } from "./scenarios.js";

type ParsedOptions = Map<string, string>;

function parseOptions(args: readonly string[]): ParsedOptions {
  const options = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!key?.startsWith("--")) {
      throw new Error(`Unexpected argument "${key ?? ""}"`);
    }
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Option ${key} requires a value`);
    }
    options.set(key.slice(2), value);
    index += 1;
  }
  return options;
}

function numberOption(
  options: ParsedOptions,
  name: string,
  fallback: number,
): number {
  const value = options.get(name);
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new Error(`--${name} must be a number`);
  }
  return number;
}

function showHelp(): void {
  console.log(
    [
      "Usage:",
      "  sim run --meters 100 --days 1 --speed 288 --scenario faults",
      "  sim list-scenarios",
      "  sim ac --meters 10 --meter meter-00001 --packet-id 13",
      "  sim ac --meters 10 --meter meter-00001 --packet-id 119",
      "",
      "Broker URL comes from MQTT_URL (default mqtt://localhost:1883).",
      "Remote MQTT brokers require ALLOW_REMOTE=true.",
    ].join("\n"),
  );
}

async function main(args: readonly string[]): Promise<void> {
  const [command, ...commandArgs] = args;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    showHelp();
    return;
  }
  if (command === "list-scenarios") {
    console.log(JSON.stringify(listScenarioDescriptions(), null, 2));
    return;
  }

  const options = parseOptions(commandArgs);
  const meters = numberOption(options, "meters", 10);
  if (command === "run") {
    const scenario = options.get("scenario");
    const meterId = options.get("meter");
    await runSimulation(
      {
        meters,
        days: numberOption(options, "days", 1),
        speed: numberOption(options, "speed", 1),
        ...(scenario === undefined ? {} : { scenario }),
        ...(meterId === undefined ? {} : { meterId }),
      },
    );
    return;
  }

  if (command === "ac") {
    const packetId = numberOption(options, "packet-id", -1);
    if (!isAcPacketId(packetId)) {
      throw new Error(
        `--packet-id must be one of ${availableAcPacketIds().join(", ")}`,
      );
    }
    const meterId = options.get("meter");
    if (!meterId) throw new Error("The ac command requires --meter <meter-id>");
    await publishAcEvent(meters, meterId, packetId);
    return;
  }

  if (command === "fleet") {
    console.log(JSON.stringify(createFleet(meters), null, 2));
    return;
  }
  throw new Error(`Unknown command "${command}"`);
}

void main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
