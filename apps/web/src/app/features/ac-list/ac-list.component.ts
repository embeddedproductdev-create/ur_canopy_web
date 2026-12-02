import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, OnInit, signal, untracked } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { RouterLink } from "@angular/router";
import { ConfirmDialogComponent } from "../../shared/dialog/confirm-dialog.component";
import { ModalComponent } from "../../shared/dialog/modal.component";
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from "@angular/forms";
import { SettingsTabsComponent } from "../../shared/components/settings-tabs.component";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type AcUnit, type FilterCleaning, type FilterCleaningSchedule } from "../../core/models";
import { APP_SETTINGS } from "../../core/app-settings";

const WRITER_ROLES: readonly string[] = ["platform_admin", "company_admin"];

/** Days between filter cleanings when an AC has no interval of its own (filterCleaning.defaultIntervalDays in config/app-settings.json). */
export const FILTER_CYCLE_DAYS = APP_SETTINGS.filterCleaning.defaultIntervalDays;
const DAY_MS = 86_400_000;

interface AcRow {
  readonly unit: AcUnit;
  /** "01", "02", ... */
  readonly index: string;
  /** Set temperature, for example "23°". */
  readonly set: string;
}

const dash = "—";

function setLabel(unit: AcUnit): string {
  const set = unit.state?.setTemperature ?? null;
  return set === null ? dash : `${set}°`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 2026-12-01 -> "1 Dec 2026". */
export function dayText(day: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return `${date} ${MONTHS[month - 1]} ${year}`;
}

/** The status line under the filter counter (client answer C1). */
export function cleaningStatusText(schedule: FilterCleaningSchedule | undefined): string {
  if (schedule === undefined || schedule.status === null || schedule.nextDue === null) return "No cleaning recorded";
  const due = dayText(schedule.nextDue);
  switch (schedule.status) {
    case "completed":
      return `Completed · next due ${due}`;
    case "upcoming":
      return `Upcoming · due ${due}`;
    case "due_today":
      return "Due today";
    case "delayed":
      return `Delayed · ${schedule.daysLate} days late`;
    case "missed":
      return `Missed · ${schedule.daysLate} days late`;
  }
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
  imports: [RouterLink, ConfirmDialogComponent, ModalComponent, ReactiveFormsModule, SettingsTabsComponent],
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
      device: `${unit.nodeSerial ?? unit.gatewaySerial} · ${unit.slaveAddress}`,
      model: [make, type].filter((part) => part !== "").join(" ") || dash,
      hazardMax: unit.details?.hazardMaxTemp ?? null,
      hazardMin: unit.details?.hazardMinTemp ?? null,
      filter: `${days === null ? dash : days}/${unit.filterCleaning?.intervalDays ?? FILTER_CYCLE_DAYS}`,
      cleaning: cleaningStatusText(unit.filterCleaning)
    };
  });
  readonly confirmingName = computed(
    () => this.units().find((unit) => unit.id === this.confirmingId())?.name ?? ""
  );

  constructor() {
    // The cleaning history follows the AC whose details are shown (and reloads after a cleaning is recorded).
    effect(() => {
      const unit = this.selected();
      untracked(() => this.loadCleanings(unit));
    });
  }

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

  /** The form that records a filter cleaning: date (today), technician and remarks. */
  readonly cleaningForm = new FormGroup({
    cleanedOn: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
    technician: new FormControl("", { nonNullable: true, validators: [Validators.required, Validators.maxLength(60)] }),
    remarks: new FormControl("", { nonNullable: true, validators: [Validators.maxLength(300)] })
  });
  readonly recording = signal(false);
  readonly recordingBusy = signal(false);
  readonly recordError = signal("");
  readonly cleanings = signal<readonly FilterCleaning[]>([]);
  readonly today = () => new Date().toISOString().slice(0, 10);
  readonly dayLabel = dayText;

  openRecordCleaning(): void {
    this.message.set(null);
    this.recordError.set("");
    this.cleaningForm.reset({ cleanedOn: this.today(), technician: "", remarks: "" });
    this.recording.set(true);
  }

  closeRecordCleaning(): void {
    this.recording.set(false);
  }

  /** Records the cleaning for the chosen AC, then reloads the list so the counter and status move. */
  saveCleaning(): void {
    const unit = this.selected();
    const claims = this.auth.claims();
    if (this.cleaningForm.invalid) {
      this.cleaningForm.markAllAsTouched();
      return;
    }
    if (unit === null || claims === null) return;
    const value = this.cleaningForm.getRawValue();
    this.recordingBusy.set(true);
    this.recordError.set("");
    this.dataPort
      .recordFilterCleaning(toDataScope(claims), unit.id, { cleanedOn: value.cleanedOn, technician: value.technician.trim(), remarks: value.remarks.trim() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.recordingBusy.set(false);
          this.recording.set(false);
          this.message.set({ kind: "success", text: `${unit.name}: filter cleaning recorded for ${dayText(value.cleanedOn)}.` });
          this.load();
        },
        error: (error: unknown) => {
          this.recordingBusy.set(false);
          this.recordError.set(error instanceof Error ? error.message : "The filter cleaning could not be saved.");
        }
      });
  }

  /** Loads the cleaning history of the AC whose details are shown. */
  private loadCleanings(unit: AcUnit | null): void {
    const claims = this.auth.claims();
    if (unit === null || claims === null) {
      this.cleanings.set([]);
      return;
    }
    this.dataPort
      .getFilterCleanings(toDataScope(claims), unit.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (rows) => this.cleanings.set(rows), error: () => this.cleanings.set([]) });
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
