import type { Route } from "@angular/router";
import { routes } from "./app.routes";

function childRoute(path: string): Route | undefined {
  const shell = routes.find((route) => route.path === "");
  return shell?.children?.find((child) => child.path === path);
}

describe("app routes", () => {
  const screens: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["location", ["platform_admin", "company_admin", "site_manager"]],
    ["location/:siteId/energy", ["platform_admin", "company_admin", "site_manager"]],
    ["users", ["platform_admin", "company_admin"]],
    ["settings/meters", ["platform_admin", "company_admin", "site_manager"]],
    ["settings/ac", ["platform_admin", "company_admin"]],
    ["testing", ["platform_admin"]]
  ];

  for (const [path, roles] of screens) {
    it(`opens /${path} for ${roles.join(", ")} only`, () => {
      const route = childRoute(path);
      expect(route).withContext(`route ${path}`).toBeDefined();
      expect(route?.data?.["roles"]).toEqual(roles);
    });
  }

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
});
