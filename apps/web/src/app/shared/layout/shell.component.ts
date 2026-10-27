import { ChangeDetectionStrategy, Component, computed, inject, signal } from "@angular/core";
import { CommonModule } from "@angular/common";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Router, RouterLink, RouterLinkActive, RouterOutlet, NavigationEnd } from "@angular/router";
import { BsDropdownModule } from "ngx-bootstrap/dropdown";
import { filter } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ROLE_LABELS, type UserRole } from "../../core/models";

interface NavigationItem {
  readonly label: string;
  readonly path: string;
  readonly icon: string;
  readonly roles: readonly UserRole[];
}

const NAVIGATION: readonly NavigationItem[] = [
  { label: "Analytical Report", path: "/dashboard", icon: "fa-chart-pie", roles: ["platform_admin", "company_admin", "site_manager", "viewer"] },
  { label: "Analytics", path: "/analytics", icon: "fa-chart-line", roles: ["platform_admin", "company_admin", "site_manager", "viewer"] },
  { label: "AC Report", path: "/ac-report", icon: "fa-snowflake", roles: ["platform_admin", "company_admin", "site_manager", "viewer"] },
  { label: "Alerts", path: "/alerts", icon: "fa-bell", roles: ["platform_admin", "company_admin", "site_manager", "viewer"] },
  { label: "Location", path: "/location", icon: "fa-location-dot", roles: ["platform_admin", "company_admin", "site_manager"] },
  { label: "AC list", path: "/settings/ac", icon: "fa-fan", roles: ["platform_admin", "company_admin"] },
  { label: "Meters", path: "/settings/meters", icon: "fa-gauge-high", roles: ["platform_admin", "company_admin", "site_manager"] },
  { label: "Testing", path: "/testing", icon: "fa-flask", roles: ["platform_admin"] }
];

@Component({
  selector: "app-shell",
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive, BsDropdownModule],
  templateUrl: "./shell.component.html",
  styleUrl: "./shell.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShellComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly claims = this.auth.claims;
  readonly sidebarOpen = signal(false);
  readonly pageTitle = signal("Analytical Report");
  readonly roleLabel = computed(() => {
    const role = this.claims()?.role;
    return role === undefined ? "" : ROLE_LABELS[role];
  });
  readonly visibleNavigation = computed(() => {
    const role = this.claims()?.role;
    return role === undefined ? [] : NAVIGATION.filter((item) => item.roles.includes(role));
  });

  toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  constructor() {
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe((event) => {
        this.pageTitle.set(
          NAVIGATION.find((item) => item.path === event.urlAfterRedirects)?.label ??
            (event.urlAfterRedirects.endsWith("/settings/ac") ? "AC list" : "Dashboard")
        );
        this.sidebarOpen.set(false);
      });
  }

  logout(): void {
    this.auth.logout();
    void this.router.navigateByUrl("/login");
  }
}
