import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { RouterLink } from "@angular/router";
import { ConfirmDialogComponent } from "../../shared/dialog/confirm-dialog.component";
import { SettingsTabsComponent } from "../../shared/components/settings-tabs.component";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type AcDetails, type AcUnit } from "../../core/models";
import { APP_SETTINGS } from "../../core/app-settings";

const WRITER_ROLES: readonly string[] = ["platform_admin", "company_admin"];

/** Days over which a filter is expected to be cleaned (the design shows "100/365"); confirm with Q-AC-8. */
/** Days between filter cleanings (alerts.filterCleaningIntervalDays in config/app-settings.json). */
export const FILTER_CYCLE_DAYS = APP_SETTINGS.alerts.filterCleaningIntervalDays;
const DAY_MS = 86_400_000;

interface AcRow {
  readonly unit: AcUnit;
  /** "01", "02", ... */
  readonly index: string;
  /** Set temperature, for example "23°". */
  readonly set: string;
}

const dash = "—";

const NO_DETAILS: AcDetails = {
  make: null,
  type: null,
  tonnage: null,
  deviceType: null,
  hazardMinTemp: null,
  hazardMaxTemp: null,
  tempLock: false,
  filterCleaningDate: null
};

function setLabel(unit: AcUnit): string {
  const set = unit.state?.setTemperature ?? null;
  return set === null ? dash : `${set}°`;
}

/** Days since the filter was last cleaned, from the recorded date; null when none was recorded. */
function filterDays(date: string | null | undefined, now: number): number | null {
  if (!date) return null;
  const cleaned = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(cleaned) ? null : Math.max(0, Math.floor((now - cleaned) / DAY_MS));
}

/** Settings: the list of air conditioners with the selected one's details (the design). Adding and changing a unit is the Add New Ac Unit page (ac-form). */
@Component({
  selector: "app-ac-list",
  standalone: true,
  imports: [RouterLink, ConfirmDialogComponent, SettingsTabsComponent],
  templateUrl: "./ac-list.component.html",
  styleUrl: "./ac-list.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AcListComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  readonly units = signal<readonly AcUnit[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal("");
  readonly message = signal<{ readonly kind: "success" | "error"; readonly text: string } | null>(null);
  readonly confirmingId = signal<string | null>(null);

  readonly canChange = computed(() => WRITER_ROLES.includes(this.auth.claims()?.role ?? ""));
  readonly filterCycleDays = FILTER_CYCLE_DAYS;
  /** Site name chosen in the location filter; empty shows every AC. */
  readonly locationFilter = signal("");
  readonly selectedId = signal<string | null>(null);
  /** Row whose actions menu is open. */
  readonly menuOpenId = signal<string | null>(null);
  readonly confirmingFilterReset = signal(false);
  readonly locationOptions = computed(() => [...new Set(this.units().map((unit) => unit.siteName))].sort((a, b) => a.localeCompare(b)));
  readonly rows = computed<readonly AcRow[]>(() => {
    const filter = this.locationFilter();
    return this.units()
      .filter((unit) => filter === "" || unit.siteName === filter)
      .map((unit, index) => ({ unit, index: String(index + 1).padStart(2, "0"), set: setLabel(unit) }));
  });
  /** The AC whose details are shown: the chosen one, else the first in the list. */
  readonly selected = computed<AcUnit | null>(() => {
    const rows = this.rows();
    return (rows.find((row) => row.unit.id === this.selectedId()) ?? rows[0])?.unit ?? null;
  });
  readonly detail = computed(() => {
    const unit = this.selected();
    if (unit === null) return null;
    const days = filterDays(unit.details?.filterCleaningDate, Date.now());
    const make = unit.details?.make ?? "";
    const type = unit.details?.type ?? "";
    return {
      unit,
      device: `${unit.nodeSerial} · ${unit.slaveAddress}`,
      model: [make, type].filter((part) => part !== "").join(" ") || dash,
      hazardMax: unit.details?.hazardMaxTemp ?? null,
      hazardMin: unit.details?.hazardMinTemp ?? null,
      filter: `${days === null ? dash : days}/${FILTER_CYCLE_DAYS}`
    };
  });
  readonly confirmingName = computed(
    () => this.units().find((unit) => unit.id === this.confirmingId())?.name ?? ""
  );

  ngOnInit(): void {
    const claims = this.auth.claims();
    if (claims === null) {
      this.loadError.set("Sign in again to view AC units.");
      this.loading.set(false);
      return;
    }
    this.load();
  }

  retry(): void {
    this.load();
  }

  select(unit: AcUnit): void {
    this.selectedId.set(unit.id);
    this.menuOpenId.set(null);
  }

  chooseLocation(site: string): void {
    this.locationFilter.set(site);
    this.menuOpenId.set(null);
  }

  toggleMenu(unit: AcUnit): void {
    this.menuOpenId.update((open) => (open === unit.id ? null : unit.id));
  }

  removeFromMenu(unit: AcUnit): void {
    this.menuOpenId.set(null);
    this.requestRemove(unit);
  }

  requestFilterReset(): void {
    this.message.set(null);
    this.confirmingFilterReset.set(true);
  }

  cancelFilterReset(): void {
    this.confirmingFilterReset.set(false);
  }

  /** The filter was cleaned today: records the date and keeps every other detail. */
  confirmFilterReset(): void {
    const unit = this.selected();
    const claims = this.auth.claims();
    this.confirmingFilterReset.set(false);
    if (unit === null || claims === null) return;
    const details = { ...(unit.details ?? NO_DETAILS), filterCleaningDate: new Date().toISOString().slice(0, 10) };
    this.dataPort
      .saveAcUnit(
        toDataScope(claims),
        {
          name: unit.name,
          siteId: unit.siteId,
          gatewaySerial: unit.gatewaySerial,
          nodeSerial: unit.nodeSerial,
          slaveAddress: unit.slaveAddress,
          location: unit.location,
          details
        },
        unit.id
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.message.set({ kind: "success", text: `${unit.name}: filter cleaning recorded for today.` });
          this.load();
        },
        error: (error: unknown) =>
          this.message.set({ kind: "error", text: error instanceof Error ? error.message : "The filter date could not be saved." })
      });
  }

  requestRemove(unit: AcUnit): void {
    this.message.set(null);
    this.confirmingId.set(unit.id);
  }

  cancelRemove(): void {
    this.confirmingId.set(null);
  }

  confirmRemove(): void {
    const id = this.confirmingId();
    const claims = this.auth.claims();
    const unit = this.units().find((candidate) => candidate.id === id);
    if (id === null || claims === null || unit === undefined) return;
    this.dataPort
      .removeAcUnit(toDataScope(claims), id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.confirmingId.set(null);
          this.message.set({ kind: "success", text: `${unit.name} removed.` });
          this.load();
        },
        error: (error: unknown) => {
          this.confirmingId.set(null);
          this.message.set({
            kind: "error",
            text: error instanceof Error ? error.message : "The AC unit could not be removed."
          });
        }
      });
  }

  private load(): void {
    const claims = this.auth.claims();
    if (claims === null) return;
    this.dataPort
      .getAcUnits(toDataScope(claims))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (units) => {
          this.units.set(units);
          this.loadError.set("");
          this.loading.set(false);
        },
        error: () => {
          this.loadError.set("AC units could not be loaded. Try again.");
          this.loading.set(false);
        }
      });
  }
}
