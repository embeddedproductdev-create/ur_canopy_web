import type { Route } from "@angular/router";
import { routes } from "./app.routes";

function childRoute(path: string): Route | undefined {
  const shell = routes.find((route) => route.path === "");
  return shell?.children?.find((child) => child.path === path);
}

describe("app routes", () => {
  const screens: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["location", ["platform_admin", "company_admin", "site_manager"]],
    ["location/:siteId", ["platform_admin", "company_admin", "site_manager"]],
    ["location/:siteId/report/:acId", ["platform_admin", "company_admin", "site_manager"]],
    ["location/:siteId/energy", ["platform_admin", "company_admin", "site_manager"]],
    ["settings/meters", ["platform_admin", "company_admin"]],
    ["settings/ac", ["platform_admin", "company_admin"]],
    ["settings/ac/new", ["platform_admin", "company_admin"]],
    ["settings/ac/:acId", ["platform_admin", "company_admin"]],
    ["testing", ["platform_admin"]]
  ];

  for (const [path, roles] of screens) {
    it(`opens /${path} for ${roles.join(", ")} only`, () => {
      const route = childRoute(path);
      expect(route).withContext(`route ${path}`).toBeDefined();
      expect(route?.data?.["roles"]).toEqual(roles);
    });
  }

  it("disables the screens that are not in the proposal: Dashboard and Users go to Analytics, which is also the landing page", () => {
    const shell = routes.find((route) => route.path === "");
    expect(shell?.children?.find((child) => child.path === "" && child.pathMatch === "full")?.redirectTo).toBe("analytics");
    for (const path of ["dashboard", "users", "**"]) {
      const route = childRoute(path);
      expect(route?.redirectTo).withContext(path).toBe("analytics");
      expect(route?.loadComponent).withContext(path).toBeUndefined();
    }
  });

  it("sends the old /settings/sites address to Location, where sites are managed now", () => {
    const route = childRoute("settings/sites");
    expect(route?.redirectTo).toBe("location");
    expect(route?.loadComponent).toBeUndefined();
  });

  it("no longer shows the 'feature preview' placeholder for the enabled menu items", async () => {
    const { PlaceholderComponent } = await import("./features/placeholder/placeholder.component");
    for (const [path] of screens) {
      const loaded = await (childRoute(path)?.loadComponent as (() => Promise<unknown>) | undefined)?.();
      expect(loaded).withContext(`route ${path}`).toBeDefined();
      expect(loaded).withContext(`route ${path}`).not.toBe(PlaceholderComponent);
    }
  });

  it("opens one AC's report under its location, and sends the old ac-report addresses to Location", () => {
    expect(childRoute("location/:siteId/report/:acId")?.loadComponent).toBeDefined();
    expect(childRoute("ac-report")?.redirectTo).toBe("location");
    expect(childRoute("ac-report/:acId")).toBeUndefined();
  });
});
