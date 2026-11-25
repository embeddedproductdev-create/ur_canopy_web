import { Routes } from "@angular/router";
import { authenticatedGuard, guestGuard, roleGuard } from "./core/auth.guards";
import type { UserRole } from "./core/models";

const allRoles: readonly UserRole[] = [
  "platform_admin",
  "company_admin",
  "site_manager",
  "viewer"
];
const adminsAndManagers: readonly UserRole[] = [
  "platform_admin",
  "company_admin",
  "site_manager"
];
const admins: readonly UserRole[] = ["platform_admin", "company_admin"];

export const routes: Routes = [
  {
    path: "login",
    canActivate: [guestGuard],
    loadComponent: () =>
      import("./features/auth/login.component").then((module) => module.LoginComponent)
  },
  {
    path: "",
    canActivate: [authenticatedGuard],
    canActivateChild: [authenticatedGuard, roleGuard],
    loadComponent: () =>
      import("./shared/layout/shell.component").then((module) => module.ShellComponent),
    children: [
      { path: "", pathMatch: "full", redirectTo: "dashboard" },
      {
        path: "dashboard",
        data: { roles: allRoles },
        loadComponent: () =>
          import("./features/dashboard/dashboard.component").then(
            (module) => module.DashboardComponent
          )
      },
      {
        path: "analytics",
        data: { roles: allRoles },
        loadComponent: () =>
          import("./features/analytics/analytics.component").then(
            (module) => module.AnalyticsComponent
          )
      },
      {
        path: "ac-report",
        data: { roles: allRoles, title: "AC Report", frame: "AC Report" },
        loadComponent: () =>
          import("./features/placeholder/placeholder.component").then((module) => module.PlaceholderComponent)
      },
      {
        path: "alerts",
        data: { roles: allRoles },
        loadComponent: () =>
          import("./features/alerts/alerts.component").then(
            (module) => module.AlertsComponent
          )
      },
      {
        path: "location",
        data: { roles: adminsAndManagers },
        loadComponent: () =>
          import("./features/location/location.component").then((module) => module.LocationComponent)
      },
      {
        path: "location/:siteId/energy",
        data: { roles: adminsAndManagers },
        loadComponent: () => import("./features/energy/energy.component").then((module) => module.EnergyComponent)
      },
      {
        path: "users",
        data: { roles: admins },
        loadComponent: () =>
          import("./features/users/users.component").then((module) => module.UsersComponent)
      },
      {
        path: "settings/ac",
        data: { roles: admins },
        loadComponent: () =>
          import("./features/ac-list/ac-list.component").then((module) => module.AcListComponent)
      },
      { path: "settings/sites", redirectTo: "location" },
      {
        path: "settings/meters",
        data: { roles: adminsAndManagers, title: "Meters", frame: "Settings / Meters" },
        loadComponent: () =>
          import("./features/meters/meters.component").then(
            (module) => module.MetersComponent
          )
      },
      {
        path: "testing",
        data: { roles: ["platform_admin"] satisfies readonly UserRole[] },
        loadComponent: () =>
          import("./features/testing/testing.component").then((module) => module.TestingComponent)
      },
      { path: "**", redirectTo: "dashboard" }
    ]
  }
];
