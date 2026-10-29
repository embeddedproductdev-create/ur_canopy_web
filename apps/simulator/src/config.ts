import fleetConfig from "../config/fleet.json" with { type: "json" };

export type SimulatorConfig = typeof fleetConfig;
export type SiteType = "office" | "mall" | "factory";
export type ScenarioName =
  | "duplicate-delivery"
  | "counter-reset"
  | "offline-gap"
  | "bad-json"
  | "missing-required-field"
  | "out-of-range-value"
  | "delayed-burst-of-old-messages"
  | "out-of-order-delivery"
  | "node-communication-timeout";

export const config: SimulatorConfig = fleetConfig;

export const scenarioNames: readonly ScenarioName[] = [
  "duplicate-delivery",
  "counter-reset",
  "offline-gap",
  "bad-json",
  "missing-required-field",
  "out-of-range-value",
  "delayed-burst-of-old-messages",
  "out-of-order-delivery",
  "node-communication-timeout",
];

export function isScenarioName(value: string): value is ScenarioName {
  return scenarioNames.includes(value as ScenarioName);
}

export function isSiteType(value: string): value is SiteType {
  return Object.hasOwn(config.simulation.siteTypes, value);
}
