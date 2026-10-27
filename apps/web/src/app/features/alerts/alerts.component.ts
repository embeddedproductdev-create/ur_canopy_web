import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MatPaginatorModule, PageEvent } from "@angular/material/paginator";
import * as ExcelJS from "exceljs";
import { ToastrService } from "ngx-toastr";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import {
  toDataScope,
  type AlertStatus,
  type EnergyAlert
} from "../../core/models";
import { StatusBadgeComponent } from "../../shared/components/status-badge.component";

@Component({
  selector: "app-alerts",
  standalone: true,
  imports: [FormsModule, MatPaginatorModule, StatusBadgeComponent],
  templateUrl: "./alerts.component.html",
  styleUrl: "./alerts.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AlertsComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;
  private readonly toastr = inject(ToastrService);
  readonly alerts = signal<readonly EnergyAlert[]>([]);
  readonly search = signal("");
  readonly status = signal<AlertStatus | "all">("all");
  readonly loading = signal(true);
  readonly error = signal("");
  readonly pageIndex = signal(0);
  readonly pageSize = signal(5);
  readonly visibleAlerts = computed(() => {
    const start = this.pageIndex() * this.pageSize();
    return this.alerts().slice(start, start + this.pageSize());
  });

  ngOnInit(): void {
    this.load();
  }

  updateSearch(value: string): void {
    this.search.set(value);
    this.pageIndex.set(0);
    this.load();
  }

  updateStatus(value: string): void {
    if (value === "all" || value === "open" || value === "acknowledged" || value === "resolved") {
      this.status.set(value);
      this.pageIndex.set(0);
      this.load();
    }
  }

  onPage(event: PageEvent): void {
    this.pageIndex.set(event.pageIndex);
    this.pageSize.set(event.pageSize);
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
    return new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(value));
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
    this.dataPort.getAlerts(toDataScope(claims), {
      search: this.search(),
      status: this.status()
    }).subscribe({
      next: (alerts) => {
        this.alerts.set(alerts);
        this.loading.set(false);
      },
      error: () => {
        this.error.set("Alerts could not be loaded. Try again.");
        this.alerts.set([]);
        this.loading.set(false);
      }
    });
  }
}
