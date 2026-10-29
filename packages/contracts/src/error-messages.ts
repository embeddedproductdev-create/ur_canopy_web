import messages from "./data/device-error-messages.json" with { type: "json" };
import type { ErrorSource } from "./types.js";

export const TIMEOUT_MESSAGE = "The command timed out waiting for the device to respond.";

const tables: Readonly<Record<ErrorSource, Readonly<Record<string, string>>>> = {
  GATEWAY: messages.GATEWAY,
  NODE: messages.NODE,
};

export function describeDeviceError(
  source: ErrorSource,
  code: number | string,
): string {
  const key = String(code);
  return tables[source][key] ?? key;
}
