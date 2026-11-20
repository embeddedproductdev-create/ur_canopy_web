import { ChangeDetectionStrategy, Component, Input } from "@angular/core";
import { NgApexchartsModule, type ApexOptions } from "ng-apexcharts";

/** Renders a ready-made ApexOptions object; used by report cards that draw their own headers. */
@Component({
  selector: "app-apex-view",
  standalone: true,
  imports: [NgApexchartsModule],
  template: `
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
      [labels]="options.labels!"
    />
  `,
  styles: [":host { display: block; min-width: 0; }"],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ApexViewComponent {
  @Input({ required: true }) options!: ApexOptions;
}
