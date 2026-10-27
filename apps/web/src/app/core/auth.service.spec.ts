import { AuthService } from "./auth.service";
import { MockEnergyDataService } from "./data/mock-energy-data.service";
import { firstValueFrom } from "rxjs";
import { toDataScope } from "./models";

describe("AuthService", () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it("stores only the mock access token for this browser session and restores its claims", () => {
    const auth = new AuthService();
    const claims = auth.loginAs("site_manager");

    expect(sessionStorage.getItem("energy-monitor-demo-token")).toContain("demo.");
    expect(claims.role).toBe("site_manager");
    expect(claims.tenantId).toBe("tenant-northstar");
    expect(new AuthService().claims()).toEqual(claims);
  });

  it("keeps the role and site allow-list together as the active data scope", () => {
    const auth = new AuthService();
    const claims = auth.loginAs("viewer");

    expect(toDataScope(claims)).toEqual({
      tenantId: "tenant-northstar",
      role: "viewer",
      siteIds: ["site-pune"]
    });
  });

  it("returns only site-visible sample meters for each mock role", async () => {
    const auth = new AuthService();
    const data = new MockEnergyDataService();
    const viewerMeters = await firstValueFrom(
      data.getMeters(toDataScope(auth.loginAs("viewer")))
    );
    const companyMeters = await firstValueFrom(
      data.getMeters(toDataScope(auth.loginAs("company_admin")))
    );
    const platformMeters = await firstValueFrom(
      data.getMeters(toDataScope(auth.loginAs("platform_admin")))
    );

    expect(viewerMeters.every((meter) => meter.siteId === "site-pune")).toBeTrue();
    expect(companyMeters.some((meter) => meter.siteId === "site-mumbai")).toBeTrue();
    expect(companyMeters.some((meter) => meter.siteId === "site-bengaluru")).toBeFalse();
    expect(platformMeters.some((meter) => meter.siteId === "site-bengaluru")).toBeTrue();
  });
});
