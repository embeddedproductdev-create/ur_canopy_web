import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators
} from "@angular/forms";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type AcUnit, type AcUnitInput, type Site } from "../../core/models";
import { relativeTimeLabel } from "../../core/relative-time";

const WRITER_ROLES: readonly string[] = ["platform_admin", "company_admin"];

/** Latitude and longitude only make sense as a pair. */
function coordinatePair(group: AbstractControl): ValidationErrors | null {
  const lat = group.get("lat")?.value as number | null | undefined;
  const lng = group.get("lng")?.value as number | null | undefined;
  return (lat ?? null) === null !== ((lng ?? null) === null) ? { coordinatePair: true } : null;
}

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
  imports: [ReactiveFormsModule],
  templateUrl: "./ac-list.component.html",
  styleUrl: "./ac-list.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AcListComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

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
      lat: new FormControl<number | null>(null, { validators: [Validators.min(-90), Validators.max(90)] }),
      lng: new FormControl<number | null>(null, { validators: [Validators.min(-180), Validators.max(180)] })
    },
    { validators: [coordinatePair] }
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
      lat: null,
      lng: null
    });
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
      lat: unit.location.lat,
      lng: unit.location.lng
    });
    // The device identity is what its packets are matched on; it cannot be edited.
    this.setLocked(true);
    this.formVisible.set(true);
  }

  closeForm(): void {
    if (!this.saving()) this.formVisible.set(false);
  }

  submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.formError.set(
        this.form.hasError("coordinatePair")
          ? "Enter both latitude and longitude, or leave both empty."
          : "Check the highlighted fields."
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
      location: { label: value.locationLabel.trim(), lat: value.lat, lng: value.lng }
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
