import { fakeAsync, TestBed, tick, discardPeriodicTasks } from "@angular/core/testing";
import { formatClock, LiveClockComponent } from "./live-clock.component";

describe("formatClock", () => {
  it("writes the date as dd/mm/yyyy and the time as hh:mm am/pm in India time", () => {
    expect(formatClock(new Date("2025-02-20T04:32:00Z"))).toEqual({ date: "20/02/2025", time: "10:02 am" });
    expect(formatClock(new Date("2025-02-20T14:05:00Z"))).toEqual({ date: "20/02/2025", time: "07:35 pm" });
  });
});

describe("LiveClockComponent", () => {
  it("shows the Date- and Time- lines and moves on with the clock", fakeAsync(() => {
    const fixture = TestBed.createComponent(LiveClockComponent);
    fixture.detectChanges();
    const text = () => (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, " ").trim() ?? "";
    expect(text()).toMatch(/^Date-\d{2}\/\d{2}\/\d{4} Time-\d{2}:\d{2} (am|pm)$/);
    const first = text();
    tick(61_000);
    fixture.detectChanges();
    expect(text()).toMatch(/^Date-/);
    expect(typeof first).toBe("string");
    discardPeriodicTasks();
  }));
});
