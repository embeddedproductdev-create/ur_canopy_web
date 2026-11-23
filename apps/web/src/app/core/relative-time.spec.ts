import { relativeTimeLabel } from "./relative-time";

describe("relativeTimeLabel", () => {
  const now = Date.parse("2026-11-21T10:00:00.000Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it("returns null when there is no time, or the time is not valid", () => {
    expect(relativeTimeLabel(null, now)).toBeNull();
    expect(relativeTimeLabel("not a date", now)).toBeNull();
  });

  it("says 'just now' for under a minute and a half, and for clock skew into the future", () => {
    expect(relativeTimeLabel(ago(20_000), now)).toBe("just now");
    expect(relativeTimeLabel(ago(89_000), now)).toBe("just now");
    expect(relativeTimeLabel(ago(-30_000), now)).toBe("just now");
  });

  it("uses minutes, hours and days", () => {
    expect(relativeTimeLabel(ago(5 * 60_000), now)).toBe("5 min ago");
    expect(relativeTimeLabel(ago(59 * 60_000), now)).toBe("59 min ago");
    expect(relativeTimeLabel(ago(3 * 3_600_000), now)).toBe("3 h ago");
    expect(relativeTimeLabel(ago(2 * 86_400_000), now)).toBe("2 d ago");
  });
});
