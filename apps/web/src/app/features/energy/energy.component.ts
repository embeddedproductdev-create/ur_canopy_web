import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import type { ApexOptions } from "ng-apexcharts";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type SiteEnergy, type TrendPeriod } from "../../core/models";
import { ApexViewComponent } from "../../shared/components/apex-view.component";
import { CHART_COLORS, columnOptions, gaugeOptions, ringOptions } from "../analytics/analytics-charts";

const PERIODS: readonly { readonly id: TrendPeriod; readonly label: string }[] = [
  { id: "1d", label: "1 Day" },
  { id: "1w", label: "1 week" },
  { id: "1m", label: "1 Month" },
  { id: "3m", label: "3 Months" },
  { id: "6m", label: "6 Months" },
  { id: "1y", label: "1 Year" }
];

/** The mains frequency gauge spans 45 to 55 Hz around the nominal 50 Hz. */
const FREQUENCY_MIN = 45;
const FREQUENCY_SPAN = 10;

/** Location > Energy consumption (kWh): trend, power factor, frequency and each meter's voltage. */
@Component({
  selector: "app-energy",
  standalone: true,
  imports: [ApexViewComponent, RouterLink],
  templateUrl: "./energy.component.html",
  styleUrl: "./energy.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class EnergyComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly periods = PERIODS;
  readonly period = signal<TrendPeriod>("1d");
  readonly data = signal<SiteEnergy | null>(null);
  readonly loading = signal(true);
  readonly error = signal("");

  readonly trendOptions = computed<ApexOptions>(() => {
    const data = this.data();
    return columnOptions(data?.labels ?? [], data?.kwh ?? [], CHART_COLORS.sky, 320, "kWh");
  });
  readonly powerFactorText = computed(() => this.format(this.data()?.powerFactor ?? null, 2, ""));
  readonly frequencyText = computed(() => this.format(this.data()?.frequencyHz ?? null, 2, " Hz"));
  readonly powerFactorRing = computed<ApexOptions>(() => ringOptions(Math.round((this.data()?.powerFactor ?? 0) * 100)));
  readonly frequencyGauge = computed<ApexOptions>(() => {
    const hz = this.data()?.frequencyHz;
    const percent = hz === null || hz === undefined ? 0 : Math.min(100, Math.max(0, ((hz - FREQUENCY_MIN) / FREQUENCY_SPAN) * 100));
    return gaugeOptions(Math.round(percent), 220);
  });

  ngOnInit(): void {
    this.load();
  }

  choosePeriod(period: TrendPeriod): void {
    this.period.set(period);
    this.load();
  }

  retry(): void {
    this.load();
  }

  voltageText(voltage: number | null): string {
    return this.format(voltage, 2, " V");
  }

  private format(value: number | null, digits: number, unit: string): string {
    return value === null ? "—" : `${Number(value.toFixed(digits))}${unit}`;
  }

  private load(): void {
    const claims = this.claims();
    const siteId = this.route.snapshot.paramMap.get("siteId") ?? "";
    if (claims === null) {
      this.error.set("Sign in again to view this page.");
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.error.set("");
    this.dataPort
      .getSiteEnergy(toDataScope(claims), siteId, this.period())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.data.set(data);
          this.loading.set(false);
        },
        error: () => {
          this.error.set("The energy data could not be loaded. Try again.");
          this.data.set(null);
          this.loading.set(false);
        }
      });
  }
}
