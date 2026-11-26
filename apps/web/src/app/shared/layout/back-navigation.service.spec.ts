import { Location } from "@angular/common";
import { provideLocationMocks } from "@angular/common/testing";
import { Component } from "@angular/core";
import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { BackNavigationService } from "./back-navigation.service";

@Component({ standalone: true, template: "" })
class Blank {}

describe("BackNavigationService", () => {
  let back: jasmine.Spy;
  let router: Router;
  let service: BackNavigationService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: "**", component: Blank }]), provideLocationMocks()] });
    back = spyOn(TestBed.inject(Location), "back");
    router = TestBed.inject(Router);
    service = TestBed.inject(BackNavigationService);
  });

  afterEach(() => TestBed.resetTestingModule());

  it("goes back in the browser history when the user came from another page of the app", fakeAsync(() => {
    void router.navigateByUrl("/location");
    tick();
    void router.navigateByUrl("/location/site-1/energy");
    tick();
    const navigate = spyOn(router, "navigate");
    service.back(["/location", "site-1"]);
    expect(back).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  }));

  it("uses the fallback page when the page was opened directly (nothing to go back to)", fakeAsync(() => {
    void router.navigateByUrl("/location/site-1/energy");
    tick();
    const navigate = spyOn(router, "navigate").and.resolveTo(true);
    service.back(["/location", "site-1"]);
    expect(navigate).toHaveBeenCalledWith(["/location", "site-1"]);
    expect(back).not.toHaveBeenCalled();
  }));
});
