import { provideAnimations } from "@angular/platform-browser/animations";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { AuthService } from "../../core/auth.service";
import { ShellComponent } from "./shell.component";

describe("ShellComponent role navigation", () => {
  beforeEach(async () => {
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [provideRouter([]), provideAnimations()]
    }).compileComponents();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  function navigationFor(role: "platform_admin" | "company_admin" | "site_manager" | "viewer"): readonly string[] {
    TestBed.inject(AuthService).loginAs(role);
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    return fixture.componentInstance.visibleNavigation().map((item) => item.label);
  }

  it("shows viewers only monitoring and read-only reporting", () => {
    expect(navigationFor("viewer")).toEqual([
      "Analytical Report",
      "Analytics",
      "AC Report",
      "Alerts"
    ]);
  });

  it("gives site managers meter and location tools, but not company settings", () => {
    const navigation = navigationFor("site_manager");
    expect(navigation).toContain("Meters");
    expect(navigation).toContain("Location");
    expect(navigation).not.toContain("AC list");
    expect(navigation).not.toContain("Testing");
  });

  it("limits a company administrator to their workspace and hides platform testing", () => {
    const navigation = navigationFor("company_admin");
    expect(navigation).toContain("AC list");
    expect(navigation).toContain("Meters");
    expect(navigation).not.toContain("Testing");
  });

  it("shows the platform administrator all tools", () => {
    const navigation = navigationFor("platform_admin");
    expect(navigation).toContain("Testing");
    expect(navigation).toHaveSize(8);
  });
});
