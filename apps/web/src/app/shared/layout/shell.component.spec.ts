import { Component } from "@angular/core";
import { fakeAsync, flushMicrotasks, TestBed, tick } from "@angular/core/testing";
import { provideAnimations } from "@angular/platform-browser/animations";
import { provideRouter, Router } from "@angular/router";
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
        provideRouter([{ path: "alerts", children: [] }]),
        provideAnimations(),
        { provide: ENERGY_DATA, useClass: MockEnergyDataService }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("enables every menu item for the platform administrator, with Settings sub-links", () => {
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll("nav [aria-disabled='true']")).toHaveSize(0);
    const enabled = Array.from(root.querySelectorAll<HTMLAnchorElement>("nav a[href]"));
    expect(enabled.map((item) => item.getAttribute("href"))).toEqual([
      "/dashboard",
      "/location",
      "/analytics",
      "/alerts",
      "/users",
      "/settings/meters",
      "/settings/meters",
      "/settings/ac",
      "/testing"
    ]);
  });

  it("no longer lists Sites in Settings, because sites are managed on Location", () => {
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const hrefs = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>("nav a[href]")
    ).map((item) => item.getAttribute("href"));
    expect(hrefs).not.toContain("/settings/sites");
  });

  it("does not offer the AC list sub-link to a site manager", () => {
    TestBed.inject(AuthService).loginAs("site_manager");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const hrefs = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>("nav a[href]")
    ).map((item) => item.getAttribute("href"));
    expect(hrefs).toContain("/settings/meters");
    expect(hrefs).not.toContain("/settings/ac");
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

  it("shows live open-alert notifications with links to their alert rows", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("viewer");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    tick(200);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    root.querySelector<HTMLButtonElement>(".notification-trigger")?.click();
    flushMicrotasks();
    fixture.detectChanges();
    const badge = root.querySelector(".notification-count");
    expect(badge?.textContent?.trim()).toBe("1");
    const items = Array.from(root.querySelectorAll<HTMLAnchorElement>(".notification-item"));
    expect(items).toHaveSize(1);
    expect(items[0]?.getAttribute("href")).toBe("/alerts?alertId=ALT-1048");
    expect(items[0]?.textContent).toContain("AHU-03");
  }));

  function openNotificationPanel(role: DemoRole = "viewer") {
    TestBed.inject(AuthService).loginAs(role);
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    tick(200);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    root.querySelector<HTMLButtonElement>(".notification-trigger")?.click();
    flushMicrotasks();
    fixture.detectChanges();
    return { fixture, root };
  }

  function panelVisible(root: HTMLElement): boolean {
    const panel = root.querySelector<HTMLElement>(".notification-panel");
    return panel !== null && getComputedStyle(panel).display !== "none";
  }

  it("keeps the notification panel hidden until the bell is clicked", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("viewer");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    tick(200);
    fixture.detectChanges();
    expect(panelVisible(fixture.nativeElement)).toBeFalse();
  }));

  it("closes the notification panel after a notification is clicked", fakeAsync(() => {
    const { fixture, root } = openNotificationPanel();
    expect(panelVisible(root)).toBeTrue();
    root.querySelector<HTMLAnchorElement>(".notification-item")?.click();
    tick();
    fixture.detectChanges();
    expect(panelVisible(root)).toBeFalse();
  }));

  it("closes the notification panel when Escape is pressed", fakeAsync(() => {
    const { fixture, root } = openNotificationPanel();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    tick();
    fixture.detectChanges();
    expect(panelVisible(root)).toBeFalse();
  }));

  it("closes the notification panel after navigating to another page", fakeAsync(() => {
    const { fixture, root } = openNotificationPanel();
    void TestBed.inject(Router).navigateByUrl("/alerts");
    tick();
    fixture.detectChanges();
    expect(panelVisible(root)).toBeFalse();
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

@Component({ standalone: true, template: "" })
class BlankPage {}

describe("ShellComponent page heading for a site's energy page", () => {
  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("titles /location/<site>/energy as Energy Consumption (kWh)", fakeAsync(() => {
    TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [
        provideRouter([{ path: "**", component: BlankPage }]),
        provideAnimations(),
        { provide: ENERGY_DATA, useClass: MockEnergyDataService }
      ]
    });
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    void TestBed.inject(Router).navigateByUrl("/location/site-001/energy?period=1w");
    tick();
    fixture.detectChanges();
    expect(fixture.componentInstance.heading()).toEqual({
      title: "Energy Consumption (kWh)",
      subtitle: "Location > ENERGY CONSUMPTION (KWH)"
    });
  }));
});

describe("ShellComponent collapsible sidebar", () => {
  const STORAGE_KEY = "unimation.sidebar.collapsed";

  beforeEach(async () => {
    sessionStorage.clear();
    localStorage.removeItem(STORAGE_KEY);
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
    localStorage.removeItem(STORAGE_KEY);
    TestBed.resetTestingModule();
  });

  function create(role: DemoRole = "platform_admin") {
    TestBed.inject(AuthService).loginAs(role);
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const toggle = root.querySelector<HTMLButtonElement>(".sidebar-toggle");
    return { fixture, root, toggle };
  }

  function labelsVisible(root: HTMLElement): boolean {
    const labels = Array.from(root.querySelectorAll<HTMLElement>("nav .nav-label"));
    return labels.length > 0 && labels.every((label) => getComputedStyle(label).display !== "none");
  }

  it("starts expanded with labels and an accessible toggle", () => {
    const { root, toggle } = create();
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector(".app-shell")?.classList.contains("sidebar-collapsed")).toBeFalse();
    expect(labelsVisible(root)).toBeTrue();
  });

  it("collapses to icons only and keeps an accessible name on every link", () => {
    const { fixture, root, toggle } = create();
    toggle?.click();
    fixture.detectChanges();
    expect(root.querySelector(".app-shell")?.classList.contains("sidebar-collapsed")).toBeTrue();
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(labelsVisible(root)).toBeFalse();
    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>("nav a[href]"));
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((link) => (link.getAttribute("aria-label") ?? "").length > 0)).toBeTrue();
    expect(links.every((link) => (link.getAttribute("title") ?? "").length > 0)).toBeTrue();
  });

  it("hides the Settings sub-links while collapsed", () => {
    const { fixture, root, toggle } = create();
    expect(root.querySelector("nav a[href='/settings/ac']")).not.toBeNull();
    toggle?.click();
    fixture.detectChanges();
    expect(root.querySelector("nav a[href='/settings/ac']")).toBeNull();
  });

  it("narrows the sidebar and moves the main area with it", () => {
    const { fixture, root, toggle } = create();
    const sidebar = root.querySelector<HTMLElement>(".sidebar")!;
    const main = root.querySelector<HTMLElement>(".main-shell")!;
    const expandedWidth = sidebar.getBoundingClientRect().width;
    toggle?.click();
    fixture.detectChanges();
    const collapsedWidth = sidebar.getBoundingClientRect().width;
    expect(collapsedWidth).toBeLessThan(expandedWidth);
    expect(collapsedWidth).toBeLessThanOrEqual(80);
    expect(parseFloat(getComputedStyle(main).marginLeft)).toBe(collapsedWidth);
  });

  it("expands again when the toggle is clicked a second time", () => {
    const { fixture, root, toggle } = create();
    toggle?.click();
    fixture.detectChanges();
    toggle?.click();
    fixture.detectChanges();
    expect(root.querySelector(".app-shell")?.classList.contains("sidebar-collapsed")).toBeFalse();
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(labelsVisible(root)).toBeTrue();
  });

  it("remembers the choice for the next visit", () => {
    const first = create();
    first.toggle?.click();
    first.fixture.detectChanges();
    expect(localStorage.getItem(STORAGE_KEY)).toBe("true");
    first.fixture.destroy();
    const second = create();
    expect(second.root.querySelector(".app-shell")?.classList.contains("sidebar-collapsed")).toBeTrue();
    expect(second.toggle?.getAttribute("aria-expanded")).toBe("false");
  });
});
