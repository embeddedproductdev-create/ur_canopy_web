import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import * as ExcelJS from "exceljs";
import { ToastrService } from "ngx-toastr";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type EnergyAlert } from "../../core/models";
import { ModalComponent } from "../../shared/dialog/modal.component";
import { APP_SETTINGS } from "../../core/app-settings";

export const PAGE_SIZE = APP_SETTINGS.ui.alertsPageSize;

export type PagerItem = { readonly page: number } | { readonly gap: true };

@Component({
  selector: "app-alerts",
  standalone: true,
  imports: [ModalComponent],
  templateUrl: "./alerts.component.html",
  styleUrl: "./alerts.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AlertsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;
  private readonly toastr = inject(ToastrService);
  readonly alerts = signal<readonly EnergyAlert[]>([]);
  readonly loading = signal(true);
  readonly error = signal("");
  readonly pageIndex = signal(0);
  readonly highlightedAlertId = signal<string | null>(null);
  /** The alert whose details popup is open. */
  readonly selectedAlert = signal<EnergyAlert | null>(null);
  readonly updating = signal(false);
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.alerts().length / PAGE_SIZE)));
  readonly visibleAlerts = computed(() => {
    const start = this.pageIndex() * PAGE_SIZE;
    return this.alerts().slice(start, start + PAGE_SIZE);
  });
  readonly pagerItems = computed<readonly PagerItem[]>(() => {
    const total = this.totalPages();
    const current = this.pageIndex() + 1;
    const pages = (from: number, to: number): PagerItem[] =>
      Array.from({ length: to - from + 1 }, (_, offset) => ({ page: from + offset }));
    if (total <= 6) {
      return pages(1, total);
    }
    if (current <= 3) {
      return [...pages(1, 5), { gap: true }, { page: total }];
    }
    if (current >= total - 2) {
      return [{ page: 1 }, { gap: true }, ...pages(total - 4, total)];
    }
    return [{ page: 1 }, { gap: true }, ...pages(current - 1, current + 1), { gap: true }, { page: total }];
  });

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const alertId = params.get("alertId");
      this.highlightedAlertId.set(alertId);
      this.focusAlert(alertId);
    });
    this.load();
  }

  openDetail(alert: EnergyAlert): void {
    this.selectedAlert.set(alert);
  }

  closeDetail(): void {
    if (!this.updating()) this.selectedAlert.set(null);
  }

  statusLabel(alert: EnergyAlert): string {
    return alert.status.charAt(0).toUpperCase() + alert.status.slice(1);
  }

  changeStatus(status: "acknowledged" | "resolved"): void {
    const alert = this.selectedAlert();
    const claims = this.claims();
    if (alert === null || claims === null) return;
    this.updating.set(true);
    this.dataPort.updateAlertStatus(toDataScope(claims), alert.id, status).subscribe({
      next: (updated) => {
        this.alerts.update((list) => list.map((entry) => (entry.id === updated.id ? updated : entry)));
        this.updating.set(false);
        this.selectedAlert.set(null);
        this.toastr.success(`Alert ${status}.`, "Alerts");
      },
      error: (error: unknown) => {
        this.updating.set(false);
        this.toastr.error(error instanceof Error ? error.message : "The alert could not be changed.", "Alerts");
      }
    });
  }

  goToPage(page: number): void {
    this.pageIndex.set(Math.min(Math.max(page, 1), this.totalPages()) - 1);
  }

  retry(): void {
    this.load();
  }

  async exportAll(): Promise<void> {
    if (this.alerts().length === 0) {
      this.toastr.info("There are no alerts to export.", "Export");
      return;
    }
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Alerts");
    sheet.columns = [
      { header: "Alert ID", key: "id", width: 16 },
      { header: "Severity", key: "severity", width: 14 },
      { header: "Status", key: "status", width: 16 },
      { header: "Site", key: "site", width: 30 },
      { header: "Device", key: "device", width: 18 },
      { header: "Category", key: "category", width: 18 },
      { header: "Message", key: "message", width: 55 },
      { header: "Created at", key: "createdAt", width: 24 }
    ];
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF173B52" }
    };
    for (const alert of this.alerts()) {
      sheet.addRow({
        id: alert.id,
        severity: alert.severity,
        status: alert.status,
        site: alert.siteName,
        device: alert.deviceName,
        category: alert.category,
        message: alert.message,
        createdAt: alert.createdAt
      });
    }
    try {
      const bytes = await workbook.xlsx.writeBuffer();
      const blob = new Blob([bytes], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "energy-alerts.xlsx";
      anchor.click();
      URL.revokeObjectURL(url);
      this.toastr.success(`${this.alerts().length} alerts exported.`, "Export complete");
    } catch (error: unknown) {
      this.toastr.error(
        error instanceof Error ? error.message : "The workbook could not be created.",
        "Export failed"
      );
    }
  }

  formatDate(value: string): string {
    const date = new Date(value);
    const part = (n: number): string => String(n).padStart(2, "0");
    return `${part(date.getDate())}/${part(date.getMonth() + 1)}/${date.getFullYear()}`;
  }

  formatTime(value: string): string {
    const date = new Date(value);
    const part = (n: number): string => String(n).padStart(2, "0");
    return `${part(date.getHours())}:${part(date.getMinutes())}`;
  }

  private load(): void {
    const claims = this.claims();
    if (claims === null) {
      this.error.set("Sign in again to view alerts.");
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.error.set("");
    this.dataPort.getAlerts(toDataScope(claims), { search: "", status: "all" }).subscribe({
      next: (alerts) => {
        this.alerts.set(alerts);
        this.pageIndex.set(0);
        this.focusAlert(this.highlightedAlertId());
        this.loading.set(false);
      },
      error: () => {
        this.error.set("Alerts could not be loaded. Try again.");
        this.alerts.set([]);
        this.loading.set(false);
      }
    });
  }

  private focusAlert(alertId: string | null): void {
    if (alertId === null) return;
    const alertIndex = this.alerts().findIndex((alert) => alert.id === alertId);
    if (alertIndex >= 0) this.pageIndex.set(Math.floor(alertIndex / PAGE_SIZE));
  }
}
