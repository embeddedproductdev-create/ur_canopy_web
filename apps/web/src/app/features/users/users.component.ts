import { ChangeDetectionStrategy, Component, computed, inject } from "@angular/core";
import { AuthService } from "../../core/auth.service";
import { ROLE_LABELS, type UserRole } from "../../core/models";

interface RoleAccess {
  readonly role: UserRole;
  readonly scope: string;
  readonly pages: string;
}

/** What each role can reach. Keep in step with the route guards in app.routes.ts. */
const ROLE_ACCESS: readonly RoleAccess[] = [
  {
    role: "platform_admin",
    scope: "Every company and site on the platform",
    pages: "Dashboard, Location, Analytics, Alerts, Users, Settings (meters, AC list), Testing"
  },
  {
    role: "company_admin",
    scope: "All sites of their own company",
    pages: "Dashboard, Location, Analytics, Alerts, Users, Settings (meters, AC list)"
  },
  {
    role: "site_manager",
    scope: "Only the sites assigned to them",
    pages: "Dashboard, Location, Analytics, Alerts, Settings (meters)"
  },
  {
    role: "viewer",
    scope: "Only the sites assigned to them, read-only",
    pages: "Dashboard, Analytics, Alerts"
  }
];

@Component({
  selector: "app-users",
  standalone: true,
  templateUrl: "./users.component.html",
  styleUrl: "./users.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class UsersComponent {
  private readonly claims = inject(AuthService).claims;
  readonly roles = ROLE_ACCESS.map((access) => ({ ...access, label: ROLE_LABELS[access.role] }));
  readonly signedIn = computed(() => {
    const claims = this.claims();
    if (claims === null) return null;
    const sites = claims.siteIds.length;
    return {
      name: claims.name,
      role: claims.role,
      label: ROLE_LABELS[claims.role],
      sites: `${sites} site${sites === 1 ? "" : "s"}`
    };
  });
}
