import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from "@angular/core";

const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" });
const TIME_FORMAT = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });

/** "20/02/2025" and "10:02 am", in India time, as the header of the Location screens shows them. */
export function formatClock(date: Date): { date: string; time: string } {
  return { date: DATE_FORMAT.format(date), time: TIME_FORMAT.format(date).replace(/\s+/g, " ").toLowerCase() };
}

/** The "Date-dd/mm/yyyy Time-hh:mm am" block in the header of the Location, site and Energy pages. */
@Component({
  selector: "app-live-clock",
  standalone: true,
  template: `<i class="fa-regular fa-calendar" aria-hidden="true"></i><span class="clock-text">Date-{{ clock().date }} <br />Time-{{ clock().time }}</span>`,
  styles: [
    `
      :host { display: inline-flex; align-items: center; gap: 8px; color: var(--u-muted, #6b7785); font-size: 12px; line-height: 1.35; white-space: nowrap; }
      i { font-size: 18px; color: var(--u-ink, #20384e); }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LiveClockComponent {
  readonly clock = signal(formatClock(new Date()));

  constructor() {
    const timer = setInterval(() => this.clock.set(formatClock(new Date())), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
