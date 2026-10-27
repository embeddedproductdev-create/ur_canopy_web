import { ChangeDetectionStrategy, Component, Input } from "@angular/core";
import { NgApexchartsModule, type ApexOptions } from "ng-apexcharts";

@Component({
  selector: "app-chart-card",
  standalone: true,
  imports: [NgApexchartsModule],
  template: `
    <article class="chart-card">
      <header class="chart-header">
        <div><h3>{{ title }}</h3><p>{{ subtitle }}</p></div>
        @if (tag) { <span class="chart-tag">{{ tag }}</span> }
      </header>
      <div class="chart-content">
        @if (loading) {
          <div class="chart-state"><span class="loading-spinner"></span><span>Loading chart…</span></div>
        } @else if (error) {
          <div class="chart-state error-state"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>{{ error }}</span></div>
        } @else if (empty) {
          <div class="chart-state"><i class="fa-regular fa-chart-bar" aria-hidden="true"></i><span>No chart data for these filters</span></div>
        } @else {
          <apx-chart
            [series]="options.series!"
            [chart]="options.chart!"
            [xaxis]="options.xaxis!"
            [yaxis]="options.yaxis!"
            [dataLabels]="options.dataLabels!"
            [stroke]="options.stroke!"
            [colors]="options.colors!"
            [fill]="options.fill!"
            [grid]="options.grid!"
            [legend]="options.legend!"
            [tooltip]="options.tooltip!"
            [markers]="options.markers!"
            [plotOptions]="options.plotOptions!"
          />
        }
      </div>
    </article>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .chart-card { overflow: hidden; min-height: 326px; border: 1px solid #e9edf0; border-radius: 11px; background: #fff; }
    .chart-header { display: flex; align-items: flex-start; justify-content: space-between; padding: 17px 18px 7px; }
    .chart-header h3 { margin: 0; color: #294156; font-size: 12px; font-weight: 700; }
    .chart-header p { margin: 5px 0 0; color: #8b98a3; font-size: 9px; }
    .chart-tag { padding: 5px 8px; border-radius: 5px; background: #f1f6f3; color: #388466; font-size: 8px; font-weight: 700; }
    .chart-content { min-height: 265px; padding: 0 7px 10px; }
    .chart-state { display: flex; min-height: 250px; align-items: center; justify-content: center; gap: 9px; color: #91a0ab; font-size: 10px; }
    .chart-state > i { font-size: 17px; }
    .error-state { color: #c56760; }
    .loading-spinner { width: 16px; height: 16px; border: 2px solid #e2eee8; border-top-color: #39866b; border-radius: 50%; animation: spin .8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    :host ::ng-deep .apexcharts-canvas { margin: 0 auto; }
    :host ::ng-deep .apexcharts-legend-text { color: #71808d !important; font-size: 9px !important; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChartCardComponent {
  @Input({ required: true }) title!: string;
  @Input() subtitle = "";
  @Input() tag = "";
  @Input({ required: true }) options!: ApexOptions;
  @Input() loading = false;
  @Input() empty = false;
  @Input() error = "";
}
