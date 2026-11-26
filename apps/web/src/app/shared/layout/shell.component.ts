import {
  ChangeDetectionStrategy,
  Component,
  computed,
  HostListener,
  inject,
  OnInit,
  signal,
  ViewChild
} from "@angular/core";
import { CommonModule } from "@angular/common";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Router, RouterLink, RouterLinkActive, RouterOutlet, NavigationEnd } from "@angular/router";
import { BsDropdownDirective, BsDropdownModule } from "ngx-bootstrap/dropdown";
import { filter } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { LiveClockComponent } from "../components/live-clock.component";
import { BackNavigationService } from "./back-navigation.service";
import { PageDetailService } from "./page-detail.service";
import {
  ROLE_LABELS,
  toDataScope,
  type EnergyAlert,
  type UserRole
} from "../../core/models";

interface NavigationChild {
  readonly label: string;
  readonly path: string;
  readonly roles: readonly UserRole[];
}

interface NavigationItem {
  readonly label: string;
  readonly path: string;
  readonly icon: string;
  readonly roles: readonly UserRole[];
  /** Sub-links shown under the item while the sidebar is expanded. */
  readonly children?: readonly NavigationChild[];
  /** The item stays highlighted for every URL that starts with this prefix. */
  readonly activePrefix?: string;
}

const SIDEBAR_STORAGE_KEY = "unimation.sidebar.collapsed";

function readCollapsedPreference(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function saveCollapsedPreference(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, String(collapsed));
  } catch {
    // Storage can be blocked (private mode); the choice then only lasts for this visit.
  }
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
  { label: "Location", path: "/location", icon: "fa-location-dot", roles: adminsAndManagers, activePrefix: "/location" },
  { label: "Analytics", path: "/analytics", icon: "fa-chart-column", roles: allRoles },
  { label: "Alerts", path: "/alerts", icon: "fa-triangle-exclamation", roles: allRoles },
  { label: "Users", path: "/users", icon: "fa-user", roles: admins },
  { label: "Settings", path: "/settings/ac", icon: "fa-gear", roles: admins, activePrefix: "/settings" },
  { label: "Testing", path: "/testing", icon: "fa-flask", roles: ["platform_admin"] }
];

const PAGE_HEADINGS: Readonly<Record<string, PageHeading>> = {
  "/analytics": { title: "Analytical Report", subtitle: "Dashboard > ANALYTICAL REPORT" },
  "/alerts": { title: "Alerts", subtitle: "Dashboard > ALERTS" },
  "/location": { title: "Location", subtitle: "Dashboard > LOCATION" },
  "/settings/ac": { title: "Settings", subtitle: "Dashboard > SETTINGS" },
  "/settings/ac/new": { title: "Add New Ac Unit", subtitle: "AC > ADD NEW" },
  "/users": { title: "Users", subtitle: "Dashboard > USERS" },
  "/testing": { title: "Testing", subtitle: "Dashboard > TESTING" }
};

const REPORT_HEADING: PageHeading = { title: "Report Page", subtitle: "Location > REPORT PAGE" };

const SITE_HEADING: PageHeading = { title: "Location", subtitle: "Location > SITE" };

const ENERGY_HEADING: PageHeading = { title: "Energy Consumption (kWh)", subtitle: "Location > ENERGY CONSUMPTION (KWH)" };

/** Headings of the pages under Location: a site, its Energy Consumption page and one AC's Report Page. */
function headingForLocationPath(path: string): PageHeading | null {
  if (/^\/location\/[^/]+\/energy$/.test(path)) return ENERGY_HEADING;
  if (/^\/location\/[^/]+\/report\/[^/]+$/.test(path)) return REPORT_HEADING;
  if (/^\/location\/[^/]+$/.test(path)) return SITE_HEADING;
  if (/^\/settings\/ac\/[^/]+$/.test(path)) return AC_DETAILS_HEADING;
  return null;
}

const AC_DETAILS_HEADING: PageHeading = { title: "AC Details", subtitle: "AC > DETAILS" };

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
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive, BsDropdownModule, LiveClockComponent],
  templateUrl: "./shell.component.html",
  styleUrl: "./shell.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShellComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly pageDetail = inject(PageDetailService);
  /** Created with the shell so it counts the app's navigations from the first page. */
  private readonly backNavigation = inject(BackNavigationService);
  readonly claims = this.auth.claims;
  readonly sidebarOpen = signal(false);
  /** Desktop only: icons-only sidebar. Remembered between visits. */
  readonly collapsed = signal(readCollapsedPreference());
  readonly currentPath = signal(this.router.url.split("?")[0] ?? "");
  readonly heading = signal<PageHeading>({ title: "Dashboard", subtitle: formatHeaderDate(new Date()) });
  /** The breadcrumb: the heading's, with the site's name in it once the site page has loaded. */
  readonly subtitle = computed(() => {
    const heading = this.heading();
    const name = this.pageDetail.siteName()?.toUpperCase();
    if (name === undefined) return heading.subtitle;
    if (heading === SITE_HEADING) return `Location > ${name}`;
    if (heading === ENERGY_HEADING) return `${name} > ENERGY CONSUMPTION (KWH)`;
    return heading.subtitle;
  });
  /** The Date/Time block of the design shows on the Location, site and Energy pages. */
  readonly showClock = computed(() => /^\/location(\/[^/]+(\/energy)?)?$/.test(this.currentPath()));
  readonly openAlertCount = signal(0);
  readonly openAlertLabel = computed(() => String(this.openAlertCount()).padStart(2, "0"));
  readonly notifications = signal<readonly EnergyAlert[]>([]);
  readonly notificationsLoading = signal(true);
  readonly notificationsError = signal("");
  readonly notificationCountLabel = computed(() =>
    this.openAlertCount() > 99 ? "99+" : String(this.openAlertCount())
  );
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
        this.currentPath.set(path);
        this.heading.set(PAGE_HEADINGS[path] ?? headingForLocationPath(path) ?? { title: "Dashboard", subtitle: formatHeaderDate(new Date()) });
        this.sidebarOpen.set(false);
        this.closeNotifications();
      });
  }

  @ViewChild("notificationMenu") private notificationMenu?: BsDropdownDirective;

  /** The library only closes on Escape while the bell has focus; close from anywhere. */
  @HostListener("document:keydown.escape")
  closeNotifications(): void {
    this.notificationMenu?.hide();
  }

  ngOnInit(): void {
    const claims = this.claims();
    if (claims === null) {
      this.notificationsLoading.set(false);
      this.notificationsError.set("Sign in again to view notifications.");
      return;
    }
    this.dataPort.getNotifications(toDataScope(claims)).subscribe({
      next: (feed) => {
        this.openAlertCount.set(feed.count);
        this.notifications.set(feed.items);
        this.notificationsLoading.set(false);
        this.notificationsError.set("");
      },
      error: () => {
        this.openAlertCount.set(0);
        this.notifications.set([]);
        this.notificationsLoading.set(false);
        this.notificationsError.set("Notifications could not be loaded.");
      }
    });
  }

  toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  toggleCollapsed(): void {
    const next = !this.collapsed();
    this.collapsed.set(next);
    saveCollapsedPreference(next);
  }

  /** Sub-links the signed-in role may open. */
  childrenOf(item: NavigationItem): readonly NavigationChild[] {
    const role = this.claims()?.role;
    if (role === undefined) return [];
    return (item.children ?? []).filter((child) => child.roles.includes(role));
  }

  isGroupActive(item: NavigationItem): boolean {
    return item.activePrefix !== undefined && this.currentPath().startsWith(item.activePrefix);
  }

  logout(): void {
    this.auth.logout();
    void this.router.navigateByUrl("/login");
  }
}
