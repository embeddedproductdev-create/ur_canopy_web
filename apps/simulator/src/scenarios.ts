import {
  config,
  isScenarioName,
  type ScenarioName,
} from "./config.js";
import type { SimulatorMeter } from "./fleet.js";

export function selectScenarioAssignments(
  selection: string | undefined,
  meters: readonly SimulatorMeter[],
  chosenMeterId?: string,
): Map<string, Set<ScenarioName>> {
  const assignments = new Map<string, Set<ScenarioName>>();
  if (!selection || selection === "none") return assignments;

  const requestedNames =
    selection === "faults"
      ? config.faults.scenarios.map((scenario) => scenario.name)
      : selection.split(",").map((name) => name.trim());
  const names: ScenarioName[] = [];
  for (const name of requestedNames) {
    if (!isScenarioName(name)) {
      throw new Error(
        `Unknown scenario "${name}". Use "sim list-scenarios" to see available names.`,
      );
    }
    names.push(name);
  }

  if (chosenMeterId) {
    if (!meters.some((meter) => meter.meterId === chosenMeterId)) {
      throw new Error(`Unknown meter "${chosenMeterId}" in the selected fleet`);
    }
    assignments.set(chosenMeterId, new Set(names));
    return assignments;
  }

  if (selection === "faults") {
    names.forEach((name, index) => {
      const meter = meters[index % meters.length];
      if (!meter) throw new Error("Cannot assign scenarios to an empty fleet");
      const current = assignments.get(meter.meterId) ?? new Set<ScenarioName>();
      current.add(name);
      assignments.set(meter.meterId, current);
    });
    return assignments;
  }

  const firstMeter = meters[0];
  if (!firstMeter) throw new Error("Cannot run a scenario with an empty fleet");
  assignments.set(firstMeter.meterId, new Set(names));
  return assignments;
}

export function listScenarioDescriptions(): Array<{
  name: ScenarioName;
  expectedOutcome: string;
}> {
  return config.faults.scenarios.map(({ name, expectedOutcome }) => {
    if (!isScenarioName(name)) {
      throw new Error(`Unknown scenario "${name}" in config`);
    }
    return { name, expectedOutcome };
  });
}
