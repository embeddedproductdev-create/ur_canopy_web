import { Component } from "@angular/core";
import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { SettingsTabsComponent } from "./settings-tabs.component";

@Component({ standalone: true, template: "" })
class EmptyPage {}

describe("SettingsTabsComponent", () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [SettingsTabsComponent],
      providers: [
        provideRouter([
          { path: "settings/ac", component: EmptyPage },
          { path: "settings/meters", component: EmptyPage }
        ])
      ]
    });
  });

  afterEach(() => TestBed.resetTestingModule());

  const tabs = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLAnchorElement>("nav.settings-tabs a"));

  it("links the two Settings pages, AC list and Meters", () => {
    const fixture = TestBed.createComponent(SettingsTabsComponent);
    fixture.detectChanges();
    const links = tabs(fixture.nativeElement);
    expect(links.map((link) => link.textContent?.trim())).toEqual(["AC list", "Meters"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/settings/ac", "/settings/meters"]);
    expect((fixture.nativeElement as HTMLElement).querySelector("nav.settings-tabs")?.getAttribute("aria-label")).toBe("Settings pages");
  });

  it("marks the tab of the page that is open", fakeAsync(() => {
    const fixture = TestBed.createComponent(SettingsTabsComponent);
    fixture.detectChanges();
    void TestBed.inject(Router).navigateByUrl("/settings/meters");
    tick();
    fixture.detectChanges();
    const [acList, meters] = tabs(fixture.nativeElement);
    expect(meters?.classList).toContain("active");
    expect(meters?.getAttribute("aria-current")).toBe("page");
    expect(acList?.classList).not.toContain("active");
    expect(acList?.getAttribute("aria-current")).toBeNull();
  }));
});
