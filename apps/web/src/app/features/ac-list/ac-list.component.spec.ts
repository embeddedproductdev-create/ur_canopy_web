import { TestBed } from "@angular/core/testing";
import { Observable, of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { AcUnit, AcUnitInput, Site } from "../../core/models";
import { AcListComponent } from "./ac-list.component";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const SITES: readonly Site[] = [
  { id: "site-001", tenantId: "t1", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" },
  { id: "site-002", tenantId: "t1", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" }
];

const NO_DETAILS = {
  make: null,
  type: null,
  tonnage: null,
  deviceType: null,
  hazardMinTemp: null,
  hazardMaxTemp: null,
  tempLock: false,
  filterCleaningDate: null
};

const RECEPTION: AcUnit = {
  id: "ac-GWY00013-NODE00021-1",
  name: "Reception AC",
  siteId: "site-001",
  siteName: "Sample Office",
  gatewaySerial: "GWY00013",
  nodeSerial: "NODE00021",
  slaveAddress: 1,
  location: { label: "Pune Office, ground floor", lat: 18.5204, lng: 73.8567 },
  details: { make: "Samsung", type: "Ductable", tonnage: 1.5, deviceType: "Device 1", hazardMinTemp: 16, hazardMaxTemp: 32, tempLock: true, filterCleaningDate: "2026-11-01" },
  online: true,
  lastSeenAt: minutesAgo(2),
  state: { power: "ON", mode: "COOL", setTemperature: 23, roomTemperature: 23.4, fanSpeed: "AUTO", ambientTemperature: 29 }
};

const ATRIUM: AcUnit = {
  id: "ac-GWY00014-NODE00022-2",
  name: "Atrium AC",
  siteId: "site-002",
  siteName: "Sample Mall",
  gatewaySerial: "GWY00014",
  nodeSerial: "NODE00022",
  slaveAddress: 2,
  location: { label: "Mumbai Mall, atrium", lat: null, lng: null },
  online: false,
  lastSeenAt: null,
  state: null
};

class FakePort {
  units: readonly AcUnit[] = [RECEPTION, ATRIUM];
  loads = 0;
  saved: Array<{ input: AcUnitInput; acId: string | undefined }> = [];
  removed: string[] = [];
  saveError: Error | null = null;
  loadError = false;

  getSites = (): Observable<readonly Site[]> => of(SITES);
  getAcUnits = (): Observable<readonly AcUnit[]> => {
    this.loads += 1;
    return this.loadError ? throwError(() => new Error("offline")) : of(this.units);
  };
  saveAcUnit = (_scope: unknown, input: AcUnitInput, acId?: string): Observable<AcUnit> => {
    this.saved.push({ input, acId });
    return this.saveError ? throwError(() => this.saveError) : of({ ...RECEPTION, name: input.name, id: acId ?? "ac-new" });
  };
  removeAcUnit = (_scope: unknown, acId: string): Observable<void> => {
    this.removed.push(acId);
    return of(undefined);
  };
}

describe("AcListComponent", () => {
  let port: FakePort;

  function render(role: "company_admin" | "viewer" | "site_manager" = "company_admin") {
    TestBed.configureTestingModule({
      imports: [AcListComponent],
      providers: [{ provide: ENERGY_DATA, useValue: port as unknown as EnergyDataPort }]
    });
    TestBed.inject(AuthService).loginAs(role);
    const fixture = TestBed.createComponent(AcListComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  const text = (parent: Element, selector: string) => parent.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim();
  const click = (root: HTMLElement, selector: string) => root.querySelector<HTMLElement>(selector)!.click();
  function type(root: HTMLElement, control: string, value: string) {
    const element = root.querySelector<HTMLInputElement | HTMLSelectElement>(`[formControlName="${control}"]`)!;
    element.value = value;
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input"));
  }
  function fillValidForm(root: HTMLElement) {
    type(root, "name", "Server room AC");
    type(root, "siteId", "site-002");
    type(root, "gatewaySerial", "GWY00014");
    type(root, "nodeSerial", "NODE00099");
    type(root, "slaveAddress", "7");
    type(root, "locationLabel", "Mumbai Mall, server room");
  }

  beforeEach(() => {
    port = new FakePort();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  describe("the list", () => {
    it("shows each unit's site, location, status, power, temperatures and last packet", () => {
      const { root } = render();
      const rows = Array.from(root.querySelectorAll(".ac-row")).map((row) => ({
        name: text(row, ".ac-name"),
        site: text(row, ".ac-site"),
        location: text(row, ".ac-location"),
        status: text(row, ".ac-status"),
        power: text(row, ".ac-power"),
        temps: text(row, ".ac-temps"),
        seen: text(row, ".ac-seen")
      }));
      expect(rows).toEqual([
        {
          name: "Reception AC",
          site: "Sample Office",
          location: "Pune Office, ground floor",
          status: "Online",
          power: "ON · COOL",
          temps: "23 °C set · 23.4 °C room",
          seen: "2 min ago"
        },
        {
          name: "Atrium AC",
          site: "Sample Mall",
          location: "Mumbai Mall, atrium",
          status: "Offline",
          power: "—",
          temps: "—",
          seen: "No packets yet"
        }
      ]);
    });

    it("summarises how many units there are and how many are online", () => {
      expect(text(render().root, ".ac-summary")).toBe("2 units · 1 online");
    });

    it("tells the user there are no units yet", () => {
      port.units = [];
      const { root } = render();
      expect(root.querySelector(".ac-empty")?.textContent).toContain("No AC units yet");
      expect(root.querySelectorAll(".ac-row")).toHaveSize(0);
    });

    it("shows an error with a retry button when the units cannot be loaded", () => {
      port.loadError = true;
      const { fixture, root } = render();
      expect(root.querySelector("[role='alert']")?.textContent).toContain("could not be loaded");
      port.loadError = false;
      click(root, ".retry");
      fixture.detectChanges();
      expect(root.querySelectorAll(".ac-row")).toHaveSize(2);
    });

    it("hides every change control from people who cannot change units", () => {
      for (const role of ["viewer", "site_manager"] as const) {
        TestBed.resetTestingModule();
        const { root } = render(role);
        expect(root.querySelector(".add-ac")).withContext(role).toBeNull();
        expect(root.querySelector(".ac-edit")).withContext(role).toBeNull();
        expect(root.querySelector(".ac-remove")).withContext(role).toBeNull();
        expect(root.querySelectorAll(".ac-row")).withContext(role).toHaveSize(2);
      }
    });
  });

  describe("registering a unit", () => {
    it("opens an empty form with the first site chosen", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      expect(root.querySelector("form.ac-form")).not.toBeNull();
      expect(root.querySelector<HTMLSelectElement>("[formControlName='siteId']")?.value).toBe("site-001");
      expect(root.querySelector<HTMLInputElement>("[formControlName='name']")?.value).toBe("");
    });

    it("does not send anything while required fields are missing, and says what is wrong", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved).toHaveSize(0);
      expect(root.querySelectorAll(".validation-error").length).toBeGreaterThan(0);
      expect(root.querySelector(".form-error")?.textContent).toContain("Check the highlighted fields");
    });

    it("rejects a slave address outside 1 to 247", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      fillValidForm(root);
      type(root, "slaveAddress", "300");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved).toHaveSize(0);
    });

    it("requires every field: each one left empty blocks the save", () => {
      for (const field of ["name", "siteId", "gatewaySerial", "nodeSerial", "slaveAddress", "locationLabel"]) {
        TestBed.resetTestingModule();
        port = new FakePort();
        const { fixture, root } = render();
        click(root, ".add-ac");
        fixture.detectChanges();
        fillValidForm(root);
        type(root, field, "");
        fixture.detectChanges();
        click(root, "button[type='submit']");
        fixture.detectChanges();
        expect(port.saved).withContext(field).toHaveSize(0);
      }
    });

    it("uses text inputs for the names and location, and a number input for the slave address", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      for (const field of ["name", "gatewaySerial", "nodeSerial", "locationLabel"]) {
        expect(root.querySelector<HTMLInputElement>(`[formControlName='${field}']`)?.type).withContext(field).toBe("text");
      }
      expect(root.querySelector<HTMLInputElement>("[formControlName='slaveAddress']")?.type).toBe("number");
      expect(root.querySelector("[formControlName='lat']")).toBeNull();
      expect(root.querySelector("[formControlName='lng']")).toBeNull();
    });

    it("puts the required asterisk beside the label text, not on its own line", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      const labels = Array.from(root.querySelectorAll(".ac-form .field-label"));
      expect(labels).toHaveSize(6);
      for (const label of labels) {
        expect(label.querySelector(".required")).withContext(label.textContent ?? "").not.toBeNull();
        expect(getComputedStyle(label).display).toBe("flex");
        expect(getComputedStyle(label).flexDirection).toBe("row");
      }
    });

    it("previews the typed location on the map when asked", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      expect(root.querySelector(".ac-form iframe")).toBeNull();
      type(root, "locationLabel", "Mumbai Mall, server room");
      click(root, ".show-on-map");
      fixture.detectChanges();
      const src = root.querySelector<HTMLIFrameElement>(".ac-form iframe")?.getAttribute("src") ?? "";
      expect(src).toContain("output=embed");
      expect(decodeURIComponent(src)).toContain("Mumbai Mall, server room");
    });

    it("sends the entered values, then closes the form, reloads the list and confirms", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      fillValidForm(root);
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved).toEqual([
        {
          acId: undefined,
          input: {
            name: "Server room AC",
            siteId: "site-002",
            gatewaySerial: "GWY00014",
            nodeSerial: "NODE00099",
            slaveAddress: 7,
            location: { label: "Mumbai Mall, server room", lat: null, lng: null },
            details: NO_DETAILS
          }
        }
      ]);
      expect(root.querySelector("form.ac-form")).toBeNull();
      expect(port.loads).toBe(2);
      expect(root.querySelector(".ac-message.success")?.textContent).toContain("Server room AC");
    });

    it("offers the make, type, tonnage, device type, hazard temperatures, temp lock and filter cleaning date", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      for (const control of ["make", "acType", "tonnage", "deviceType", "hazardMinTemp", "hazardMaxTemp", "tempLock", "filterCleaningDate"]) {
        expect(root.querySelector(`[formControlName='${control}']`)).withContext(control).not.toBeNull();
      }
      expect(Array.from(root.querySelectorAll<HTMLOptionElement>("[formControlName='acType'] option")).map((option) => option.value)).toEqual([
        "",
        "Split",
        "Window",
        "Ductable",
        "Cassette",
        "VRF"
      ]);
      expect(root.querySelector<HTMLInputElement>("[formControlName='tonnage']")?.type).toBe("number");
      expect(root.querySelector<HTMLInputElement>("[formControlName='filterCleaningDate']")?.type).toBe("date");
      expect(root.querySelector<HTMLInputElement>("[formControlName='tempLock']")?.type).toBe("checkbox");
    });

    it("leaves the details optional: a unit can be registered without any of them", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      fillValidForm(root);
      fixture.detectChanges();
      click(root, "button[type='submit']");
      expect(port.saved[0]?.input.details).toEqual(NO_DETAILS);
    });

    it("sends the details that were entered", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      fillValidForm(root);
      type(root, "make", "Daikin");
      type(root, "acType", "Split");
      type(root, "tonnage", "2");
      type(root, "deviceType", "Device 2");
      type(root, "hazardMinTemp", "18");
      type(root, "hazardMaxTemp", "30");
      type(root, "filterCleaningDate", "2026-11-10");
      const lock = root.querySelector<HTMLInputElement>("[formControlName='tempLock']")!;
      lock.checked = true;
      lock.dispatchEvent(new Event("change"));
      fixture.detectChanges();
      click(root, "button[type='submit']");
      expect(port.saved[0]?.input.details).toEqual({
        make: "Daikin",
        type: "Split" as const,
        tonnage: 2,
        deviceType: "Device 2",
        hazardMinTemp: 18,
        hazardMaxTemp: 30,
        tempLock: true,
        filterCleaningDate: "2026-11-10"
      });
    });

    it("refuses a hazard minimum that is not below the maximum", () => {
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      fillValidForm(root);
      type(root, "hazardMinTemp", "30");
      type(root, "hazardMaxTemp", "20");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved).toHaveSize(0);
      expect(root.querySelector(".form-error")?.textContent).toContain("Hazard minimum must be below the maximum");
    });

    it("keeps the form open and shows the API's message when registration fails", () => {
      port.saveError = new Error("An AC unit with this gateway, node and slave address is already registered.");
      const { fixture, root } = render();
      click(root, ".add-ac");
      fixture.detectChanges();
      fillValidForm(root);
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(root.querySelector("form.ac-form")).not.toBeNull();
      expect(root.querySelector(".form-error")?.textContent).toContain("already registered");
      expect(port.loads).toBe(1);
    });
  });

  describe("changing a unit", () => {
    it("opens the form filled in, with the device identity locked", () => {
      const { fixture, root } = render();
      click(root, ".ac-edit");
      fixture.detectChanges();
      expect(root.querySelector<HTMLInputElement>("[formControlName='name']")?.value).toBe("Reception AC");
      expect(root.querySelector<HTMLInputElement>("[formControlName='locationLabel']")?.value).toBe("Pune Office, ground floor");
      expect(root.querySelector<HTMLInputElement>("[formControlName='make']")?.value).toBe("Samsung");
      expect(root.querySelector<HTMLSelectElement>("[formControlName='acType']")?.value).toBe("Ductable");
      expect(root.querySelector<HTMLInputElement>("[formControlName='tonnage']")?.value).toBe("1.5");
      expect(root.querySelector<HTMLInputElement>("[formControlName='tempLock']")?.checked).toBeTrue();
      expect(root.querySelector<HTMLInputElement>("[formControlName='filterCleaningDate']")?.value).toBe("2026-11-01");
      for (const locked of ["siteId", "gatewaySerial", "nodeSerial", "slaveAddress"]) {
        expect(root.querySelector<HTMLInputElement>(`[formControlName='${locked}']`)?.disabled).withContext(locked).toBeTrue();
      }
    });

    it("sends the new name and location for that unit's id", () => {
      const { fixture, root } = render();
      click(root, ".ac-edit");
      fixture.detectChanges();
      type(root, "name", "Boardroom AC");
      type(root, "locationLabel", "Pune Office, 3rd floor");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved).toHaveSize(1);
      expect(port.saved[0]?.acId).toBe(RECEPTION.id);
      expect(port.saved[0]?.input).toEqual(
        jasmine.objectContaining({ name: "Boardroom AC", siteId: "site-001", gatewaySerial: "GWY00013", slaveAddress: 1 })
      );
      expect(port.saved[0]?.input.location).toEqual({ label: "Pune Office, 3rd floor", lat: 18.5204, lng: 73.8567 });
    });
  });

  describe("removing a unit", () => {
    it("asks first, and removes nothing when cancelled", () => {
      const { fixture, root } = render();
      click(root, ".ac-remove");
      fixture.detectChanges();
      expect(root.querySelector("[role='alertdialog']")?.textContent).toContain("Remove Reception AC?");
      click(root, ".confirm-no");
      fixture.detectChanges();
      expect(port.removed).toEqual([]);
      expect(root.querySelector("[role='alertdialog']")).toBeNull();
    });

    it("removes the unit after confirmation, reloads the list and says so", () => {
      const { fixture, root } = render();
      click(root, ".ac-remove");
      fixture.detectChanges();
      click(root, ".confirm-yes");
      fixture.detectChanges();
      expect(port.removed).toEqual([RECEPTION.id]);
      expect(port.loads).toBe(2);
      expect(root.querySelector(".ac-message.success")?.textContent).toContain("Reception AC removed");
    });
  });
});
