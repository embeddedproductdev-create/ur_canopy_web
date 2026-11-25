import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  AbstractControl,
  ValidationErrors,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators
} from "@angular/forms";
import { ConfirmDialogComponent } from "../../shared/dialog/confirm-dialog.component";
import { MapEmbedComponent } from "../../shared/map/map-embed.component";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { AC_TYPES, toDataScope, type AcUnit, type AcUnitInput, type Site } from "../../core/models";
import { relativeTimeLabel } from "../../core/relative-time";

const WRITER_ROLES: readonly string[] = ["platform_admin", "company_admin"];

/** The hazard range only makes sense when the minimum is below the maximum. */
function hazardOrder(group: AbstractControl): ValidationErrors | null {
  const min = String(group.get("hazardMinTemp")?.value ?? "");
  const max = String(group.get("hazardMaxTemp")?.value ?? "");
  return min !== "" && max !== "" && Number(min) >= Number(max) ? { hazardOrder: true } : null;
}

/** Temperatures offered for the hazard limits. */
const HAZARD_TEMPERATURES = Array.from({ length: 17 }, (_, index) => 16 + index);

interface AcRow {
  readonly unit: AcUnit;
  readonly power: string;
  readonly temperatures: string;
  readonly seen: string;
}

function powerLabel(unit: AcUnit): string {
  const power = unit.state?.power ?? null;
  if (power === null) return "—";
  return unit.state?.mode ? `${power} · ${unit.state.mode}` : power;
}

function temperatureLabel(unit: AcUnit): string {
  const set = unit.state?.setTemperature ?? null;
  const room = unit.state?.roomTemperature ?? null;
  const parts = [
    ...(set === null ? [] : [`${set} °C set`]),
    ...(room === null ? [] : [`${room} °C room`])
  ];
  return parts.length === 0 ? "—" : parts.join(" · ");
}

/** Settings > AC list: every AC unit with its latest state, and the admin form that registers them. */
@Component({
  selector: "app-ac-list",
  standalone: true,
  imports: [ReactiveFormsModule, MapEmbedComponent, ConfirmDialogComponent],
  templateUrl: "./ac-list.component.html",
  styleUrl: "./ac-list.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AcListComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  readonly acTypes = AC_TYPES;
  readonly hazardTemperatures = HAZARD_TEMPERATURES;
  readonly units = signal<readonly AcUnit[]>([]);
  readonly sites = signal<readonly Site[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal("");
  readonly formVisible = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly saving = signal(false);
  readonly formError = signal("");
  readonly message = signal<{ readonly kind: "success" | "error"; readonly text: string } | null>(null);
  readonly confirmingId = signal<string | null>(null);
  /** The address the form's map preview is showing. */
  readonly previewQuery = signal("");
  private readonly keptCoordinates = signal<{ lat: number | null; lng: number | null }>({ lat: null, lng: null });

  readonly canChange = computed(() => WRITER_ROLES.includes(this.auth.claims()?.role ?? ""));
  readonly rows = computed<readonly AcRow[]>(() => {
    const now = Date.now();
    return this.units().map((unit) => ({
      unit,
      power: powerLabel(unit),
      temperatures: temperatureLabel(unit),
      seen: relativeTimeLabel(unit.lastSeenAt, now) ?? "No packets yet"
    }));
  });
  readonly summary = computed(() => {
    const units = this.units();
    return `${units.length} unit${units.length === 1 ? "" : "s"} · ${units.filter((unit) => unit.online).length} online`;
  });
  readonly confirmingName = computed(
    () => this.units().find((unit) => unit.id === this.confirmingId())?.name ?? ""
  );

  readonly form = new FormGroup(
    {
      name: new FormControl("", { nonNullable: true, validators: [Validators.required, Validators.maxLength(60)] }),
      siteId: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
      gatewaySerial: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
      nodeSerial: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
      slaveAddress: new FormControl<number | null>(1, {
        validators: [Validators.required, Validators.min(1), Validators.max(247)]
      }),
      locationLabel: new FormControl("", { nonNullable: true, validators: [Validators.required, Validators.maxLength(120)] }),
      make: new FormControl("", { nonNullable: true, validators: [Validators.maxLength(60)] }),
      acType: new FormControl("", { nonNullable: true }),
      tonnage: new FormControl<number | null>(null, { validators: [Validators.min(0.1), Validators.max(100)] }),
      deviceType: new FormControl("", { nonNullable: true, validators: [Validators.maxLength(60)] }),
      hazardMinTemp: new FormControl("", { nonNullable: true }),
      hazardMaxTemp: new FormControl("", { nonNullable: true }),
      tempLock: new FormControl(false, { nonNullable: true }),
      filterCleaningDate: new FormControl("", { nonNullable: true })
    },
    { validators: [hazardOrder] }
  );

  ngOnInit(): void {
    const claims = this.auth.claims();
    if (claims === null) {
      this.loadError.set("Sign in again to view AC units.");
      this.loading.set(false);
      return;
    }
    this.dataPort
      .getSites(toDataScope(claims))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (sites) => this.sites.set(sites) });
    this.load();
  }

  retry(): void {
    this.load();
  }

  openAdd(): void {
    this.editingId.set(null);
    this.formError.set("");
    this.setLocked(false);
    this.form.reset({
      name: "",
      siteId: this.sites()[0]?.id ?? "",
      gatewaySerial: "",
      nodeSerial: "",
      slaveAddress: 1,
      locationLabel: "",
      make: "",
      acType: "",
      tonnage: null,
      deviceType: "",
      hazardMinTemp: "",
      hazardMaxTemp: "",
      tempLock: false,
      filterCleaningDate: ""
    });
    this.previewQuery.set("");
    this.keptCoordinates.set({ lat: null, lng: null });
    this.formVisible.set(true);
  }

  openEdit(unit: AcUnit): void {
    this.editingId.set(unit.id);
    this.formError.set("");
    this.form.reset({
      name: unit.name,
      siteId: unit.siteId,
      gatewaySerial: unit.gatewaySerial,
      nodeSerial: unit.nodeSerial,
      slaveAddress: unit.slaveAddress,
      locationLabel: unit.location.label,
      make: unit.details?.make ?? "",
      acType: unit.details?.type ?? "",
      tonnage: unit.details?.tonnage ?? null,
      deviceType: unit.details?.deviceType ?? "",
      hazardMinTemp: unit.details?.hazardMinTemp === null || unit.details?.hazardMinTemp === undefined ? "" : String(unit.details.hazardMinTemp),
      hazardMaxTemp: unit.details?.hazardMaxTemp === null || unit.details?.hazardMaxTemp === undefined ? "" : String(unit.details.hazardMaxTemp),
      tempLock: unit.details?.tempLock ?? false,
      filterCleaningDate: unit.details?.filterCleaningDate ?? ""
    });
    this.previewQuery.set(unit.location.label);
    this.keptCoordinates.set({ lat: unit.location.lat, lng: unit.location.lng });
    // The device identity is what its packets are matched on; it cannot be edited.
    this.setLocked(true);
    this.formVisible.set(true);
  }

  showOnMap(): void {
    this.previewQuery.set(this.form.controls.locationLabel.value.trim());
  }

  closeForm(): void {
    if (!this.saving()) this.formVisible.set(false);
  }

  submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.formError.set(
        this.form.hasError("hazardOrder") ? "Hazard minimum must be below the maximum." : "Check the highlighted fields."
      );
      return;
    }
    const claims = this.auth.claims();
    if (claims === null) {
      this.formError.set("Sign in again before saving.");
      return;
    }
    const value = this.form.getRawValue();
    const input: AcUnitInput = {
      name: value.name.trim(),
      siteId: value.siteId,
      gatewaySerial: value.gatewaySerial.trim(),
      nodeSerial: value.nodeSerial.trim(),
      slaveAddress: value.slaveAddress ?? 1,
      location: { label: value.locationLabel.trim(), ...this.keptCoordinates() },
      details: {
        make: value.make.trim() === "" ? null : value.make.trim(),
        type: AC_TYPES.find((type) => type === value.acType) ?? null,
        tonnage: value.tonnage,
        deviceType: value.deviceType.trim() === "" ? null : value.deviceType.trim(),
        hazardMinTemp: value.hazardMinTemp === "" ? null : Number(value.hazardMinTemp),
        hazardMaxTemp: value.hazardMaxTemp === "" ? null : Number(value.hazardMaxTemp),
        tempLock: value.tempLock,
        filterCleaningDate: value.filterCleaningDate === "" ? null : value.filterCleaningDate
      }
    };
    const editing = this.editingId();
    this.saving.set(true);
    this.formError.set("");
    this.dataPort
      .saveAcUnit(toDataScope(claims), input, editing ?? undefined)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.formVisible.set(false);
          this.message.set({ kind: "success", text: `${input.name} ${editing === null ? "registered" : "updated"}.` });
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.formError.set(error instanceof Error ? error.message : "The AC unit could not be saved.");
        }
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

  private setLocked(locked: boolean): void {
    for (const name of ["siteId", "gatewaySerial", "nodeSerial", "slaveAddress"] as const) {
      const control = this.form.controls[name];
      if (locked) control.disable({ emitEvent: false });
      else control.enable({ emitEvent: false });
    }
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
