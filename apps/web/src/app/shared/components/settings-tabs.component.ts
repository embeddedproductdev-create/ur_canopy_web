import { ChangeDetectionStrategy, Component } from "@angular/core";
import { RouterLink, RouterLinkActive } from "@angular/router";

/** The two Settings pages, one click from each other: the AC list and the energy meters. */
@Component({
  selector: "app-settings-tabs",
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="settings-tabs" aria-label="Settings pages">
      <a routerLink="/settings/ac" routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: true }">AC list</a>
      <a routerLink="/settings/meters" routerLinkActive="active" ariaCurrentWhenActive="page">Meters</a>
    </nav>
  `,
  styles: [
    `
      .settings-tabs { display: flex; gap: 6px; margin-bottom: 16px; padding: 4px; border-radius: 12px; background: #fff; width: fit-content; box-shadow: 0 1px 2px rgba(16, 24, 40, 0.06); }
      .settings-tabs a { padding: 8px 18px; border-radius: 9px; color: #2a2f35; font-size: 14px; font-weight: 600; text-decoration: none; }
      .settings-tabs a:hover { background: #f4f6f7; }
      .settings-tabs a.active, .settings-tabs a.active:hover { background: var(--u-brand); color: #fff; }
    `
  ]
})
export class SettingsTabsComponent {}
