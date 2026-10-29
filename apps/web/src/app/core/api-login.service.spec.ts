import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { environment } from "../../environments/environment";
import { ApiLoginService } from "./api-login.service";
import { AuthService } from "./auth.service";

describe("ApiLoginService", () => {
  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  });
  afterEach(() => sessionStorage.clear());

  it("logs in through the API and keeps the signed token and its claims", () => {
    const login = TestBed.inject(ApiLoginService);
    const auth = TestBed.inject(AuthService);
    const http = TestBed.inject(HttpTestingController);
    const user = {
      sub: "dev-company",
      name: "Meera Patel",
      email: "company@example.test",
      tenantId: "tenant-001",
      role: "company_admin",
      siteIds: ["site-001", "site-002"]
    };

    let role = "";
    login.login("company_admin").subscribe((claims) => (role = claims.role));
    const request = http.expectOne(`${environment.apiBaseUrl}/auth/dev-login`);
    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({ role: "company_admin" });
    request.flush({ token: "signed.jwt.value", user });

    expect(role).toBe("company_admin");
    expect(auth.token()).toBe("signed.jwt.value");
    expect(auth.claims()?.tenantId).toBe("tenant-001");
    http.verify();
  });

  it("keeps a restored signed token readable after a reload", () => {
    const auth = TestBed.inject(AuthService);
    const payload = btoa(JSON.stringify({
      sub: "dev-viewer", name: "Ananya Iyer", email: "viewer@example.test",
      tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"]
    })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    auth.startSession(`header.${payload}.signature`, {
      sub: "dev-viewer", name: "Ananya Iyer", email: "viewer@example.test",
      tenantId: "tenant-001", role: "viewer", siteIds: ["site-001"]
    });
    const restored = new AuthService();
    expect(restored.claims()?.role).toBe("viewer");
  });
});
