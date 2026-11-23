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

/** IR AC control family (packets 3/103/13/113/4/104 and group/multi-unicast ACKs); AC spec section 5. */
export function describeAcDeviceError(code: number | string): string {
  const key = String(code);
  const table: Readonly<Record<string, string>> = messages.AC;
  return table[key] ?? key;
}
