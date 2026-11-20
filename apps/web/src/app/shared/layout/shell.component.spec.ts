import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { provideAnimations } from "@angular/platform-browser/animations";
import { provideRouter } from "@angular/router";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { MockEnergyDataService } from "../../core/data/mock-energy-data.service";
import { ShellComponent } from "./shell.component";

type DemoRole = "platform_admin" | "company_admin" | "site_manager" | "viewer";

describe("ShellComponent role navigation", () => {
  beforeEach(async () => {
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [
        provideRouter([]),
        provideAnimations(),
        { provide: ENERGY_DATA, useClass: MockEnergyDataService }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  function navigationFor(role: DemoRole): readonly string[] {
    TestBed.inject(AuthService).loginAs(role);
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    return fixture.componentInstance.visibleNavigation().map((item) => item.label);
  }

  it("shows viewers only the dashboard, analytics and alerts", () => {
    expect(navigationFor("viewer")).toEqual(["Dashboard", "Analytics", "Alerts"]);
  });

  it("gives site managers location and settings, but not users or testing", () => {
    const navigation = navigationFor("site_manager");
    expect(navigation).toContain("Location");
    expect(navigation).toContain("Settings");
    expect(navigation).not.toContain("Users");
    expect(navigation).not.toContain("Testing");
  });

  it("limits a company administrator to their workspace and hides platform testing", () => {
    const navigation = navigationFor("company_admin");
    expect(navigation).toContain("Users");
    expect(navigation).toContain("Settings");
    expect(navigation).not.toContain("Testing");
  });

  it("lists the platform administrator's tools in the design order", () => {
    expect(navigationFor("platform_admin")).toEqual([
      "Dashboard",
      "Location",
      "Analytics",
      "Alerts",
      "Users",
      "Settings",
      "Testing"
    ]);
  });
});

describe("ShellComponent blocked screens and header", () => {
  beforeEach(async () => {
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [
        provideRouter([]),
        provideAnimations(),
        { provide: ENERGY_DATA, useClass: MockEnergyDataService }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("renders screens outside the dashboard, analytics and alerts as disabled", () => {
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const disabled = Array.from(root.querySelectorAll<HTMLElement>("nav [aria-disabled='true']"));
    expect(disabled.map((item) => item.textContent?.trim())).toEqual([
      "Location",
      "Users",
      "Settings",
      "Testing"
    ]);
    expect(disabled.every((item) => !item.hasAttribute("href"))).toBeTrue();
    const enabled = Array.from(root.querySelectorAll<HTMLAnchorElement>("nav a[href]"));
    expect(enabled.map((item) => item.getAttribute("href"))).toEqual([
      "/dashboard",
      "/analytics",
      "/alerts"
    ]);
  });

  it("shows the open alert count on the Alerts item", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    tick(300);
    fixture.detectChanges();
    const badge = fixture.nativeElement.querySelector("nav .nav-count") as HTMLElement | null;
    expect(badge?.textContent?.trim()).toBe("03");
  }));

  it("shows the signed-in user and a log out button", () => {
    TestBed.inject(AuthService).loginAs("viewer");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector(".sidebar-user")?.textContent).toContain("Ananya Iyer");
    const logout = Array.from(root.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Log out"
    );
    expect(logout).toBeDefined();
  });

  it("shows the Unimation Robotics logo image in the sidebar brand link", () => {
    TestBed.inject(AuthService).loginAs("viewer");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const logo = (fixture.nativeElement as HTMLElement).querySelector<HTMLImageElement>(
      ".sidebar .brand img.brand-logo"
    );
    expect(logo).not.toBeNull();
    expect(logo?.getAttribute("src")).toBe("assets/logo.png");
    expect(logo?.getAttribute("alt")).toBe("Unimation Robotics");
  });
});
