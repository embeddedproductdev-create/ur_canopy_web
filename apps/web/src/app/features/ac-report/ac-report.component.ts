import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import type { ApexOptions } from "ng-apexcharts";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type AcReport, type TrendPeriod } from "../../core/models";
import { BackNavigationService } from "../../shared/layout/back-navigation.service";
import { ApexViewComponent } from "../../shared/components/apex-view.component";
import { acTemperatureOptions, columnOptions } from "../analytics/analytics-charts";

const PERIODS: readonly { readonly id: TrendPeriod; readonly label: string }[] = [
  { id: "1d", label: "1 Day" },
  { id: "1w", label: "1 week" },
  { id: "1m", label: "1 Month" },
  { id: "3m", label: "3 Months" },
  { id: "6m", label: "6 Months" },
  { id: "1y", label: "1 Year" }
];

const CAPTIONS: Readonly<Record<TrendPeriod, string>> = {
  "1d": "Today",
  "1w": "This week",
  "1m": "This month",
  "3m": "Last 3 months",
  "6m": "Last 6 months",
  "1y": "Last year"
};

const DAY_MS = 86_400_000;
const dash = "—";
const pad = (value: number) => String(value).padStart(2, "0");
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Kolkata" });

/** Report page of one AC (Location > Report Page): temperature trend, details, running hours and alerts. */
@Component({
  selector: "app-ac-report",
  standalone: true,
  imports: [ApexViewComponent, RouterLink],
  templateUrl: "./ac-report.component.html",
  styleUrl: "./ac-report.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AcReportComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly backNavigation = inject(BackNavigationService);

  readonly periods = PERIODS;
  /** Where the back arrow goes: the site's Location page. */
  readonly backLink = ["/location", this.route.snapshot.paramMap.get("siteId") ?? ""].filter((part) => part.length > 0);
  readonly period = signal<TrendPeriod>("1d");
  readonly data = signal<AcReport | null>(null);
  readonly loading = signal(true);
  readonly error = signal("");

  readonly caption = computed(() => CAPTIONS[this.period()]);
  readonly hasReports = computed(() => {
    const data = this.data();
    if (data === null) return false;
    return data.temperature.set.some((value) => value !== null) || data.temperature.room.some((value) => value !== null) || data.runningHours.hours.some((hours) => hours > 0);
  });
  readonly temperatureOptions = computed<ApexOptions>(() => {
    const data = this.data();
    return acTemperatureOptions(data?.temperature.labels ?? [], data?.temperature.set ?? [], data?.temperature.room ?? []);
  });
  readonly hoursOptions = computed<ApexOptions>(() => {
    const data = this.data();
    const options = columnOptions(data?.runningHours.labels ?? [], data?.runningHours.hours ?? [], "#2f8cf0", 330, "h");
    return { ...options, xaxis: { ...options.xaxis, labels: { ...options.xaxis?.labels, rotate: 0, hideOverlappingLabels: true }, tickAmount: Math.min(data?.runningHours.labels.length ?? 1, 8) } };
  });
  readonly info = computed(() => {
    const data = this.data();
    if (data === null) return [];
    const { unit, alertCount } = data;
    return [
      { label: "Group", value: unit.siteName },
      { label: "How Long Device Installed", value: this.installedFor(unit.installedAt) },
      { label: "Device Type", value: unit.deviceType ?? dash },
      { label: "Brand", value: unit.make ?? dash },
      { label: "Device Alerts", value: `${pad(alertCount.open)}/${pad(alertCount.total)}` }
    ];
  });
  readonly alertRows = computed(() =>
    (this.data()?.alerts ?? []).map((alert) => ({ ...alert, day: dateFormat.format(new Date(alert.date)) }))
  );

  /** The back arrow: returns to the page the user came from, else to the fallback page. */
  goBack(event: Event): void {
    event.preventDefault();
    this.backNavigation.back(this.backLink);
  }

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

  private installedFor(installedAt: string): string {
    const days = Math.max(0, Math.floor((Date.now() - Date.parse(installedAt)) / DAY_MS));
    if (Number.isNaN(days)) return dash;
    return days === 0 ? "Today" : days === 1 ? "1 day" : `${days} days`;
  }

  private load(): void {
    const claims = this.claims();
    const acId = this.route.snapshot.paramMap.get("acId") ?? "";
    if (claims === null) {
      this.error.set("Sign in again to view this report.");
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.error.set("");
    this.dataPort
      .getAcReport(toDataScope(claims), acId, this.period())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.data.set(data);
          this.loading.set(false);
        },
        error: () => {
          this.error.set("The report could not be loaded. Try again.");
          this.data.set(null);
          this.loading.set(false);
        }
      });
  }
}
