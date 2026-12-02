import { appSettings, filterCleaningStatus, type FilterCleaningResult } from "@energy/contracts";
import type { AcDetails } from "./types.js";

/** Today as `YYYY-MM-DD` in the given time zone. */
export function todayIn(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The schedule of one AC: its own interval, or the default of config/app-settings.json (filterCleaning). */
export interface FilterCleaningSchedule extends FilterCleaningResult {
  intervalDays: number;
}

export function filterCleaningSchedule(
  details: Partial<AcDetails> | undefined,
  today: string,
): FilterCleaningSchedule {
  const { defaultIntervalDays, upcomingWithinDays, missedAfterDaysLate } = appSettings().filterCleaning;
  const intervalDays = details?.filterCleaningIntervalDays ?? defaultIntervalDays;
  const result = filterCleaningStatus({
    lastCleanedOn: details?.filterCleaningDate ?? null,
    intervalDays,
    today,
    upcomingWithinDays,
    missedAfterDaysLate,
  });
  return { intervalDays, ...result };
}
