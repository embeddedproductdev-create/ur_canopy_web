/**
 * Filter cleaning schedule (client answer C1, 2026-11-28). Dates are calendar days written YYYY-MM-DD in the
 * site's time zone, so no time-of-day or daylight-saving rule can move a due date.
 *
 * Completed: cleaned and the next cleaning is more than `upcomingWithinDays` away.
 * Upcoming: due within the next `upcomingWithinDays` days. Due Today: the scheduled day.
 * Delayed: 1 to `missedAfterDaysLate` days after the due date. Missed: later than that.
 */
export type FilterCleaningStatus = "completed" | "upcoming" | "due_today" | "delayed" | "missed";

export interface FilterCleaningInput {
  /** The last cleaning, or null when none was ever recorded. */
  lastCleanedOn: string | null;
  intervalDays: number;
  /** Today in the site's time zone. */
  today: string;
  upcomingWithinDays: number;
  missedAfterDaysLate: number;
}

export interface FilterCleaningResult {
  nextDue: string | null;
  status: FilterCleaningStatus | null;
  /** Days until the next due date (negative once it has passed); null without a cleaning date. */
  daysUntilDue: number | null;
  /** Days past the due date, 0 when not late. */
  daysLate: number;
}

const DAY_MS = 86_400_000;

function dayNumber(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`A date must be YYYY-MM-DD, got "${value}"`);
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const time = Date.UTC(year, month - 1, day);
  if (new Date(time).toISOString().slice(0, 10) !== value) throw new Error(`A date must be YYYY-MM-DD, got "${value}"`);
  return Math.round(time / DAY_MS);
}

function dayText(number: number): string {
  return new Date(number * DAY_MS).toISOString().slice(0, 10);
}

export function filterCleaningStatus(input: FilterCleaningInput): FilterCleaningResult {
  if (!Number.isInteger(input.intervalDays) || input.intervalDays < 1) {
    throw new Error("The filter cleaning interval must be a whole number of days, at least 1");
  }
  const today = dayNumber(input.today);
  if (input.lastCleanedOn === null) return { nextDue: null, status: null, daysUntilDue: null, daysLate: 0 };
  const due = dayNumber(input.lastCleanedOn) + input.intervalDays;
  const daysUntilDue = due - today;
  const daysLate = Math.max(0, today - due);
  let status: FilterCleaningStatus;
  if (daysUntilDue > input.upcomingWithinDays) status = "completed";
  else if (daysUntilDue > 0) status = "upcoming";
  else if (daysUntilDue === 0) status = "due_today";
  else if (daysLate <= input.missedAfterDaysLate) status = "delayed";
  else status = "missed";
  return { nextDue: dayText(due), status, daysUntilDue, daysLate };
}
