export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

export interface ClockEnvironment {
  NODE_ENV?: string;
  SIM_CLOCK?: string;
}

export function resolveReceivedAt(
  packet: Record<string, unknown>,
  clock: Clock,
  environment: ClockEnvironment,
  receivedAt = clock.now(),
): Date {
  if (environment.NODE_ENV !== "development" || environment.SIM_CLOCK !== "true") {
    return receivedAt;
  }

  const simulatedTimestamp = packet._simTs;
  if (simulatedTimestamp === undefined) {
    return receivedAt;
  }
  if (
    typeof simulatedTimestamp !== "string" &&
    typeof simulatedTimestamp !== "number"
  ) {
    throw new Error("_simTs must be a date string or epoch-millisecond number");
  }

  const date = new Date(simulatedTimestamp);
  if (!Number.isFinite(date.getTime())) {
    throw new Error("_simTs is not a valid timestamp");
  }
  return date;
}
