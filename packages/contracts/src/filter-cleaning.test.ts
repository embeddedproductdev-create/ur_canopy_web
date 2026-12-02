import { describe, expect, it } from "vitest";
import { filterCleaningStatus } from "./filter-cleaning.js";

const rules = { upcomingWithinDays: 7, missedAfterDaysLate: 7 };
const at = (today: string, lastCleanedOn: string | null = "2026-11-01", intervalDays = 30) =>
  filterCleaningStatus({ lastCleanedOn, intervalDays, today, ...rules });

// The client's example (answered question C1): last cleaning 1 November, every 30 days.
describe("filter cleaning status (client answer C1)", () => {
  it("calculates the next due date from the last cleaning and the interval", () => {
    expect(at("2026-11-10").nextDue).toBe("2026-12-01");
    expect(at("2026-11-10", "2026-02-27", 2).nextDue).toBe("2026-03-01");
    expect(at("2026-11-10", "2025-12-15", 30).nextDue).toBe("2026-01-14");
  });

  it("is Completed while the next cleaning is more than 7 days away", () => {
    expect(at("2026-11-02")).toMatchObject({ status: "completed", daysUntilDue: 29, daysLate: 0 });
    expect(at("2026-11-23").status).toBe("completed");
  });

  it("is Upcoming when the cleaning is due within the next 7 days", () => {
    expect(at("2026-11-24")).toMatchObject({ status: "upcoming", daysUntilDue: 7 });
    expect(at("2026-11-30")).toMatchObject({ status: "upcoming", daysUntilDue: 1 });
  });

  it("is Due Today on the scheduled date", () => {
    expect(at("2026-12-01")).toMatchObject({ status: "due_today", daysUntilDue: 0, daysLate: 0 });
  });

  it("is Delayed from 1 to 7 days after the due date (2 to 8 December)", () => {
    expect(at("2026-12-02")).toMatchObject({ status: "delayed", daysLate: 1 });
    expect(at("2026-12-08")).toMatchObject({ status: "delayed", daysLate: 7 });
  });

  it("is Missed more than 7 days after the due date (from 9 December)", () => {
    expect(at("2026-12-09")).toMatchObject({ status: "missed", daysLate: 8 });
    expect(at("2027-03-01").status).toBe("missed");
  });

  it("follows the thresholds it is given", () => {
    const tight = { lastCleanedOn: "2026-11-01", intervalDays: 10, upcomingWithinDays: 2, missedAfterDaysLate: 1 };
    expect(filterCleaningStatus({ ...tight, today: "2026-11-08" }).status).toBe("completed");
    expect(filterCleaningStatus({ ...tight, today: "2026-11-09" }).status).toBe("upcoming");
    expect(filterCleaningStatus({ ...tight, today: "2026-11-12" }).status).toBe("delayed");
    expect(filterCleaningStatus({ ...tight, today: "2026-11-13" }).status).toBe("missed");
  });

  it("has no status and no due date when no cleaning was ever recorded", () => {
    expect(at("2026-11-10", null)).toEqual({ nextDue: null, status: null, daysUntilDue: null, daysLate: 0 });
  });

  it("refuses a date that is not YYYY-MM-DD or an interval below one day", () => {
    expect(() => at("2026-11-10", "01/11/2026")).toThrow(/YYYY-MM-DD/);
    expect(() => at("10 Nov")).toThrow(/YYYY-MM-DD/);
    expect(() => at("2026-11-10", "2026-11-01", 0)).toThrow(/interval/i);
  });
});
