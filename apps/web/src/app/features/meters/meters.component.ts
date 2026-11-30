import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from "@angular/forms";
import { ToastrService } from "ngx-toastr";
import { DatePipe } from "@angular/common";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import {
  toDataScope,
  type Meter,
  type MeterCommandAction,
  type MeterCommandRecord,
  type MeterCommandResult,
  type MeterCommandStatus,
  type MeterInput,
  type MeterRegister,
  type RegisterDataType,
  type Site
} from "../../core/models";
import { StatusBadgeComponent } from "../../shared/components/status-badge.component";
import { ConfirmDialogComponent } from "../../shared/dialog/confirm-dialog.component";
import { SettingsTabsComponent } from "../../shared/components/settings-tabs.component";
import { ModalComponent } from "../../shared/dialog/modal.component";

type RegisterControls = {
  ParamIdx: FormControl<number>;
  Available: FormControl<0 | 1>;
  ModbusAddr: FormControl<number>;
  DataType: FormControl<RegisterDataType>;
};

type RegisterForm = FormGroup<RegisterControls>;

function createRegisterForm(values?: MeterRegister): RegisterForm {
  return new FormGroup<RegisterControls>({
    ParamIdx: new FormControl(values?.ParamIdx ?? 0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0), Validators.max(25)]
    }),
    Available: new FormControl(values?.Available ?? 1, {
      nonNullable: true,
      validators: [Validators.required]
    }),
    ModbusAddr: new FormControl(values?.ModbusAddr ?? 4000, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0), Validators.max(65535)]
    }),
    DataType: new FormControl(values?.DataType ?? "FLOAT", {
      nonNullable: true,
      validators: [Validators.required]
    })
  });
}

@Component({
  selector: "app-meters",
  standalone: true,
  imports: [DatePipe, ReactiveFormsModule, StatusBadgeComponent, ConfirmDialogComponent, ModalComponent, SettingsTabsComponent],
  templateUrl: "./meters.component.html",
  styleUrl: "./meters.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MetersComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly auth = inject(AuthService);
  private readonly toastr = inject(ToastrService);
  private readonly destroyRef = inject(DestroyRef);
  readonly meters = signal<readonly Meter[]>([]);
  readonly sites = signal<readonly Site[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal("");
  readonly editingMeterId = signal<string | null>(null);
  readonly formVisible = signal(false);
  readonly formAction = signal<"ADD" | "UPDATE">("ADD");
  readonly commandStatus = signal<MeterCommandStatus | null>(null);
  readonly commandAction = signal<MeterCommandAction | null>(null);
  readonly commandMessage = signal("");
  readonly confirmingRemoveId = signal<string | null>(null);
  readonly historyMeterId = signal<string | null>(null);
  readonly confirmingRemoveLabel = computed(
    () => this.meters().find((meter) => meter.id === this.confirmingRemoveId())?.label ?? "this meter"
  );
  readonly history = signal<readonly MeterCommandRecord[]>([]);
  readonly historyLoading = signal(false);
  readonly historyError = signal("");
  readonly onlineCount = computed(() => this.meters().filter((meter) => meter.status === "online").length);
  readonly offlineCount = computed(() => this.meters().filter((meter) => meter.status === "offline").length);
  readonly maintenanceCount = computed(() => this.meters().filter((meter) => meter.status === "maintenance").length);
  readonly submitting = computed(() => this.commandStatus() === "pending");
  readonly dataTypes: readonly RegisterDataType[] = ["FLOAT", "LONG_INVERSE", "UINT16", "UINT32"];
  readonly meterForm = new FormGroup({
    siteId: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
    label: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(19)]
    }),
    gatewaySerial: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
    nodeSerial: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
    slaveAddress: new FormControl(1, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1), Validators.max(247)]
    }),
    registers: new FormArray<RegisterForm>([createRegisterForm()])
  });

  get registers(): FormArray<RegisterForm> {
    return this.meterForm.controls.registers;
  }

  ngOnInit(): void {
    this.load();
  }

  openAddForm(): void {
    this.formAction.set("ADD");
    this.editingMeterId.set(null);
    this.formVisible.set(true);
    this.commandStatus.set(null);
    this.commandAction.set(null);
    this.commandMessage.set("");
    this.meterForm.reset({
      siteId: this.sites()[0]?.id ?? "",
      label: "",
      gatewaySerial: "",
      nodeSerial: "",
      slaveAddress: 1
    });
    this.registers.clear();
    this.registers.push(createRegisterForm());
  }

  editMeter(meter: Meter): void {
    this.formAction.set("UPDATE");
    this.editingMeterId.set(meter.id);
    this.formVisible.set(true);
    this.commandStatus.set(null);
    this.commandAction.set(null);
    this.commandMessage.set("");
    this.meterForm.reset({
      siteId: meter.siteId,
      label: meter.label,
      gatewaySerial: meter.gatewaySerial,
      nodeSerial: meter.nodeSerial,
      slaveAddress: meter.slaveAddress
    });
    this.registers.clear();
    for (const register of meter.registers) {
      this.registers.push(createRegisterForm(register));
    }
    if (this.registers.length === 0) {
      this.registers.push(createRegisterForm());
    }
  }

  closeForm(): void {
    if (!this.submitting()) {
      this.formVisible.set(false);
    }
  }

  addRegister(): void {
    if (this.registers.length >= 26) {
      this.toastr.warning("A meter can have up to 26 registers.", "Register limit reached");
      return;
    }
    this.registers.push(createRegisterForm({ ParamIdx: this.registers.length, Available: 1, ModbusAddr: 4000 + (this.registers.length * 2), DataType: "FLOAT" }));
  }

  removeRegister(index: number): void {
    if (this.registers.length <= 1) {
      this.toastr.warning("Keep at least one register in the template.", "Register required");
      return;
    }
    this.registers.removeAt(index);
  }

  submitCommand(): void {
    if (this.meterForm.invalid || this.registers.length === 0) {
      this.meterForm.markAllAsTouched();
      this.commandStatus.set("error");
      this.commandAction.set(this.formAction());
      this.commandMessage.set("Check the highlighted fields. Labels are limited to 19 characters.");
      return;
    }
    const claims = this.auth.claims();
    if (claims === null) {
      this.commandStatus.set("error");
      this.commandMessage.set("Sign in again before sending a meter command.");
      return;
    }
    const value = this.meterForm.getRawValue();
    const input: MeterInput = {
      siteId: value.siteId,
      label: value.label.trim(),
      gatewaySerial: value.gatewaySerial,
      nodeSerial: value.nodeSerial,
      slaveAddress: value.slaveAddress,
      registers: value.registers.map((register) => ({
        ParamIdx: register.ParamIdx,
        Available: register.Available,
        ModbusAddr: register.ModbusAddr,
        DataType: register.DataType
      }))
    };
    const action = this.formAction();
    this.commandAction.set(action);
    this.commandStatus.set("pending");
    this.commandMessage.set(`${action} command queued · waiting for device acknowledgement…`);
    this.dataPort.saveMeter(
      toDataScope(claims),
      input,
      action,
      this.editingMeterId() ?? undefined
    ).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.applyCommandResult(result);
        if (action === "ADD" && result.status === "success") {
          this.meterForm.reset({
            siteId: value.siteId,
            label: "",
            gatewaySerial: "",
            nodeSerial: "",
            slaveAddress: 1
          });
          this.registers.clear();
          this.registers.push(createRegisterForm());
          this.formAction.set("ADD");
          this.editingMeterId.set(null);
        }
      },
      error: (error: unknown) => {
        this.commandStatus.set("error");
        this.commandMessage.set(error instanceof Error ? error.message : "The device did not acknowledge the command.");
        this.toastr.error(this.commandMessage(), "Meter command failed");
      }
    });
  }

  requestRemove(meter: Meter): void {
    this.confirmingRemoveId.set(meter.id);
    this.commandStatus.set(null);
    this.commandMessage.set("");
  }

  cancelRemove(): void {
    this.confirmingRemoveId.set(null);
    this.commandAction.set(null);
    this.commandMessage.set("");
  }

  confirmRemove(meter: Meter): void {
    const claims = this.auth.claims();
    if (claims === null) {
      this.commandStatus.set("error");
      this.commandMessage.set("Sign in again before sending a meter command.");
      return;
    }
    this.commandStatus.set("pending");
    this.commandAction.set("REMOVE");
    this.commandMessage.set("REMOVE command queued · waiting for device acknowledgement…");
    this.dataPort.removeMeter(toDataScope(claims), meter.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.applyCommandResult(result);
          // The result (success or the device's error) shows in the message bar, so the popup always closes.
          this.confirmingRemoveId.set(null);
        },
        error: (error: unknown) => {
          this.confirmingRemoveId.set(null);
          this.commandStatus.set("error");
          this.commandMessage.set(error instanceof Error ? error.message : "The device did not acknowledge the command.");
          this.toastr.error(this.commandMessage(), "Meter command failed");
        }
      });
  }

  confirmPendingRemoval(): void {
    const id = this.confirmingRemoveId();
    const meter = this.meters().find((candidate) => candidate.id === id);
    if (meter === undefined) {
      this.commandStatus.set("error");
      this.commandMessage.set("The selected meter is no longer available.");
      return;
    }
    this.confirmRemove(meter);
  }

  retry(): void {
    this.load();
  }

  showHistory(meter: Meter): void {
    this.historyMeterId.set(meter.id);
    this.loadHistory(meter.id);
  }

  closeHistory(): void {
    this.historyMeterId.set(null);
    this.history.set([]);
  }

  trackMeter(_index: number, meter: Meter): string {
    return meter.id;
  }

  private applyCommandResult(result: MeterCommandResult): void {
    this.commandStatus.set(result.status);
    if (result.status === "success") {
      this.commandMessage.set(`${result.action} command acknowledged successfully.`);
      this.toastr.success(`${result.action} command completed.`, "Meter command");
      this.reloadMeters();
    } else if (result.status === "error") {
      this.commandMessage.set(result.message ?? `${result.action} command was rejected by the device.`);
      this.toastr.error(this.commandMessage(), "Meter command failed");
    } else if (result.status === "timeout") {
      this.commandMessage.set(result.message ?? `${result.action} command timed out.`);
      this.toastr.error(this.commandMessage(), "Meter command timed out");
    } else {
      this.commandMessage.set(`${result.action} command queued · waiting for device acknowledgement…`);
    }
  }

  private reloadMeters(): void {
    const claims = this.auth.claims();
    if (claims === null) {
      return;
    }
    this.dataPort.getMeters(toDataScope(claims)).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (meters) => this.meters.set(meters)
    });
    const openHistory = this.historyMeterId();
    if (openHistory !== null) {
      this.loadHistory(openHistory);
    }
  }

  private loadHistory(meterId: string): void {
    const claims = this.auth.claims();
    if (claims === null) {
      return;
    }
    this.historyLoading.set(true);
    this.historyError.set("");
    this.dataPort.getMeterCommands(toDataScope(claims), meterId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (commands) => {
        this.history.set(commands);
        this.historyLoading.set(false);
      },
      error: () => {
        this.historyError.set("Command history could not be loaded.");
        this.historyLoading.set(false);
      }
    });
  }

  private load(): void {
    const claims = this.auth.claims();
    if (claims === null) {
      this.loadError.set("Sign in again to view meters.");
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.loadError.set("");
    const scope = toDataScope(claims);
    this.dataPort.getSites(scope).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (sites) => this.sites.set(sites),
      error: () => this.loadError.set("Site options could not be loaded.")
    });
    this.dataPort.getMeters(scope).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (meters) => {
        this.meters.set(meters);
        this.loading.set(false);
      },
      error: () => {
        this.loadError.set("Meters could not be loaded. Try again.");
        this.loading.set(false);
      }
    });
  }
}
