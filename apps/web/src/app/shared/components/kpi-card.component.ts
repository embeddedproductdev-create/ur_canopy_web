import { ChangeDetectionStrategy, Component, Input } from "@angular/core";
import type { KpiValue } from "../../core/models";

@Component({
  selector: "app-kpi-card",
  standalone: true,
  template: `
    <article class="kpi-card">
      <div class="kpi-top">
        <span>{{ metric.label }}</span>
        <span class="kpi-icon" [class.kpi-icon-green]="metric.trend === 'up'">
          <i class="fa-solid" [class.fa-bolt]="metric.label === 'Total consumption'"
             [class.fa-leaf]="metric.label === 'Energy saved'"
             [class.fa-indian-rupee-sign]="metric.label === 'Cost savings'"
             [class.fa-cloud]="metric.label === 'CO₂ mitigated'"
             [class.fa-gauge-high]="metric.label === 'Efficacy ratio'"
             [class.fa-clock]="metric.label === 'Running hours'"
             aria-hidden="true"></i>
        </span>
      </div>
      <div class="kpi-value">{{ metric.value }} <small>{{ metric.unit }}</small></div>
      <div class="kpi-detail">
        <span class="kpi-trend" [class.trend-down]="metric.trend === 'down'" [class.trend-neutral]="metric.trend === 'neutral'">
          @if (metric.trend === "up") { <i class="fa-solid fa-arrow-trend-up" aria-hidden="true"></i> }
          @else if (metric.trend === "down") { <i class="fa-solid fa-arrow-trend-down" aria-hidden="true"></i> }
          @else { <i class="fa-solid fa-minus" aria-hidden="true"></i> }
        </span>
        <span>{{ metric.detail }}</span>
      </div>
    </article>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .kpi-card { min-height: 123px; padding: 15px 16px 13px; border: 1px solid #e9edf0; border-radius: 11px; background: #fff; box-shadow: 0 2px 7px #21364905; }
    .kpi-top { display: flex; align-items: center; justify-content: space-between; color: #72808d; font-size: 9px; font-weight: 600; }
    .kpi-icon { display: grid; width: 28px; height: 28px; place-items: center; border-radius: 8px; background: #f0f4f6; color: #738696; font-size: 11px; }
    .kpi-icon-green { background: #edf7f2; color: #37866c; }
    .kpi-value { margin-top: 6px; color: #20384e; font-size: clamp(19px, 1.8vw, 24px); font-weight: 700; letter-spacing: -.8px; line-height: 1.2; white-space: nowrap; }
    .kpi-value small { color: #85919c; font-size: 9px; font-weight: 500; letter-spacing: 0; }
    .kpi-detail { display: flex; align-items: center; gap: 5px; margin-top: 8px; color: #99a3ac; font-size: 8px; white-space: nowrap; }
    .kpi-trend { color: #3f9a75; font-size: 9px; }
    .kpi-trend.trend-down { color: #3f9a75; }
    .kpi-trend.trend-neutral { color: #99a3ac; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class KpiCardComponent {
  @Input({ required: true }) metric!: KpiValue;
}
