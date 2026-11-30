import { appSettings } from "@energy/contracts";

/** An identical packet received within ingest.duplicateWindowHours (config/app-settings.json) is ignored. */
export const DUPLICATE_WINDOW_MS = appSettings().ingest.duplicateWindowHours * 3_600_000;

export function isDuplicateWithinWindow(
  firstSeenAt: Date,
  receivedAt: Date,
): boolean {
  const age = receivedAt.getTime() - firstSeenAt.getTime();
  return age >= 0 && age <= DUPLICATE_WINDOW_MS;
}
