import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from "@angular/core";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type DashboardOverview } from "../../core/models";
import { relativeTimeLabel } from "../../core/relative-time";

/** Meters report every minute; ten silent minutes means the data on screen is not live. */
const STALE_AFTER_MS = 10 * 60_000;

interface StatTile {
  readonly label: string;
  readonly value: string;
  readonly icon: string;
  readonly tone: string;
  readonly marker?: string;
  /** A short line under the value, for example "3 on · 4 online". */
  readonly detail?: string;
}

const CHIP_TONES = ["blue", "lilac", "cream", "green"] as const;

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

@Component({
  selector: "app-dashboard",
  standalone: true,
  templateUrl: "./dashboard.component.html",
  styleUrl: "./dashboard.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;
  readonly overview = signal<DashboardOverview | null>(null);
  readonly search = signal("");
  readonly loading = signal(true);
  readonly error = signal("");

  readonly tiles = computed<readonly StatTile[]>(() => {
    const data = this.overview();
    if (data === null) {
      return [];
    }
    return [
      { label: "Sites", value: twoDigits(data.sites), icon: "fa-building", tone: "green" },
      {
        label: "AC's",
        value: twoDigits(data.acs.total),
        icon: "fa-snowflake",
        tone: "lilac",
        detail: `${data.acs.on} on · ${data.acs.online} online`
      },
      { label: "Severe", value: twoDigits(data.severe), icon: "fa-server", tone: "pink", marker: "fa-triangle-exclamation" },
      { label: "Moderate", value: twoDigits(data.moderate), icon: "fa-user-gear", tone: "cream", marker: "fa-circle-exclamation" },
      { label: "Low", value: twoDigits(data.low), icon: "fa-arrow-down", tone: "blue", marker: "fa-circle-info" }
    ];
  });

  /** Tells the user why the screen looks empty or offline; blank while packets are arriving. */
  readonly staleNote = computed(() => {
    const data = this.overview();
    if (data === null) return "";
    const advice = "Start the simulator or check that a gateway is publishing.";
    if (data.lastSeenAt === null) return `No packets have been received yet. ${advice}`;
    const age = Date.now() - Date.parse(data.lastSeenAt);
    if (!(age > STALE_AFTER_MS)) return "";
    return `No live data: the newest packet arrived ${relativeTimeLabel(data.lastSeenAt, Date.now())}. ${advice}`;
  });

  readonly locations = computed(() => {
    const term = this.search().trim().toLocaleLowerCase();
    return (this.overview()?.locations ?? [])
      .filter(
        (location) =>
          term.length === 0 ||
          [location.name, location.city, location.state].some((value) =>
            value.toLocaleLowerCase().includes(term)
          )
      )
      .map((location, index) => ({
        ...location,
        seen: ((ago) => (ago === null ? "No packets yet" : `Last packet ${ago}`))(
          relativeTimeLabel(location.lastSeenAt, Date.now())
        ),
        acsLabel:
          location.acs.total === 0 ? "No AC units" : `${location.acs.online}/${location.acs.total} AC online`,
        place: [location.city, location.state].filter((part) => part.length > 0).join(", "),
        kwh: location.todayKwh.toLocaleString("en-IN", { maximumFractionDigits: 2 }),
        alertsLabel: `${location.openAlerts} open alert${location.openAlerts === 1 ? "" : "s"}`,
        tone: CHIP_TONES[index % CHIP_TONES.length]
      }));
  });

  ngOnInit(): void {
    this.load();
  }

  updateSearch(value: string): void {
    this.search.set(value);
  }

  retry(): void {
    this.load();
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
    this.dataPort.getDashboardOverview(toDataScope(claims)).subscribe({
      next: (overview) => {
        this.overview.set(overview);
        this.loading.set(false);
      },
      error: () => {
        this.error.set("Dashboard data could not be loaded. Try again.");
        this.overview.set(null);
        this.loading.set(false);
      }
    });
  }
}
