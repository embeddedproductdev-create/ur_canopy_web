import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Router, RouterLink } from "@angular/router";
import { forkJoin } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type Site } from "../../core/models";
import { relativeTimeLabel } from "../../core/relative-time";
import { SiteFormDialogComponent } from "./site-form-dialog.component";
import { ConfirmDialogComponent } from "../../shared/dialog/confirm-dialog.component";

interface LocationRow {
  readonly id: string;
  readonly name: string;
  readonly city: string;
  readonly state: string;
  readonly zone: string;
  readonly address: string;
  readonly meters: string;
  readonly hasOffline: boolean;
  readonly kwh: string;
  readonly seen: string;
}

interface LocationGroup {
  readonly state: string;
  readonly cities: readonly { readonly city: string; readonly rows: readonly LocationRow[] }[];
}

const WRITER_ROLES: readonly string[] = ["platform_admin", "company_admin"];

@Component({
  selector: "app-location",
  standalone: true,
  imports: [SiteFormDialogComponent, ConfirmDialogComponent, RouterLink],
  templateUrl: "./location.component.html",
  styleUrl: "./location.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LocationComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly destroyRef = inject(DestroyRef);
  private readonly claims = inject(AuthService).claims;
  private readonly router = inject(Router);
  readonly rows = signal<readonly LocationRow[]>([]);
  readonly search = signal("");
  /** The rows matching the search box (site, city, state or zone). */
  readonly visibleRows = computed(() => {
    const term = this.search().trim().toLocaleLowerCase();
    if (term.length === 0) return this.rows();
    return this.rows().filter((row) => [row.name, row.city, row.state, row.zone].some((value) => value.toLocaleLowerCase().includes(term)));
  });
  /** The visible sites grouped State > City (the proposal's hierarchy), both in alphabetical order. */
  readonly groups = computed<readonly LocationGroup[]>(() => {
    const byState = new Map<string, Map<string, LocationRow[]>>();
    for (const row of this.visibleRows()) {
      const cities = byState.get(row.state) ?? new Map<string, LocationRow[]>();
      cities.set(row.city, [...(cities.get(row.city) ?? []), row]);
      byState.set(row.state, cities);
    }
    const sorted = <T,>(items: Iterable<[string, T]>) => [...items].sort(([left], [right]) => left.localeCompare(right));
    return sorted(byState).map(([state, cities]) => ({
      state,
      cities: sorted(cities).map(([city, rows]) => ({ city, rows: [...rows].sort((left, right) => left.name.localeCompare(right.name)) }))
    }));
  });
  readonly sites = signal<readonly Site[]>([]);
  /** The site being edited; "new" while the Add site popup is open. */
  readonly formSite = signal<Site | "new" | null>(null);
  readonly confirmingId = signal<string | null>(null);
  readonly removing = signal(false);
  readonly message = signal<{ readonly kind: "success" | "error"; readonly text: string } | null>(null);
  readonly canChange = computed(() => WRITER_ROLES.includes(this.claims()?.role ?? ""));
  readonly confirmingName = computed(() => this.rows().find((row) => row.id === this.confirmingId())?.name ?? "this site");
  readonly loading = signal(true);
  readonly error = signal("");

  ngOnInit(): void {
    this.load();
  }

  /** A card click opens the site's Location page. */
  open(id: string): void {
    void this.router.navigate(["/location", id]);
  }

  openAdd(): void {
    this.message.set(null);
    this.formSite.set("new");
  }

  openEdit(id: string): void {
    const site = this.sites().find((candidate) => candidate.id === id);
    if (site === undefined) return;
    this.message.set(null);
    this.formSite.set(site);
  }

  closeForm(): void {
    this.formSite.set(null);
  }

  onSaved(site: Site, wasNew: boolean): void {
    this.message.set({ kind: "success", text: `${site.name} ${wasNew ? "added" : "updated"}.` });
    this.load(false);
  }

  requestRemove(id: string): void {
    this.message.set(null);
    this.confirmingId.set(id);
  }

  cancelRemove(): void {
    this.confirmingId.set(null);
  }

  confirmRemove(): void {
    const id = this.confirmingId();
    const claims = this.claims();
    const row = this.rows().find((candidate) => candidate.id === id);
    if (id === null || claims === null || row === undefined) return;
    this.removing.set(true);
    this.dataPort
      .removeSite(toDataScope(claims), id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.removing.set(false);
          this.confirmingId.set(null);
          this.message.set({ kind: "success", text: `${row.name} removed.` });
          this.load(false);
        },
        error: (error: unknown) => {
          this.removing.set(false);
          this.confirmingId.set(null);
          this.message.set({ kind: "error", text: error instanceof Error ? error.message : "The site could not be removed." });
        }
      });
  }

  retry(): void {
    this.load();
  }

  private load(showSpinner = true): void {
    const claims = this.claims();
    if (claims === null) {
      this.error.set("Sign in again to load your locations.");
      this.loading.set(false);
      return;
    }
    const scope = toDataScope(claims);
    if (showSpinner) this.loading.set(true);
    this.error.set("");
    forkJoin({
      overview: this.dataPort.getDashboardOverview(scope),
      sites: this.dataPort.getSites(scope)
    }).subscribe({
      next: ({ overview, sites }) => {
        const now = Date.now();
        this.sites.set(sites);
        this.rows.set(
          overview.locations.map((location) => ({
            id: location.id,
            name: location.name,
            city: location.city,
            state: location.state,
            zone: sites.find((site) => site.id === location.id)?.zone ?? "",
            address: (location.address ?? sites.find((site) => site.id === location.id)?.address ?? "").trim(),
            meters: `${location.meters.online}/${location.meters.total} online`,
            hasOffline: location.meters.offline > 0,
            kwh: `${location.todayKwh.toLocaleString("en-IN", { maximumFractionDigits: 2 })} kWh`,
            seen: relativeTimeLabel(location.lastSeenAt, now) ?? "No packets yet"
          }))
        );
        this.loading.set(false);
      },
      error: () => {
        this.error.set("Locations could not be loaded. Try again.");
        this.rows.set([]);
        this.loading.set(false);
      }
    });
  }
}
