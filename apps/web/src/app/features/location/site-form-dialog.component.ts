import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, OnInit, output, signal } from "@angular/core";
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
import { toDataScope, type Site, type SiteInput } from "../../core/models";
import { ModalComponent } from "../../shared/dialog/modal.component";
import { MapEmbedComponent } from "../../shared/map/map-embed.component";

/** Latitude and longitude only make sense as a pair. */
function coordinatePair(group: AbstractControl): ValidationErrors | null {
  const lat = group.get("lat")?.value as number | null | undefined;
  const lng = group.get("lng")?.value as number | null | undefined;
  return (lat ?? null) === null !== ((lng ?? null) === null) ? { coordinatePair: true } : null;
}

const required = (max: number) => [Validators.required, Validators.maxLength(max)];

/** The Add site / Edit site popup on the Location page. */
@Component({
  selector: "app-site-form-dialog",
  standalone: true,
  imports: [ReactiveFormsModule, MapEmbedComponent, ModalComponent],
  templateUrl: "./site-form-dialog.component.html",
  styleUrl: "./site-form-dialog.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SiteFormDialogComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  /** The site being edited; null adds a new one. */
  readonly site = input<Site | null>(null);
  readonly saved = output<Site>();
  readonly closed = output<void>();

  readonly saving = signal(false);
  readonly formError = signal("");
  /** The address the map preview is showing. */
  readonly previewQuery = signal("");

  readonly form = new FormGroup(
    {
      name: new FormControl("", { nonNullable: true, validators: required(60) }),
      state: new FormControl("", { nonNullable: true, validators: required(60) }),
      city: new FormControl("", { nonNullable: true, validators: required(60) }),
      zone: new FormControl("", { nonNullable: true, validators: required(60) }),
      address: new FormControl("", { nonNullable: true, validators: required(200) }),
      lat: new FormControl<number | null>(null, { validators: [Validators.min(-90), Validators.max(90)] }),
      lng: new FormControl<number | null>(null, { validators: [Validators.min(-180), Validators.max(180)] })
    },
    { validators: [coordinatePair] }
  );

  ngOnInit(): void {
    const site = this.site();
    if (site === null) return;
    this.form.reset({
      name: site.name,
      state: site.state,
      city: site.city,
      zone: site.zone,
      address: site.address ?? "",
      lat: site.lat ?? null,
      lng: site.lng ?? null
    });
    this.previewQuery.set(site.address ?? "");
  }

  showOnMap(): void {
    this.previewQuery.set(this.form.controls.address.value.trim());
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
    const input: SiteInput = {
      name: value.name.trim(),
      state: value.state.trim(),
      city: value.city.trim(),
      zone: value.zone.trim(),
      address: value.address.trim(),
      lat: value.lat,
      lng: value.lng
    };
    this.saving.set(true);
    this.formError.set("");
    this.dataPort
      .saveSite(toDataScope(claims), input, this.site()?.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (site) => {
          this.saving.set(false);
          this.saved.emit(site);
          this.closed.emit();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.formError.set(error instanceof Error ? error.message : "The site could not be saved.");
        }
      });
  }
}
