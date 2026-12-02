import { Component } from "@angular/core";
import { discardPeriodicTasks, fakeAsync, flushMicrotasks, TestBed, tick } from "@angular/core/testing";
import { provideAnimations } from "@angular/platform-browser/animations";
import { provideRouter, Router } from "@angular/router";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { MockEnergyDataService } from "../../core/data/mock-energy-data.service";
import { PageDetailService } from "./page-detail.service";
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

  it("gives site managers the location page, but not settings, users or testing (settings is the AC list, for administrators)", () => {
    const navigation = navigationFor("site_manager");
    expect(navigation).toContain("Location");
    expect(navigation).not.toContain("Settings");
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
        provideRouter([{ path: "alerts", children: [] }, { path: "settings/ac", children: [] }, { path: "settings/meters", children: [] }]),
        provideAnimations(),
        { provide: ENERGY_DATA, useClass: MockEnergyDataService }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("disables the screens that are not in the proposal (Dashboard, Users) and links the others", () => {
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const disabled = Array.from(root.querySelectorAll<HTMLElement>("nav [aria-disabled='true']"));
    expect(disabled.map((item) => item.textContent?.trim())).toEqual(["Dashboard", "Users"]);
    expect(disabled.every((item) => item.getAttribute("href") === null)).toBeTrue();
    const enabled = Array.from(root.querySelectorAll<HTMLAnchorElement>("nav a[href]"));
    expect(enabled.map((item) => item.getAttribute("href"))).toEqual([
      "/location",
      "/analytics",
      "/alerts",
      "/settings/ac",
      "/testing"
    ]);
  });

  it("opens the AC list from Settings, the Settings screen of the design", () => {
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const settings = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>("nav a.nav-link")).find((link) => link.textContent?.trim() === "Settings");
    expect(settings?.getAttribute("href")).toBe("/settings/ac");
    // AC list and Meters are the tabs of the Settings pages; the left panel has one Settings item.
    expect((fixture.nativeElement as HTMLElement).querySelector("nav .nav-sublink")).toBeNull();
  });

  it("keeps the single Settings item highlighted on the AC list and on Meters", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const settings = () =>
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>("nav a.nav-link")).find((link) => link.textContent?.trim() === "Settings");
    for (const url of ["/settings/ac", "/settings/meters"]) {
      void TestBed.inject(Router).navigateByUrl(url);
      tick();
      fixture.detectChanges();
      expect(settings()?.classList).withContext(url).toContain("nav-group-active");
    }
  }));

  it("shows the chat button beside the bell, as in the design", () => {
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const chat = root.querySelector<HTMLButtonElement>(".topbar-actions .chat-button");
    expect(chat).not.toBeNull();
    expect(chat?.getAttribute("aria-label")).toBe("Messages (not available yet)");
    expect(chat?.nextElementSibling?.classList.contains("notification-menu")).toBeTrue();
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

  it("does not load the notification feed: no alert count on the menu and no count on the bell", fakeAsync(() => {
    const port = TestBed.inject(ENERGY_DATA);
    const feed = spyOn(port, "getNotifications").and.callThrough();
    TestBed.inject(AuthService).loginAs("platform_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    tick(300);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(feed).not.toHaveBeenCalled();
    expect(root.querySelector("nav .nav-count")).toBeNull();
    expect(root.querySelector(".notification-count")).toBeNull();
  }));

  it("tells the user in the bell panel that notifications are not available", fakeAsync(() => {
    TestBed.inject(AuthService).loginAs("viewer");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    root.querySelector<HTMLButtonElement>(".notification-trigger")?.click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(root.querySelector(".notification-state")?.textContent).toContain("Notifications are not available yet");
    expect(root.querySelectorAll(".notification-item")).toHaveSize(0);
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

  it("closes the notification panel after its View all alerts link is clicked", fakeAsync(() => {
    const { fixture, root } = openNotificationPanel();
    expect(panelVisible(root)).toBeTrue();
    root.querySelector<HTMLAnchorElement>(".notification-panel a[href='/alerts']")?.click();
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

describe("ShellComponent page heading for one AC's report", () => {
  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("titles /location/<site>/report/<id> as Report Page, as in the design", fakeAsync(() => {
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
    void TestBed.inject(Router).navigateByUrl("/location/site-001/report/ac-GWY00013-NODE00021-1?x=1");
    tick();
    fixture.detectChanges();
    expect(fixture.componentInstance.heading()).toEqual({ title: "Report Page", subtitle: "Location > REPORT PAGE" });
  }));
});

describe("ShellComponent Location pages", () => {
  @Component({ standalone: true, template: "" })
  class Blank {}

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  function open(url: string) {
    TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [provideRouter([{ path: "**", component: Blank }]), provideAnimations(), { provide: ENERGY_DATA, useClass: MockEnergyDataService }]
    });
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    void TestBed.inject(Router).navigateByUrl(url);
    return fixture;
  }

  it("titles a site's page Location with a Location > SITE breadcrumb", fakeAsync(() => {
    const fixture = open("/location/site-001");
    tick();
    expect(fixture.componentInstance.heading()).toEqual({ title: "Location", subtitle: "Location > SITE" });
    discardPeriodicTasks();
  }));

  it("shows the site's name in the breadcrumb of its page and of its energy page once the page has set it", fakeAsync(() => {
    const fixture = open("/location/site-001");
    tick();
    TestBed.inject(PageDetailService).siteName.set("Poonam");
    expect(fixture.componentInstance.subtitle()).toBe("Location > POONAM");
    void TestBed.inject(Router).navigateByUrl("/location/site-001/energy");
    tick();
    expect(fixture.componentInstance.subtitle()).toBe("POONAM > ENERGY CONSUMPTION (KWH)");
    void TestBed.inject(Router).navigateByUrl("/analytics");
    tick();
    expect(fixture.componentInstance.subtitle()).toBe("Dashboard > ANALYTICAL REPORT");
    discardPeriodicTasks();
  }));

  it("keeps the Location menu item highlighted on a site, its energy page and its AC report", fakeAsync(() => {
    for (const url of ["/location/site-001", "/location/site-001/energy", "/location/site-001/report/ac-1"]) {
      TestBed.resetTestingModule();
      const fixture = open(url);
      tick();
      fixture.detectChanges();
      const link = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll("nav a.nav-link")).find((item) => item.textContent?.trim() === "Location");
      expect(link?.classList).withContext(url).toContain("nav-group-active");
      discardPeriodicTasks();
    }
  }));

  it("shows the live Date/Time block on Location, a site and its energy page only", fakeAsync(() => {
    const expectations: ReadonlyArray<readonly [string, boolean]> = [
      ["/location", true],
      ["/location/site-001", true],
      ["/location/site-001/energy", true],
      ["/location/site-001/report/ac-1", false],
      ["/analytics", false]
    ];
    for (const [url, shown] of expectations) {
      TestBed.resetTestingModule();
      const fixture = open(url);
      tick();
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector("app-live-clock") !== null).withContext(url).toBe(shown);
      discardPeriodicTasks();
    }
  }));
});

describe("ShellComponent Settings pages", () => {
  @Component({ standalone: true, template: "" })
  class Blank {}

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  function open(url: string) {
    TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [provideRouter([{ path: "**", component: Blank }]), provideAnimations(), { provide: ENERGY_DATA, useClass: MockEnergyDataService }]
    });
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    void TestBed.inject(Router).navigateByUrl(url);
    return fixture;
  }

  it("titles the Add page 'Add New Ac Unit' with the AC > ADD NEW breadcrumb", fakeAsync(() => {
    const fixture = open("/settings/ac/new");
    tick();
    expect(fixture.componentInstance.heading()).toEqual({ title: "Add New Ac Unit", subtitle: "AC > ADD NEW" });
  }));

  it("titles an AC's details page AC Details with the AC > DETAILS breadcrumb, and keeps Settings highlighted", fakeAsync(() => {
    const fixture = open("/settings/ac/ac-GWY00013-NODE00021-1");
    tick();
    fixture.detectChanges();
    expect(fixture.componentInstance.heading()).toEqual({ title: "AC Details", subtitle: "AC > DETAILS" });
    const link = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll("nav a.nav-link")).find((item) => item.textContent?.trim() === "Settings");
    expect(link?.classList).toContain("nav-group-active");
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
