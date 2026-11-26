import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";

/** Segment polygons of one digit in a 60 x 100 box: a top, b upper right, c lower right, d bottom, e lower left, f upper left, g middle. */
const SEGMENTS: Readonly<Record<string, string>> = {
  a: "8,8 14,2 46,2 52,8 46,14 14,14",
  b: "54,10 60,16 60,40 54,46 48,40 48,16",
  c: "54,54 60,60 60,84 54,90 48,84 48,60",
  d: "8,92 14,86 46,86 52,92 46,98 14,98",
  e: "6,54 12,60 12,84 6,90 0,84 0,60",
  f: "6,10 12,16 12,40 6,46 0,40 0,16",
  g: "8,50 14,44 46,44 52,50 46,56 14,56"
};
const SEGMENT_NAMES = Object.keys(SEGMENTS);

const LIT: Readonly<Record<string, string>> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abdeg",
  "3": "abcdg",
  "4": "bcfg",
  "5": "acdfg",
  "6": "acdefg",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
  "-": "g",
  "—": "g"
};

/** A seven-segment display of the digits in `value`, as on the AC cards of the design. Characters it cannot draw are skipped. */
@Component({
  selector: "app-seven-segment",
  standalone: true,
  template: `
    @for (digit of digits(); track $index) {
      <svg class="digit" viewBox="0 0 60 100" aria-hidden="true">
        @for (name of segmentNames; track name) {
          <polygon class="seg" [class.on]="digit.includes(name)" [attr.points]="polygon(name)" />
        }
      </svg>
    }
    <span class="sr-only">{{ value() }}</span>
  `,
  styles: [
    `
      :host { display: inline-flex; align-items: stretch; gap: .12em; height: 1em; font-size: inherit; transform: skewX(-8deg); }
      .digit { height: 100%; width: auto; aspect-ratio: 60 / 100; overflow: visible; }
      .seg { fill: currentColor; opacity: 0; }
      .seg.on { opacity: 1; }
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SevenSegmentComponent {
  readonly value = input.required<string>();
  readonly segmentNames = SEGMENT_NAMES;
  readonly digits = computed(() => [...this.value()].filter((char) => char in LIT).map((char) => LIT[char] ?? ""));

  polygon(name: string): string {
    return SEGMENTS[name] ?? "";
  }
}
