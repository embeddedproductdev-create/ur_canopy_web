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
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { ToastrService } from "ngx-toastr";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { AC_TYPES, toDataScope, type AcNodeOption, type AcUnit, type AcUnitInput } from "../../core/models";
import { BackNavigationService } from "../../shared/layout/back-navigation.service";
import { MapEmbedComponent } from "../../shared/map/map-embed.component";
import { APP_SETTINGS } from "../../core/app-settings";

const WRITER_ROLES: readonly string[] = ["platform_admin", "company_admin"];

/** The hazard range only makes sense when the minimum is below the maximum. */
/** A whole number (or empty). */
function wholeNumber(control: AbstractControl): ValidationErrors | null {
  const value = control.value as number | null;
  return value === null || Number.isInteger(value) ? null : { wholeNumber: true };
}

function hazardOrder(group: AbstractControl): ValidationErrors | null {
  const min = String(group.get("hazardMinTemp")?.value ?? "");
  const max = String(group.get("hazardMaxTemp")?.value ?? "");
  return min !== "" && max !== "" && Number(min) >= Number(max) ? { hazardOrder: true } : null;
}

/** Temperatures offered for the hazard limits. */
const HAZARD_TEMPERATURES = Array.from({ length: 17 }, (_, index) => 16 + index);

/**
 * Settings > AC list > Add New Ac Unit (settings/ac/new) and an AC's details (settings/ac/:acId): the Figma
 * "Add New Ac Unit" page. Adding registers a unit on a provisioned node; the device identity of an existing
 * unit is locked because its packets are matched on it.
 */
@Component({
  selector: "app-ac-form",
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, MapEmbedComponent],
  templateUrl: "./ac-form.component.html",
  styleUrl: "./ac-form.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AcFormComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toastr = inject(ToastrService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly backNavigation = inject(BackNavigationService);

  readonly acTypes = AC_TYPES;
  readonly hazardTemperatures = HAZARD_TEMPERATURES;
  readonly acId = this.route.snapshot.paramMap.get("acId");
  readonly backLink = ["/settings/ac"];
  readonly canChange = computed(() => WRITER_ROLES.includes(this.auth.claims()?.role ?? ""));
  /** AC nodes offered in the Serial No dropdown: provisioned and not yet used by an AC. */
  readonly nodes = signal<readonly AcNodeOption[]>([]);
  readonly unit = signal<AcUnit | null>(null);
  readonly loading = signal(true);
  readonly loadError = signal("");
  readonly saving = signal(false);
  readonly formError = signal("");
  /** The address the map preview is showing. */
  readonly previewQuery = signal("");
  private keptCoordinates: { lat: number | null; lng: number | null } = { lat: null, lng: null };
  /** Days between cleanings when an AC has no interval of its own (config/app-settings.json). */
  readonly defaultIntervalDays = APP_SETTINGS.filterCleaning.defaultIntervalDays;
  readonly selectedSerial = signal("");
  readonly selectedNode = computed(() => this.nodes().find((option) => this.serialKey(option) === this.selectedSerial()) ?? null);

  readonly form = new FormGroup(
    {
      name: new FormControl("", { nonNullable: true, validators: [Validators.required, Validators.maxLength(60)] }),
      /** "gateway|node" of the chosen AC node; the node also fixes the site. Only used when registering. */
      serialNo: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
      /** Only asked for when the node is an RS485 node: a Suman controller is told apart by its slave address. */
      slaveAddress: new FormControl<number | null>(null),
      locationLabel: new FormControl("", { nonNullable: true, validators: [Validators.required, Validators.maxLength(120)] }),
      make: new FormControl("", { nonNullable: true, validators: [Validators.maxLength(60)] }),
      acType: new FormControl("", { nonNullable: true }),
      tonnage: new FormControl<number | null>(null, { validators: [Validators.min(0.1), Validators.max(100)] }),
      deviceType: new FormControl("", { nonNullable: true, validators: [Validators.maxLength(60)] }),
      hazardMinTemp: new FormControl("", { nonNullable: true }),
      hazardMaxTemp: new FormControl("", { nonNullable: true }),
      tempLock: new FormControl(false, { nonNullable: true }),
      filterCleaningDate: new FormControl("", { nonNullable: true }),
      /** Whole days between cleanings; empty uses the default of config/app-settings.json. */
      filterCleaningIntervalDays: new FormControl<number | null>(null, { validators: [Validators.min(1), Validators.max(3650), wholeNumber] })
    },
    { validators: [hazardOrder] }
  );

  /** The back arrow: returns to the page the user came from, else to the fallback page. */
  goBack(event: Event): void {
    event.preventDefault();
    this.backNavigation.back(this.backLink);
  }

  ngOnInit(): void {
    this.form.controls.serialNo.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((value) => this.selectedSerial.set(value));
    const claims = this.auth.claims();
    if (claims === null || !this.canChange()) {
      this.loading.set(false);
      return;
    }
    const scope = toDataScope(claims);
    if (this.acId === null) {
      this.dataPort
        .getAvailableAcNodes(scope)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (nodes) => {
            this.nodes.set(nodes);
            this.loading.set(false);
          },
          error: () => {
            this.loadError.set("AC nodes could not be loaded. Try again.");
            this.loading.set(false);
          }
        });
      return;
    }
    this.form.controls.serialNo.disable({ emitEvent: false });
    this.dataPort
      .getAcUnits(scope)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (units) => {
          const unit = units.find((candidate) => candidate.id === this.acId) ?? null;
          if (unit === null) this.loadError.set("This AC unit was not found.");
          else this.fill(unit);
          this.loading.set(false);
        },
        error: () => {
          this.loadError.set("The AC unit could not be loaded. Try again.");
          this.loading.set(false);
        }
      });
  }

  serialKey(node: AcNodeOption): string {
    return `${node.gatewaySerial}|${node.nodeSerial ?? ""}`;
  }

  showOnMap(): void {
    this.previewQuery.set(this.form.controls.locationLabel.value.trim());
  }

  submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.formError.set(this.form.hasError("hazardOrder") ? "Hazard minimum must be below the maximum." : "Check the highlighted fields.");
      return;
    }
    const claims = this.auth.claims();
    if (claims === null) {
      this.formError.set("Sign in again before saving.");
      return;
    }
    const value = this.form.getRawValue();
    const editedUnit = this.unit();
    const node = this.nodes().find((option) => this.serialKey(option) === value.serialNo);
    const identity =
      editedUnit !== null
        ? { siteId: editedUnit.siteId, gatewaySerial: editedUnit.gatewaySerial, nodeSerial: editedUnit.nodeSerial, slaveAddress: editedUnit.slaveAddress }
        : node !== undefined
          ? {
              siteId: node.siteId,
              gatewaySerial: node.gatewaySerial,
              nodeSerial: node.nodeSerial,
              ...(node.nodeType === 1 && value.slaveAddress !== null ? { slaveAddress: value.slaveAddress } : {})
            }
          : null;
    if (identity === null) {
      this.formError.set("Choose a Serial No.");
      return;
    }
    if (editedUnit === null && node?.nodeType === 1) {
      const slave = value.slaveAddress;
      if (slave === null || !Number.isInteger(slave) || slave < 1 || slave > 247) {
        this.form.controls.slaveAddress.markAsTouched();
        this.formError.set("Enter the controller's slave address, a whole number from 1 to 247.");
        return;
      }
    }
    const input: AcUnitInput = {
      name: value.name.trim(),
      ...identity,
      location: { label: value.locationLabel.trim(), ...this.keptCoordinates },
      details: {
        make: value.make.trim() === "" ? null : value.make.trim(),
        type: AC_TYPES.find((type) => type === value.acType) ?? null,
        tonnage: value.tonnage,
        deviceType: value.deviceType.trim() === "" ? null : value.deviceType.trim(),
        hazardMinTemp: value.hazardMinTemp === "" ? null : Number(value.hazardMinTemp),
        hazardMaxTemp: value.hazardMaxTemp === "" ? null : Number(value.hazardMaxTemp),
        tempLock: value.tempLock,
        filterCleaningDate: value.filterCleaningDate === "" ? null : value.filterCleaningDate,
        filterCleaningIntervalDays: value.filterCleaningIntervalDays
      }
    };
    this.saving.set(true);
    this.formError.set("");
    this.dataPort
      .saveAcUnit(toDataScope(claims), input, this.acId ?? undefined)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.toastr.success(`${input.name} ${this.acId === null ? "registered" : "updated"}.`, "AC units");
          void this.router.navigate(["/settings/ac"]);
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.formError.set(error instanceof Error ? error.message : "The AC unit could not be saved.");
        }
      });
  }

  private fill(unit: AcUnit): void {
    this.unit.set(unit);
    this.form.reset({
      name: unit.name,
      serialNo: "",
      slaveAddress: null,
      locationLabel: unit.location.label,
      make: unit.details?.make ?? "",
      acType: unit.details?.type ?? "",
      tonnage: unit.details?.tonnage ?? null,
      deviceType: unit.details?.deviceType ?? "",
      hazardMinTemp: unit.details?.hazardMinTemp === null || unit.details?.hazardMinTemp === undefined ? "" : String(unit.details.hazardMinTemp),
      hazardMaxTemp: unit.details?.hazardMaxTemp === null || unit.details?.hazardMaxTemp === undefined ? "" : String(unit.details.hazardMaxTemp),
      tempLock: unit.details?.tempLock ?? false,
      filterCleaningDate: unit.details?.filterCleaningDate ?? "",
      filterCleaningIntervalDays: unit.details?.filterCleaningIntervalDays ?? null
    });
    this.previewQuery.set(unit.location.label);
    this.keptCoordinates = { lat: unit.location.lat, lng: unit.location.lng };
  }
}
