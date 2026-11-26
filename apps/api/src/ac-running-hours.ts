import { toAcStateView } from "./ac-state.js";

/**
 * How long one AC report counts as "running" (assumption A11): while the AC reported itself on, the time to the next
 * report, but never more than `windowMs` (a longer silence is not counted as running time).
 */
export function runningMs(state: Record<string, unknown> | null, at: Date, next: Date, windowMs: number): number {
  if (toAcStateView(state)?.power !== "ON") return 0;
  return Math.min(Math.max(next.getTime() - at.getTime(), 0), windowMs);
}
