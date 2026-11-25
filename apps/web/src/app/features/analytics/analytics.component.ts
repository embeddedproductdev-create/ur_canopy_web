import {
  ChangeDetectionStrategy,
  Component,
  computed,
  HostListener,
  inject,
  OnInit,
  signal
} from "@angular/core";
import { NgTemplateOutlet } from "@angular/common";
import type { ApexOptions } from "ng-apexcharts";
import { forkJoin } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import {
  toDataScope,
  type AnalyticsData,
  type AnalyticsFilters,
  type ComparisonResult,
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
const NOT_AVAILABLE = "Not available";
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

function isoDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** First day of last month through today, so "this month vs last month" has both months. */
function initialFilters(today = new Date()): AnalyticsFilters {
  return {
    startDate: isoDay(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
    endDate: isoDay(today),
    state: "",
    city: "",
    siteId: ""
  };
}

/** Sites that match the chosen state and city ("" matches every value). */
function sitesIn(sites: readonly Site[], state: string, city = ""): readonly Site[] {
  return sites.filter((site) => (state === "" || site.state === state) && (city === "" || site.city === city));
}

function unique(values: readonly string[]): readonly string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}

@Component({
  selector: "app-analytics",
  standalone: true,
  imports: [ApexViewComponent, NgTemplateOutlet],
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
  readonly locationA = signal("");
  readonly locationB = signal("");
  readonly storeA = signal("");
  readonly storeB = signal("");
  readonly comparisonResult = signal<ComparisonResult | null>(null);
  readonly comparisonBusy = signal(false);
  readonly comparisonError = signal("");
  readonly expanded = signal<Readonly<Record<RankKey, boolean>>>({ energy: false, utilization: false, filters: false });
  readonly popupOpen = signal(false);

  /** Options only list values that exist in the user's sites and the parent choice. */
  readonly states = computed(() => unique(this.sites().map((site) => site.state)));
  readonly cities = computed(() =>
    unique(sitesIn(this.sites(), this.filters().state).map((site) => site.city))
  );
  /** Cities for the comparison's Location A and B. */
  readonly locations = computed(() => unique(this.sites().map((site) => site.city)));
  readonly storesA = computed(() => sitesIn(this.sites(), "", this.locationA()));
  readonly storesB = computed(() => sitesIn(this.sites(), "", this.locationB()));
  readonly canCompare = computed(() => this.storeA() !== "" && this.storeB() !== "");
  readonly stores = computed(() => sitesIn(this.sites(), this.filters().state, this.filters().city));
  readonly dateError = computed(() => {
    const { startDate, endDate } = this.filters();
    if (startDate === "" || endDate === "") return "Choose a start date and an end date.";
    return startDate > endDate ? "End date must be on or after the start date." : "";
  });
  readonly empty = computed(() => (this.data()?.totals.consumptionKwh ?? 0) === 0);

  readonly kpis = computed(() => {
    const totals = this.data()?.totals;
    if (totals === undefined) {
      return [];
    }
    const show = (value: number | null, format: (value: number) => string) =>
      value === null ? NOT_AVAILABLE : format(value);
    return [
      { label: "Total Consumption", value: `${totals.consumptionKwh.toFixed(2)} kWh`, tone: "lilac" },
      { label: "Energy Saved", value: show(totals.energySavedKwh, (v) => `${v.toFixed(2)} kWh`), tone: "cream" },
      { label: "Money Saved", value: show(totals.moneySavedInr, (v) => `₹ ${v.toFixed(2)}`), tone: "blue" },
      { label: "CO2 Mitigated", value: show(totals.co2KgMitigated, (v) => `${v.toFixed(2)} Kg CO₂e`), tone: "green" }
    ];
  });

  readonly savedTotal = computed(() => {
    const saved = this.data()?.energySaved;
    if (saved === undefined || saved === null) {
      return "";
    }
    return this.savedUnit() === "inr"
      ? `₹ ${saved.inrTotal.toLocaleString("en-IN")}`
      : `${saved.kwhTotal.toLocaleString("en-IN")} kWh`;
  });

  readonly monthlyOptions = computed<ApexOptions>(() => {
    const data = this.data();
    return columnOptions(data?.months ?? [], data?.monthly.values ?? [], CHART_COLORS.orange, 190, "kWh");
  });
  readonly todayOptions = computed<ApexOptions>(() => {
    const today = this.data()?.today;
    return twoLineOptions(today?.hours ?? [], today?.today ?? [], today?.yesterday ?? []);
  });
  readonly savedOptions = computed<ApexOptions>(() => {
    const data = this.data();
    const values = this.savedUnit() === "inr" ? data?.energySaved?.inr : data?.energySaved?.kwh;
    return columnOptions(data?.months ?? [], values ?? [], CHART_COLORS.teal, 200);
  });
  readonly co2Options = computed<ApexOptions>(() => {
    const data = this.data();
    return columnOptions(data?.months ?? [], data?.co2?.values ?? [], CHART_COLORS.blue, 200);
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
    const series = this.data()?.roomVsOutside?.[this.roomPeriod()];
    return comboOptions(series?.labels ?? [], series?.kwh ?? [], series?.temperature ?? []);
  });
  readonly weatherOptions = computed<ApexOptions>(() => {
    const series = this.data()?.kwhWeather?.[this.weatherPeriod()];
    return comboOptions(series?.labels ?? [], series?.kwh ?? [], series?.temperature ?? []);
  });
  readonly comparisonOptions = computed<ApexOptions>(() => {
    const result = this.comparisonResult();
    return groupedOptions(
      result?.labels ?? [],
      result?.store1 ?? [],
      result?.store2 ?? [],
      360,
      [result?.storeA.name ?? "Store 1", result?.storeB.name ?? "Store 2"]
    );
  });
  readonly breakdownOptions = computed<ApexOptions>(() => {
    const rows = this.data()?.siteBreakdown ?? [];
    return columnOptions(rows.map((row) => row.name), rows.map((row) => row.value), CHART_COLORS.orange, 260);
  });

  ngOnInit(): void {
    this.load();
  }

  setFilter(field: keyof AnalyticsFilters, value: string): void {
    this.filters.update((current) => {
      const next = { ...current, [field]: value };
      // A parent change drops child choices that no longer belong to it.
      const sites = this.sites();
      const cityValid = next.city === "" || sitesIn(sites, next.state, next.city).length > 0;
      const city = cityValid ? next.city : "";
      const siteValid = next.siteId === "" || sitesIn(sites, next.state, city).some((site) => site.id === next.siteId);
      return { ...next, city, siteId: siteValid ? next.siteId : "" };
    });
  }

  submit(): void {
    if (this.dateError() !== "") return;
    this.load();
  }

  retry(): void {
    this.load();
  }

  setCompare(field: "locationA" | "locationB" | "storeA" | "storeB", value: string): void {
    this[field].set(value);
    // Changing a location drops a store that is no longer in it.
    if (field === "locationA" && !this.storesA().some((site) => site.id === this.storeA())) this.storeA.set("");
    if (field === "locationB" && !this.storesB().some((site) => site.id === this.storeB())) this.storeB.set("");
  }

  setComparisonPeriod(period: TrendPeriod): void {
    this.comparisonPeriod.set(period);
    if (this.canCompare()) this.compare();
  }

  compare(): void {
    const claims = this.claims();
    if (claims === null || !this.canCompare()) return;
    this.comparisonBusy.set(true);
    this.comparisonError.set("");
    this.dataPort.getComparison(toDataScope(claims), this.storeA(), this.storeB(), this.comparisonPeriod()).subscribe({
      next: (result) => {
        this.comparisonResult.set(result);
        this.comparisonBusy.set(false);
      },
      error: (error: unknown) => {
        this.comparisonResult.set(null);
        this.comparisonError.set(error instanceof Error ? error.message : "The comparison could not be loaded.");
        this.comparisonBusy.set(false);
      }
    });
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

  formatOptional(value: number | null): string {
    return value === null ? "—" : String(value);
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
