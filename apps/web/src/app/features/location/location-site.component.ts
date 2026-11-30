import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { forkJoin } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type AcUnit, type Site, type SiteEnergy } from "../../core/models";
import { SevenSegmentComponent } from "../../shared/components/seven-segment.component";
import { BackNavigationService } from "../../shared/layout/back-navigation.service";
import { PageDetailService } from "../../shared/layout/page-detail.service";
import { APP_SETTINGS } from "../../core/app-settings";

const DASH = "—";
const OUT_OF_SCOPE = "Not in the agreed scope";
const WRITER_ROLES: readonly string[] = ["platform_admin", "company_admin"];

interface AcCard {
  readonly id: string;
  readonly name: string;
  /** Off or not reporting: the grey "Ready" card. */
  readonly ready: boolean;
  readonly modeClass: string;
  readonly modeIcon: string | null;
  readonly modeLetter: string | null;
  readonly set: string;
  readonly room: string;
  readonly fan: string | null;
  /** Values the view filters match on. */
  readonly mode: string;
  readonly power: "ON" | "OFF";
  readonly type: string;
}

type FilterName = "temperature" | "fan" | "mode" | "power" | "type";
const NO_FILTERS: Readonly<Record<FilterName, string>> = { temperature: "", fan: "", mode: "", power: "", type: "" };
/** The site page refreshes the AC state this often. */
export const REFRESH_MS = APP_SETTINGS.ui.locationRefreshSec * 1000;

const MODE_ICONS: Readonly<Record<string, string>> = {
  cool: "fa-snowflake",
  dry: "fa-droplet",
  fan: "fa-fan",
  hot: "fa-sun"
};

const number = (value: number | null | undefined): string => (value === null || value === undefined ? DASH : String(Number(value.toFixed(1))));

function average(values: readonly number[]): string {
  return values.length === 0 ? DASH : number(values.reduce((sum, value) => sum + value, 0) / values.length);
}

/** Location > one site (the Figma Location screen): AC counts, energy, quick links and a read-only card per AC. */
@Component({
  selector: "app-location-site",
  standalone: true,
  imports: [RouterLink, SevenSegmentComponent],
  templateUrl: "./location-site.component.html",
  styleUrl: "./location-site.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LocationSiteComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly pageDetail = inject(PageDetailService);
  private readonly backNavigation = inject(BackNavigationService);

  readonly siteId = this.route.snapshot.paramMap.get("siteId") ?? "";
  readonly backLink = ["/location"];
  readonly outOfScope = OUT_OF_SCOPE;
  readonly site = signal<Site | null>(null);
  private readonly units = signal<readonly AcUnit[]>([]);
  readonly energy = signal<SiteEnergy | null>(null);
  readonly openAlerts = signal(0);
  readonly loading = signal(true);
  readonly error = signal("");
  readonly canOpenSettings = computed(() => WRITER_ROLES.includes(this.claims()?.role ?? ""));

  private readonly running = computed(() => this.units().filter((unit) => unit.online && unit.state?.power?.toUpperCase() === "ON"));
  readonly counts = computed(() => {
    const total = this.units().length;
    const on = this.running().length;
    const pad = (value: number) => String(value).padStart(2, "0");
    return { on: pad(on), off: pad(total - on), total: pad(total) };
  });
  readonly avgRoom = computed(() => average(this.running().flatMap((unit) => (unit.state?.roomTemperature === null || unit.state?.roomTemperature === undefined ? [] : [unit.state.roomTemperature]))));
  readonly avgSet = computed(() => average(this.running().flatMap((unit) => (unit.state?.setTemperature === null || unit.state?.setTemperature === undefined ? [] : [unit.state.setTemperature]))));
  readonly alertBadge = computed(() => String(this.openAlerts()).padStart(2, "0"));
  readonly totals = computed(() => {
    const totals = this.energy()?.totals;
    const text = (value: number | undefined) => (value === undefined ? DASH : value.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
    return { today: text(totals?.todayKwh), yesterday: text(totals?.yesterdayKwh), month: text(totals?.monthKwh) };
  });
  /** The five view filters above the cards (read-only: they only choose which cards are shown). */
  readonly filters = signal<Readonly<Record<FilterName, string>>>(NO_FILTERS);
  readonly filtersActive = computed(() => Object.values(this.filters()).some((value) => value !== ""));
  private readonly allCards = computed<readonly AcCard[]>(() =>
    this.units().map((unit) => {
      const state = unit.state;
      const ready = !(unit.online && state?.power?.toUpperCase() === "ON");
      const mode = (state?.mode ?? "").toLowerCase();
      return {
        id: unit.id,
        name: unit.name,
        ready,
        modeClass: ready ? "ac-ready" : `mode-${["cool", "dry", "fan", "auto", "hot"].includes(mode) ? mode : "other"}`,
        modeIcon: MODE_ICONS[mode] ?? null,
        modeLetter: mode === "auto" ? "A" : null,
        set: number(state?.setTemperature),
        room: number(state?.roomTemperature),
        fan: state?.fanSpeed ?? null,
        mode,
        power: ready ? "OFF" : "ON",
        type: unit.details?.type ?? ""
      };
    })
  );
  readonly cards = computed<readonly AcCard[]>(() => {
    const filters = this.filters();
    return this.allCards().filter(
      (card) =>
        (filters.temperature === "" || card.set === filters.temperature) &&
        (filters.fan === "" || card.fan === filters.fan) &&
        (filters.mode === "" || card.mode === filters.mode) &&
        (filters.power === "" || card.power === filters.power) &&
        (filters.type === "" || card.type === filters.type)
    );
  });
  /** What each dropdown offers: the values the site's ACs actually have. */
  readonly options = computed(() => {
    const distinct = (pick: (card: AcCard) => string | null) => [...new Set(this.allCards().map(pick).filter((value): value is string => value !== null && value !== "" && value !== DASH))];
    return {
      temperature: distinct((card) => card.set).sort((a, b) => Number(a) - Number(b)),
      fan: distinct((card) => card.fan).sort(),
      mode: distinct((card) => card.mode).sort(),
      power: ["ON", "OFF"],
      type: distinct((card) => card.type).sort()
    };
  });

  /** The back arrow: returns to the page the user came from, else to the fallback page. */
  goBack(event: Event): void {
    event.preventDefault();
    this.backNavigation.back(this.backLink);
  }

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.pageDetail.siteName.set(null));
    const timer = setInterval(() => this.load(true), REFRESH_MS);
    this.destroyRef.onDestroy(() => clearInterval(timer));
    this.load();
  }

  choose(name: FilterName, value: string): void {
    this.filters.update((current) => ({ ...current, [name]: value }));
  }

  /** "All ACs": clears every filter. */
  showAll(): void {
    this.filters.set(NO_FILTERS);
  }

  retry(): void {
    this.load();
  }

  private load(quiet = false): void {
    const claims = this.claims();
    if (claims === null) {
      this.error.set("Sign in again to view this site.");
      this.loading.set(false);
      return;
    }
    const scope = toDataScope(claims);
    if (!quiet) {
      this.loading.set(true);
      this.error.set("");
    }
    forkJoin({
      sites: this.dataPort.getSites(scope),
      units: this.dataPort.getAcUnits(scope),
      energy: this.dataPort.getSiteEnergy(scope, this.siteId, "1d"),
      alerts: this.dataPort.getAlerts(scope, { search: "", status: "open" })
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ sites, units, energy, alerts }) => {
          const site = sites.find((candidate) => candidate.id === this.siteId) ?? null;
          if (site === null) {
            if (!quiet) this.fail();
            return;
          }
          this.site.set(site);
          this.pageDetail.siteName.set(site.name);
          this.units.set(units.filter((unit) => unit.siteId === this.siteId));
          this.energy.set(energy);
          this.openAlerts.set(alerts.filter((alert) => alert.siteId === this.siteId && alert.status === "open").length);
          this.loading.set(false);
        },
        error: () => {
          if (!quiet) this.fail();
        }
      });
  }

  private fail(): void {
    this.error.set("The site could not be loaded. Try again.");
    this.site.set(null);
    this.loading.set(false);
  }
}
