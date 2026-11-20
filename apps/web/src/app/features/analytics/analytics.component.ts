import {
  ChangeDetectionStrategy,
  Component,
  computed,
  HostListener,
  inject,
  OnInit,
  signal
} from "@angular/core";
import type { ApexOptions } from "ng-apexcharts";
import { forkJoin } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import {
  toDataScope,
  type AnalyticsData,
  type AnalyticsFilters,
  type RankedRow,
  type Site,
  type TrendPeriod
} from "../../core/models";
import { ApexViewComponent } from "../../shared/components/apex-view.component";
import {
  CHART_COLORS,
  columnOptions,
  comboOptions,
  donutOptions,
  gaugeOptions,
  groupedOptions,
  redAreaOptions,
  twoLineOptions
} from "./analytics-charts";

const COLLAPSED_ROWS = 4;
const PERIODS: readonly { readonly id: TrendPeriod; readonly label: string }[] = [
  { id: "1d", label: "1 Day" },
  { id: "1w", label: "1 week" },
  { id: "1m", label: "1 Month" },
  { id: "3m", label: "3 Months" },
  { id: "6m", label: "6 Months" },
  { id: "1y", label: "1 Year" }
];

type RankKey = "energy" | "utilization" | "filters";
type SavedUnit = "inr" | "kwh";

function initialFilters(): AnalyticsFilters {
  return { startDate: "", endDate: "", state: "", city: "", store: "" };
}

function unique(values: readonly string[]): readonly string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}

@Component({
  selector: "app-analytics",
  standalone: true,
  imports: [ApexViewComponent],
  templateUrl: "./analytics.component.html",
  styleUrl: "./analytics.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AnalyticsComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;

  readonly periods = PERIODS;
  readonly data = signal<AnalyticsData | null>(null);
  readonly sites = signal<readonly Site[]>([]);
  readonly filters = signal<AnalyticsFilters>(initialFilters());
  readonly loading = signal(true);
  readonly error = signal("");
  readonly savedUnit = signal<SavedUnit>("inr");
  readonly roomPeriod = signal<TrendPeriod>("1d");
  readonly weatherPeriod = signal<TrendPeriod>("1d");
  readonly comparisonPeriod = signal<TrendPeriod>("1d");
  readonly expanded = signal<Readonly<Record<RankKey, boolean>>>({ energy: false, utilization: false, filters: false });
  readonly popupOpen = signal(false);

  readonly states = computed(() => unique(this.sites().map((site) => site.state)));
  readonly cities = computed(() => unique(this.sites().map((site) => site.city)));
  readonly stores = computed(() => unique(this.sites().map((site) => site.name)));
  readonly empty = computed(() => (this.data()?.totals.consumptionKwh ?? 0) === 0);

  readonly kpis = computed(() => {
    const totals = this.data()?.totals;
    if (totals === undefined) {
      return [];
    }
    return [
      { label: "Total Consumption", value: `${totals.consumptionKwh.toFixed(2)} kWh`, tone: "lilac" },
      { label: "Energy Saved", value: `${totals.energySavedKwh.toFixed(2)} kWh`, tone: "cream" },
      { label: "Money Saved", value: `₹ ${totals.moneySavedInr.toFixed(2)}`, tone: "blue" },
      { label: "CO2 Mitigated", value: `${totals.co2KgMitigated.toFixed(2)} Kg CO₂e`, tone: "green" }
    ];
  });

  readonly savedTotal = computed(() => {
    const saved = this.data()?.energySaved;
    if (saved === undefined) {
      return "";
    }
    return this.savedUnit() === "inr"
      ? `₹ ${saved.inrTotal.toLocaleString("en-IN")}`
      : `${saved.kwhTotal.toLocaleString("en-IN")} kWh`;
  });

  readonly monthlyOptions = computed<ApexOptions>(() => {
    const data = this.data();
    return columnOptions(data?.months ?? [], data?.monthly.values ?? [], CHART_COLORS.orange);
  });
  readonly todayOptions = computed<ApexOptions>(() => {
    const today = this.data()?.today;
    return twoLineOptions(today?.hours ?? [], today?.today ?? [], today?.yesterday ?? []);
  });
  readonly savedOptions = computed<ApexOptions>(() => {
    const data = this.data();
    const values = this.savedUnit() === "inr" ? data?.energySaved.inr : data?.energySaved.kwh;
    return columnOptions(data?.months ?? [], values ?? [], CHART_COLORS.teal, 200);
  });
  readonly co2Options = computed<ApexOptions>(() => {
    const data = this.data();
    return columnOptions(data?.months ?? [], data?.co2.values ?? [], CHART_COLORS.blue, 200);
  });
  readonly temperatureOptions = computed<ApexOptions>(() => {
    const temperature = this.data()?.temperature;
    return redAreaOptions(temperature?.labels ?? [], temperature?.set ?? [], temperature?.room ?? []);
  });
  readonly gaugeChart = computed<ApexOptions>(() => gaugeOptions(this.data()?.efficacyRatioPct ?? 0));
  readonly donutChart = computed<ApexOptions>(() => {
    const status = this.data()?.assetHealth.filterStatus;
    return donutOptions(status?.onTime ?? 0, status?.delayed ?? 0, status?.missed ?? 0);
  });
  readonly roomOptions = computed<ApexOptions>(() => {
    const series = this.data()?.roomVsOutside[this.roomPeriod()];
    return comboOptions(series?.labels ?? [], series?.kwh ?? [], series?.temperature ?? []);
  });
  readonly weatherOptions = computed<ApexOptions>(() => {
    const series = this.data()?.kwhWeather[this.weatherPeriod()];
    return comboOptions(series?.labels ?? [], series?.kwh ?? [], series?.temperature ?? []);
  });
  readonly comparisonOptions = computed<ApexOptions>(() => {
    const series = this.data()?.comparison[this.comparisonPeriod()];
    return groupedOptions(series?.labels ?? [], series?.store1 ?? [], series?.store2 ?? []);
  });
  readonly breakdownOptions = computed<ApexOptions>(() => {
    const rows = this.data()?.siteBreakdown ?? [];
    return columnOptions(rows.map((row) => row.name), rows.map((row) => row.value), CHART_COLORS.orange, 260);
  });

  ngOnInit(): void {
    this.load();
  }

  setFilter(field: keyof AnalyticsFilters, value: string): void {
    this.filters.update((current) => ({ ...current, [field]: value }));
  }

  submit(): void {
    this.load();
  }

  retry(): void {
    this.load();
  }

  setSavedUnit(unit: SavedUnit): void {
    this.savedUnit.set(unit);
  }

  rows(key: RankKey): readonly RankedRow[] {
    const health = this.data()?.assetHealth;
    const all =
      key === "energy" ? health?.highEnergySites : key === "utilization" ? health?.highUtilization : health?.filterCleaned;
    return this.expanded()[key] ? (all ?? []) : (all ?? []).slice(0, COLLAPSED_ROWS);
  }

  hasMore(key: RankKey): boolean {
    const health = this.data()?.assetHealth;
    const all =
      key === "energy" ? health?.highEnergySites : key === "utilization" ? health?.highUtilization : health?.filterCleaned;
    return (all?.length ?? 0) > COLLAPSED_ROWS;
  }

  toggleRows(key: RankKey): void {
    this.expanded.update((current) => ({ ...current, [key]: !current[key] }));
  }

  openPopup(): void {
    this.popupOpen.set(true);
  }

  @HostListener("document:keydown.escape")
  closePopup(): void {
    this.popupOpen.set(false);
  }

  formatNumber(value: number): string {
    return value.toLocaleString("en-IN");
  }

  private load(): void {
    const claims = this.claims();
    if (claims === null) {
      this.error.set("Sign in again to view the report.");
      this.loading.set(false);
      return;
    }
    const scope = toDataScope(claims);
    this.loading.set(true);
    this.error.set("");
    forkJoin({
      sites: this.dataPort.getSites(scope),
      data: this.dataPort.getAnalytics(scope, this.filters())
    }).subscribe({
      next: ({ sites, data }) => {
        this.sites.set(sites);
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
