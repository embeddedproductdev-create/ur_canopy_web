import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from "@angular/core";

/** "2026-10-05" as "05-10-2026"; anything else as an empty string. */
function toDisplay(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : "";
}

/** "05-10-2026" as "2026-10-05" when it is a real calendar date; null otherwise. */
function toIso(text: string): string | null {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(text.trim());
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

/**
 * A date entered as dd-mm-yyyy (the design), with a calendar button. The value going in and out is an ISO
 * date (yyyy-mm-dd). A native date input, kept out of sight, provides the calendar and keeps the min/max.
 */
@Component({
  selector: "app-date-field",
  standalone: true,
  template: `
    <span class="date-field">
      <input class="date-text" type="text" inputmode="numeric" placeholder="dd-mm-yyyy" maxlength="10" autocomplete="off"
        [attr.aria-label]="label || null" [value]="display" (input)="onType($any($event.target).value)" (blur)="onBlur($any($event.target))" />
      <button class="date-open" type="button" aria-label="Open calendar" (click)="openPicker(native)">
        <i class="fa-regular fa-calendar" aria-hidden="true"></i>
      </button>
      <input #native class="date-native" type="date" tabindex="-1" aria-hidden="true"
        [attr.name]="name || null" [value]="value" [attr.min]="min || null" [attr.max]="max || null"
        (change)="onPicked($any($event.target).value)" />
    </span>
  `,
  styles: [`
    :host { display: block; }
    .date-field { position: relative; display: flex; align-items: center; }
    .date-text { width: 100%; min-width: 150px; height: 38px; padding: 0 38px 0 12px; border: 1px solid #d5dadd; border-radius: 10px; background: #fff; color: var(--u-ink); font-size: 12px; }
    .date-text::placeholder { color: #aab1b7; }
    .date-open { position: absolute; right: 4px; width: 30px; height: 30px; border: 0; background: transparent; color: #6f7782; font-size: 14px; cursor: pointer; }
    .date-native { position: absolute; right: 0; bottom: 0; width: 1px; height: 1px; padding: 0; border: 0; opacity: 0; pointer-events: none; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DateFieldComponent {
  @Input() value = "";
  @Input() name = "";
  @Input() label = "";
  @Input() min = "";
  @Input() max = "";
  @Output() readonly valueChange = new EventEmitter<string>();

  /** What the user is typing; null shows the stored date. */
  typed: string | null = null;

  get display(): string {
    return this.typed ?? toDisplay(this.value);
  }

  onType(text: string): void {
    this.typed = text;
    if (text === "") {
      this.valueChange.emit("");
      return;
    }
    const iso = toIso(text);
    if (iso !== null) this.valueChange.emit(iso);
  }

  /** Leaving a half-typed field puts the stored date back (the input keeps what was typed otherwise). */
  onBlur(input: HTMLInputElement): void {
    this.typed = null;
    input.value = this.display;
  }

  onPicked(iso: string): void {
    this.typed = null;
    this.valueChange.emit(iso);
  }

  openPicker(native: HTMLInputElement): void {
    if (typeof native.showPicker === "function") native.showPicker();
    else native.click();
  }
}
