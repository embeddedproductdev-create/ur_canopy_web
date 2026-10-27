import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from "@angular/core";
import type { ApexOptions } from "ng-apexcharts";
import { forkJoin } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import {
  toDataScope,
  type DashboardData,
  type DashboardFilters,
  type Site
} from "../../core/models";
import { ChartCardComponent } from "../../shared/components/chart-card.component";
import { FilterBarComponent } from "../../shared/components/filter-bar.component";
import { KpiCardComponent } from "../../shared/components/kpi-card.component";

function initialFilters(): DashboardFilters {
  const today = new Date().toISOString().slice(0, 10);
  return {
    startDate: `${today.slice(0, 8)}01`,
    endDate: today,
    state: "",
    city: "",
    zone: ""
  };
}

@Component({
  selector: "app-dashboard",
  standalone: true,
  imports: [ChartCardComponent, FilterBarComponent, KpiCardComponent],
  templateUrl: "./dashboard.component.html",
  styleUrl: "./dashboard.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;
  readonly data = signal<DashboardData | null>(null);
  readonly sites = signal<readonly Site[]>([]);
  readonly filters = signal<DashboardFilters>(initialFilters());
  readonly loading = signal(true);
  readonly error = signal("");
  readonly empty = computed(() => (this.data()?.kpis.length ?? 0) === 0);

  readonly energyOptions = computed<ApexOptions>(() => {
    const rows = this.data()?.energy ?? [];
    return {
      chart: { type: "area", height: 235, toolbar: { show: false }, zoom: { enabled: false }, fontFamily: "inherit" },
      series: [
        { name: "Monthly average", data: rows.map((row) => row.monthly) },
        { name: "Today", data: rows.map((row) => row.today) }
      ],
      colors: ["#b9d9cc", "#348b70"],
      dataLabels: { enabled: false },
      stroke: { curve: "smooth", width: [2, 2.5] },
      fill: { type: "gradient", gradient: { opacityFrom: 0.22, opacityTo: 0.02 } },
      xaxis: { categories: rows.map((row) => row.period), labels: { style: { colors: "#94a0aa", fontSize: "9px" } }, axisBorder: { show: false }, axisTicks: { show: false } },
      yaxis: { labels: { style: { colors: "#94a0aa", fontSize: "9px" }, formatter: (value: number) => `${value}k` } },
      grid: { borderColor: "#edf0f2", strokeDashArray: 4, padding: { left: 10, right: 10 } },
      legend: { position: "top", horizontalAlign: "right", fontSize: "9px", markers: { size: 5, offsetX: -3 } },
      tooltip: { y: { formatter: (value: number) => `${value} kWh` } },
      markers: { size: 0, hover: { size: 4 } }
    };
  });

  readonly temperatureOptions = computed<ApexOptions>(() => {
    const rows = this.data()?.temperature ?? [];
    return {
      chart: { type: "line", height: 235, toolbar: { show: false }, zoom: { enabled: false }, fontFamily: "inherit" },
      series: [
        { name: "Set temperature", data: rows.map((row) => row.setTemperature) },
        { name: "Room temperature", data: rows.map((row) => row.roomTemperature) }
      ],
      colors: ["#a9cbbd", "#e3a75c"],
      dataLabels: { enabled: false },
      stroke: { curve: "smooth", width: [2, 2.5], dashArray: [5, 0] },
      xaxis: { categories: rows.map((row) => row.time), labels: { style: { colors: "#94a0aa", fontSize: "9px" } }, axisBorder: { show: false }, axisTicks: { show: false } },
      yaxis: { min: 18, max: 30, tickAmount: 4, labels: { style: { colors: "#94a0aa", fontSize: "9px" }, formatter: (value: number) => `${value}°` } },
      grid: { borderColor: "#edf0f2", strokeDashArray: 4, padding: { left: 10, right: 10 } },
      legend: { position: "top", horizontalAlign: "right", fontSize: "9px", markers: { size: 5, offsetX: -3 } },
      tooltip: { y: { formatter: (value: number) => `${value.toFixed(1)} °C` } },
      markers: { size: 3, strokeWidth: 0, hover: { size: 5 } }
    };
  });

  ngOnInit(): void {
    this.load();
  }

  onFiltersChanged(filters: DashboardFilters): void {
    this.filters.set(filters);
    this.load();
  }

  retry(): void {
    this.load();
  }

  clearLocationFilters(): void {
    this.onFiltersChanged({
      ...this.filters(),
      state: "",
      city: "",
      zone: ""
    });
  }

  private load(): void {
    const claims = this.claims();
    if (claims === null) {
      this.error.set("Sign in again to load your workspace.");
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.error.set("");
    forkJoin({
      sites: this.dataPort.getSites(toDataScope(claims)),
      dashboard: this.dataPort.getDashboard(toDataScope(claims), this.filters())
    }).subscribe({
      next: ({ sites, dashboard }) => {
        this.sites.set(sites);
        this.data.set(dashboard);
        this.loading.set(false);
      },
      error: () => {
        this.error.set("Dashboard data could not be loaded. Try again.");
        this.loading.set(false);
        this.data.set(null);
      }
    });
  }
}
