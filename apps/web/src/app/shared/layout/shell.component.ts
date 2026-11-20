import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from "@angular/core";
import { CommonModule } from "@angular/common";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Router, RouterLink, RouterLinkActive, RouterOutlet, NavigationEnd } from "@angular/router";
import { BsDropdownModule } from "ngx-bootstrap/dropdown";
import { filter } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { ROLE_LABELS, toDataScope, type UserRole } from "../../core/models";

interface NavigationItem {
  readonly label: string;
  readonly path: string;
  readonly icon: string;
  readonly roles: readonly UserRole[];
  /** Screens that are not built yet stay visible but cannot be opened. */
  readonly disabled?: boolean;
}

interface PageHeading {
  readonly title: string;
  readonly subtitle: string;
}

const allRoles: readonly UserRole[] = ["platform_admin", "company_admin", "site_manager", "viewer"];
const adminsAndManagers: readonly UserRole[] = ["platform_admin", "company_admin", "site_manager"];
const admins: readonly UserRole[] = ["platform_admin", "company_admin"];

const NAVIGATION: readonly NavigationItem[] = [
  { label: "Dashboard", path: "/dashboard", icon: "fa-table-cells-large", roles: allRoles },
  { label: "Location", path: "/location", icon: "fa-location-dot", roles: adminsAndManagers, disabled: true },
  { label: "Analytics", path: "/analytics", icon: "fa-chart-column", roles: allRoles },
  { label: "Alerts", path: "/alerts", icon: "fa-triangle-exclamation", roles: allRoles },
  { label: "Users", path: "/users", icon: "fa-user", roles: admins, disabled: true },
  { label: "Settings", path: "/settings/meters", icon: "fa-gear", roles: adminsAndManagers, disabled: true },
  { label: "Testing", path: "/testing", icon: "fa-flask", roles: ["platform_admin"], disabled: true }
];

const PAGE_HEADINGS: Readonly<Record<string, PageHeading>> = {
  "/analytics": { title: "Analytical Report", subtitle: "Dashboard > ANALYTICAL REPORT" },
  "/alerts": { title: "Alerts", subtitle: "Dashboard > ALERTS" },
  "/ac-report": { title: "AC Report", subtitle: "Dashboard > AC REPORT" },
  "/location": { title: "Location", subtitle: "Dashboard > LOCATION" },
  "/settings/ac": { title: "AC list", subtitle: "Settings > AC LIST" },
  "/settings/meters": { title: "Meters", subtitle: "Settings > METERS" },
  "/testing": { title: "Testing", subtitle: "Dashboard > TESTING" }
};

/** "30th Nov 2025" */
export function formatHeaderDate(date: Date): string {
  const day = date.getDate();
  const tens = day % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[day % 10] ?? "th";
  const month = new Intl.DateTimeFormat("en-GB", { month: "short" }).format(date);
  return `${day}${suffix} ${month} ${date.getFullYear()}`;
}

@Component({
  selector: "app-shell",
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive, BsDropdownModule],
  templateUrl: "./shell.component.html",
  styleUrl: "./shell.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShellComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dataPort = inject(ENERGY_DATA);
  readonly claims = this.auth.claims;
  readonly sidebarOpen = signal(false);
  readonly heading = signal<PageHeading>({ title: "Dashboard", subtitle: formatHeaderDate(new Date()) });
  readonly openAlertCount = signal(0);
  readonly openAlertLabel = computed(() => String(this.openAlertCount()).padStart(2, "0"));
  readonly roleLabel = computed(() => {
    const role = this.claims()?.role;
    return role === undefined ? "" : ROLE_LABELS[role];
  });
  readonly initials = computed(() => {
    const name = this.claims()?.name ?? "";
    return name.split(" ").map((part) => part.charAt(0)).join("").slice(0, 2).toUpperCase() || "U";
  });
  readonly visibleNavigation = computed(() => {
    const role = this.claims()?.role;
    return role === undefined ? [] : NAVIGATION.filter((item) => item.roles.includes(role));
  });

  constructor() {
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe((event) => {
        const path = event.urlAfterRedirects.split("?")[0] ?? "";
        this.heading.set(
          PAGE_HEADINGS[path] ?? { title: "Dashboard", subtitle: formatHeaderDate(new Date()) }
        );
        this.sidebarOpen.set(false);
      });
  }

  ngOnInit(): void {
    const claims = this.claims();
    if (claims === null) {
      return;
    }
    this.dataPort
      .getAlerts(toDataScope(claims), { search: "", status: "open" })
      .subscribe({ next: (alerts) => this.openAlertCount.set(alerts.length) });
  }

  toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  logout(): void {
    this.auth.logout();
    void this.router.navigateByUrl("/login");
  }
}
