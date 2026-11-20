import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from "@angular/core";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type DashboardOverview } from "../../core/models";

interface StatTile {
  readonly label: string;
  readonly value: string;
  readonly icon: string;
  readonly tone: string;
  readonly marker?: string;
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
      { label: "AC's", value: twoDigits(data.acs), icon: "fa-fan", tone: "lilac" },
      { label: "Severe", value: twoDigits(data.severe), icon: "fa-server", tone: "pink", marker: "fa-triangle-exclamation" },
      { label: "Moderate", value: twoDigits(data.moderate), icon: "fa-user-gear", tone: "cream", marker: "fa-circle-exclamation" },
      { label: "Low", value: twoDigits(data.low), icon: "fa-arrow-down", tone: "blue", marker: "fa-circle-info" }
    ];
  });

  readonly locations = computed(() => {
    const term = this.search().trim().toLocaleLowerCase();
    return (this.overview()?.locations ?? [])
      .filter((location) => term.length === 0 || location.name.toLocaleLowerCase().includes(term))
      .map((location, index) => ({
        ...location,
        acs: twoDigits(location.totalAcs),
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
