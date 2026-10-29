import { ChangeDetectionStrategy, Component, Input } from "@angular/core";
import type { AlertSeverity, AlertStatus, MeterCommandStatus, MeterStatus } from "../../core/models";

type BadgeValue = AlertSeverity | AlertStatus | MeterStatus | MeterCommandStatus;

@Component({
  selector: "app-status-badge",
  standalone: true,
  template: `
    <span class="status-pill" [class]="'status-pill ' + value">
      <span class="status-dot"></span>{{ label }}
    </span>
  `,
  styles: [`
    .status-pill { display: inline-flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 20px; font-size: 9px; font-weight: 650; text-transform: capitalize; white-space: nowrap; }
    .status-dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
    .critical, .offline { background: #fff0ef; color: #d45d55; }
    .warning, .maintenance { background: #fff7e9; color: #b77a22; }
    .info, .online, .resolved, .success { background: #eaf6ef; color: #388264; }
    .open, .pending { background: #fff6e8; color: #a97628; }
    .acknowledged { background: #eef3fa; color: #55759b; }
    .error { background: #fff0ef; color: #d45d55; }
    .timeout { background: #fff7e9; color: #b77a22; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class StatusBadgeComponent {
  @Input({ required: true }) value!: BadgeValue;

  get label(): string {
    return this.value.replace("_", " ");
  }
}
