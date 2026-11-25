import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { Observable, of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { Site, SiteInput } from "../../core/models";
import { SiteFormDialogComponent } from "./site-form-dialog.component";

const OFFICE: Site = {
  id: "site-001",
  tenantId: "t1",
  name: "Sample Office",
  state: "Maharashtra",
  city: "Pune",
  zone: "West",
  address: "Hinjewadi Phase 1, Pune",
  lat: 18.59,
  lng: 73.73
};

@Component({
  standalone: true,
  imports: [SiteFormDialogComponent],
  template: `<app-site-form-dialog [site]="site" (saved)="saved.push($event)" (closed)="closes = closes + 1" />`
})
class Host {
  site: Site | null = null;
  saved: Site[] = [];
  closes = 0;
}

class FakePort {
  calls: Array<{ input: SiteInput; siteId: string | undefined }> = [];
  saveError: Error | null = null;
  saveSite = (_scope: unknown, input: SiteInput, siteId?: string): Observable<Site> => {
    this.calls.push({ input, siteId });
    return this.saveError ? throwError(() => this.saveError) : of({ ...OFFICE, ...input, id: siteId ?? "site-new" });
  };
}

describe("SiteFormDialogComponent", () => {
  let port: FakePort;

  function render(site: Site | null = null) {
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [{ provide: ENERGY_DATA, useValue: port as unknown as EnergyDataPort }]
    });
    TestBed.inject(AuthService).loginAs("company_admin");
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.site = site;
    fixture.detectChanges();
    return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
  }

  function type(root: HTMLElement, control: string, value: string) {
    const element = root.querySelector<HTMLInputElement>(`[formControlName="${control}"]`)!;
    element.value = value;
    element.dispatchEvent(new Event("input"));
  }
  const submit = (fixture: { detectChanges(): void }, root: HTMLElement) => {
    root.querySelector<HTMLElement>("button[type='submit']")!.click();
    fixture.detectChanges();
  };
  function fillValid(root: HTMLElement) {
    type(root, "name", "Goa Depot");
    type(root, "state", "Goa");
    type(root, "city", "Panaji");
    type(root, "zone", "West");
    type(root, "address", "MG Road, Panaji, Goa");
  }

  beforeEach(() => {
    port = new FakePort();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it("opens as an Add site popup with an empty form and the asterisk beside each label", () => {
    const { root } = render();
    expect(root.querySelector("[role='dialog'] h2")?.textContent).toContain("Add site");
    expect(root.querySelector<HTMLInputElement>("[formControlName='name']")?.value).toBe("");
    const labels = Array.from(root.querySelectorAll(".site-form .field-label"));
    expect(labels).toHaveSize(5);
    for (const label of labels) {
      expect(label.querySelector(".required")).not.toBeNull();
      expect(getComputedStyle(label).flexDirection).toBe("row");
    }
  });

  it("requires name, state, city, zone and address", () => {
    for (const field of ["name", "state", "city", "zone", "address"]) {
      TestBed.resetTestingModule();
      port = new FakePort();
      const { fixture, root } = render();
      fillValid(root);
      type(root, field, "");
      fixture.detectChanges();
      submit(fixture, root);
      expect(port.calls).withContext(field).toHaveSize(0);
      expect(root.querySelector(".form-error")?.textContent).withContext(field).toContain("Check the highlighted fields");
    }
  });

  it("needs latitude and longitude together or not at all", () => {
    const { fixture, root } = render();
    fillValid(root);
    type(root, "lat", "15.49");
    fixture.detectChanges();
    submit(fixture, root);
    expect(port.calls).toHaveSize(0);
    expect(root.querySelector(".form-error")?.textContent).toContain("both latitude and longitude");
  });

  it("previews the typed address on the map when asked", () => {
    const { fixture, root } = render();
    expect(root.querySelector(".site-form iframe")).toBeNull();
    type(root, "address", "MG Road, Panaji, Goa");
    root.querySelector<HTMLElement>(".show-on-map")!.click();
    fixture.detectChanges();
    expect(decodeURIComponent(root.querySelector<HTMLIFrameElement>(".site-form iframe")?.getAttribute("src") ?? "")).toContain("MG Road, Panaji, Goa");
  });

  it("saves a new site, tells the page and closes", () => {
    const { fixture, host, root } = render();
    fillValid(root);
    fixture.detectChanges();
    submit(fixture, root);
    expect(port.calls).toEqual([
      {
        siteId: undefined,
        input: { name: "Goa Depot", state: "Goa", city: "Panaji", zone: "West", address: "MG Road, Panaji, Goa", lat: null, lng: null }
      }
    ]);
    expect(host.saved.map((site) => site.name)).toEqual(["Goa Depot"]);
    expect(host.closes).toBe(1);
  });

  it("opens as an Edit site popup filled in, and saves under the site's id", () => {
    const { fixture, host, root } = render(OFFICE);
    expect(root.querySelector("[role='dialog'] h2")?.textContent).toContain("Edit site");
    expect(root.querySelector<HTMLInputElement>("[formControlName='address']")?.value).toBe("Hinjewadi Phase 1, Pune");
    expect(root.querySelector<HTMLInputElement>("[formControlName='lat']")?.value).toBe("18.59");
    expect(root.querySelector(".site-form iframe")).not.toBeNull();
    type(root, "name", "Pune HQ");
    fixture.detectChanges();
    submit(fixture, root);
    expect(port.calls[0]?.siteId).toBe("site-001");
    expect(port.calls[0]?.input).toEqual(jasmine.objectContaining({ name: "Pune HQ", lat: 18.59, lng: 73.73 }));
    expect(host.saved[0]?.id).toBe("site-001");
  });

  it("stays open and shows the API's message when saving fails", () => {
    port.saveError = new Error("A site with this id already exists.");
    const { fixture, host, root } = render();
    fillValid(root);
    fixture.detectChanges();
    submit(fixture, root);
    expect(root.querySelector("[role='dialog']")).not.toBeNull();
    expect(root.querySelector(".form-error")?.textContent).toContain("already exists");
    expect(host.closes).toBe(0);
  });

  it("closes without saving from Cancel", () => {
    const { host, root } = render();
    root.querySelector<HTMLElement>(".cancel-site")!.click();
    expect(host.closes).toBe(1);
    expect(port.calls).toHaveSize(0);
  });
});
