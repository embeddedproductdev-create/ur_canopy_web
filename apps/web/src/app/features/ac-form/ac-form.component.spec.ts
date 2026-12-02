import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from "@angular/router";
import { Observable, of, throwError } from "rxjs";
import { ToastrService } from "ngx-toastr";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { AcNodeOption, AcUnit, AcUnitInput } from "../../core/models";
import { BackNavigationService } from "../../shared/layout/back-navigation.service";
import { AcFormComponent } from "./ac-form.component";

const NO_DETAILS = {
  make: null,
  type: null,
  tonnage: null,
  deviceType: null,
  hazardMinTemp: null,
  hazardMaxTemp: null,
  tempLock: false,
  filterCleaningDate: null,
  filterCleaningIntervalDays: null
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
  details: { make: "Samsung", type: "Ductable", tonnage: 1.5, deviceType: "Device 1", hazardMinTemp: 16, hazardMaxTemp: 32, tempLock: true, filterCleaningDate: "2026-11-01", filterCleaningIntervalDays: 45 },
  online: true,
  lastSeenAt: new Date().toISOString(),
  state: null
};

const NODE_MALL: AcNodeOption = { gatewaySerial: "GWY00014", nodeSerial: "NODE00099", elementAddress: 5, nodeType: 0, siteId: "site-002", siteName: "Sample Mall" };
const NODE_OFFICE: AcNodeOption = { gatewaySerial: "GWY00013", nodeSerial: "NODE00030", elementAddress: 7, nodeType: 0, siteId: "site-001", siteName: "Sample Office" };
const NODE_RS485: AcNodeOption = { gatewaySerial: "GWY00013", nodeSerial: "NODE00021", elementAddress: 21, nodeType: 1, siteId: "site-001", siteName: "Sample Office" };

class FakePort {
  nodes: readonly AcNodeOption[] = [NODE_MALL, NODE_OFFICE, NODE_RS485];
  nodeLoads = 0;
  saved: Array<{ input: AcUnitInput; acId: string | undefined }> = [];
  saveError: Error | null = null;
  getAvailableAcNodes = (): Observable<readonly AcNodeOption[]> => {
    this.nodeLoads += 1;
    return of(this.nodes);
  };
  getAcUnits = (): Observable<readonly AcUnit[]> => of([RECEPTION]);
  saveAcUnit = (_scope: unknown, input: AcUnitInput, acId?: string): Observable<AcUnit> => {
    this.saved.push({ input, acId });
    return this.saveError ? throwError(() => this.saveError) : of({ ...RECEPTION, name: input.name, id: acId ?? "ac-new" });
  };
}

describe("AcFormComponent (Add New Ac Unit / AC details page)", () => {
  let port: FakePort;
  const toastr = jasmine.createSpyObj<ToastrService>("ToastrService", ["success", "error"]);

  function render(acId: string | null = null, role: "company_admin" | "site_manager" = "company_admin") {
    TestBed.configureTestingModule({
      imports: [AcFormComponent],
      providers: [
        provideRouter([]),
        { provide: ENERGY_DATA, useValue: port as unknown as EnergyDataPort },
        { provide: ToastrService, useValue: toastr },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(acId === null ? {} : { acId }) } } }
      ]
    });
    TestBed.inject(AuthService).loginAs(role);
    const navigate = spyOn(TestBed.inject(Router), "navigate").and.resolveTo(true);
    const fixture = TestBed.createComponent(AcFormComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement, navigate };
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
    type(root, "serialNo", "GWY00014|NODE00099");
    type(root, "locationLabel", "Mumbai Mall, server room");
  }

  beforeEach(() => {
    port = new FakePort();
  });

  afterEach(() => {
    sessionStorage.clear();
    toastr.success.calls.reset();
    TestBed.resetTestingModule();
  });

  describe("adding (settings/ac/new)", () => {
    it("shows an empty form whose Serial No dropdown lists the AC nodes not yet assigned, with their site", () => {
      const { root } = render();
      expect(root.querySelector("form.ac-form")).not.toBeNull();
      expect(port.nodeLoads).toBe(1);
      const options = Array.from(root.querySelectorAll<HTMLOptionElement>("[formControlName='serialNo'] option"));
      expect(options.map((option) => option.value)).toEqual(["", "GWY00014|NODE00099", "GWY00013|NODE00030", "GWY00013|NODE00021"]);
      expect(options[1]?.textContent).toContain("Sample Mall");
      expect(options[1]?.textContent).toContain("IR AC");
      expect(options[3]?.textContent).toContain("RS485");
      expect(root.querySelector<HTMLInputElement>("[formControlName='name']")?.value).toBe("");
    });

    it("offers 'Gateway itself' for an AC with no node serial, and registers it without one", () => {
      port.nodes = [{ gatewaySerial: "GWY00013", nodeSerial: null, elementAddress: null, nodeType: 0, siteId: "site-001", siteName: "Sample Office" }];
      const { fixture, root } = render();
      const option = root.querySelector<HTMLOptionElement>("[formControlName='serialNo'] option:not([disabled])");
      expect(option?.value).toBe("GWY00013|");
      expect(option?.textContent).toContain("Gateway itself");
      expect(option?.textContent).toContain("GWY00013");
      type(root, "name", "Lobby AC");
      type(root, "serialNo", "GWY00013|");
      type(root, "locationLabel", "Lobby");
      fixture.detectChanges();
      expect(root.querySelector("[formControlName='slaveAddress']")).toBeNull();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved[0]?.input).toEqual(jasmine.objectContaining({ gatewaySerial: "GWY00013", nodeSerial: null, siteId: "site-001" }));
    });

    it("the back arrow returns to the page the user came from, falling back to the AC list", () => {
      const { fixture, root } = render();
      const back = spyOn(TestBed.inject(BackNavigationService), "back");
      const link = root.querySelector<HTMLAnchorElement>("a.back-link")!;
      const event = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      fixture.detectChanges();
      expect(event.defaultPrevented).toBeTrue();
      expect(back).toHaveBeenCalledWith(["/settings/ac"]);
    });

    it("links back to the AC list", () => {
      const { root } = render();
      expect(root.querySelector("a.back-link")?.getAttribute("href")).toBe("/settings/ac");
    });

    it("has no site, gateway, node fields, and asks for a slave address only for an RS485 node", () => {
      const { fixture, root } = render();
      for (const gone of ["siteId", "gatewaySerial", "nodeSerial", "slaveAddress"]) {
        expect(root.querySelector(`[formControlName='${gone}']`)).withContext(gone).toBeNull();
      }
      type(root, "serialNo", "GWY00014|NODE00099");
      fixture.detectChanges();
      expect(root.querySelector("[formControlName='slaveAddress']")).toBeNull();
      type(root, "serialNo", "GWY00013|NODE00021");
      fixture.detectChanges();
      expect(root.querySelector<HTMLInputElement>("[formControlName='slaveAddress']")?.type).toBe("number");
    });

    it("sends the slave address for an RS485 node, and refuses one outside 1 to 247", () => {
      const { fixture, root } = render();
      fillValidForm(root);
      type(root, "serialNo", "GWY00013|NODE00021");
      fixture.detectChanges();
      type(root, "slaveAddress", "300");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved).toHaveSize(0);
      type(root, "slaveAddress", "2");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved[0]?.input).toEqual(jasmine.objectContaining({ gatewaySerial: "GWY00013", nodeSerial: "NODE00021", siteId: "site-001", slaveAddress: 2 }));
    });

    it("explains when no AC node is waiting to be assigned", () => {
      port.nodes = [];
      const { root } = render();
      expect(root.querySelector(".no-nodes")?.textContent).toContain("No unassigned AC nodes");
    });

    it("does not send anything while required fields are missing, and says what is wrong", () => {
      const { fixture, root } = render();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved).toHaveSize(0);
      expect(root.querySelectorAll(".validation-error").length).toBeGreaterThan(0);
      expect(root.querySelector(".form-error")?.textContent).toContain("Check the highlighted fields");
    });

    it("requires the name, serial number and location: each one left empty blocks the save", () => {
      for (const field of ["name", "serialNo", "locationLabel"]) {
        TestBed.resetTestingModule();
        port = new FakePort();
        const { fixture, root } = render();
        fillValidForm(root);
        type(root, field, "");
        fixture.detectChanges();
        click(root, "button[type='submit']");
        fixture.detectChanges();
        expect(port.saved).withContext(field).toHaveSize(0);
      }
    });

    it("puts the required asterisk beside the label text", () => {
      const { root } = render();
      const labels = Array.from(root.querySelectorAll(".ac-form .field-label"));
      expect(labels).toHaveSize(3);
      for (const label of labels) expect(label.querySelector(".required")).not.toBeNull();
    });

    it("previews the typed location on the map when asked", () => {
      const { fixture, root } = render();
      expect(root.querySelector(".ac-form iframe")).toBeNull();
      type(root, "locationLabel", "Mumbai Mall, server room");
      click(root, ".show-on-map");
      fixture.detectChanges();
      expect(decodeURIComponent(root.querySelector<HTMLIFrameElement>(".ac-form iframe")?.getAttribute("src") ?? "")).toContain("Mumbai Mall, server room");
    });

    it("sends the entered values, confirms, and returns to the AC list", () => {
      const { fixture, root, navigate } = render();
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
            location: { label: "Mumbai Mall, server room", lat: null, lng: null },
            details: NO_DETAILS
          }
        }
      ]);
      expect(toastr.success).toHaveBeenCalledWith("Server room AC registered.", "AC units");
      expect(navigate).toHaveBeenCalledWith(["/settings/ac"]);
    });

    it("offers the make, type, tonnage, device type, hazard temperatures, temp lock and filter cleaning date", () => {
      const { root } = render();
      for (const control of ["make", "acType", "tonnage", "deviceType", "hazardMinTemp", "hazardMaxTemp", "tempLock", "filterCleaningDate"]) {
        expect(root.querySelector(`[formControlName='${control}']`)).withContext(control).not.toBeNull();
      }
      expect(Array.from(root.querySelectorAll<HTMLOptionElement>("[formControlName='acType'] option")).map((option) => option.value)).toEqual(["", "Split", "Window", "Ductable", "Cassette", "VRF"]);
      expect(root.querySelector<HTMLInputElement>("[formControlName='tempLock']")?.type).toBe("checkbox");
      expect(root.querySelector<HTMLInputElement>("[formControlName='filterCleaningDate']")?.type).toBe("date");
    });

    it("leaves the details optional, and sends the ones entered", () => {
      const { fixture, root } = render();
      fillValidForm(root);
      fixture.detectChanges();
      click(root, "button[type='submit']");
      expect(port.saved[0]?.input.details).toEqual(NO_DETAILS);

      TestBed.resetTestingModule();
      port = new FakePort();
      const second = render();
      fillValidForm(second.root);
      type(second.root, "make", "Daikin");
      type(second.root, "acType", "Split");
      type(second.root, "tonnage", "2");
      type(second.root, "deviceType", "Device 2");
      type(second.root, "hazardMinTemp", "18");
      type(second.root, "hazardMaxTemp", "30");
      type(second.root, "filterCleaningDate", "2026-11-10");
      const lock = second.root.querySelector<HTMLInputElement>("[formControlName='tempLock']")!;
      lock.checked = true;
      lock.dispatchEvent(new Event("change"));
      second.fixture.detectChanges();
      click(second.root, "button[type='submit']");
      expect(port.saved[0]?.input.details).toEqual({ make: "Daikin", type: "Split" as const, tonnage: 2, deviceType: "Device 2", hazardMinTemp: 18, hazardMaxTemp: 30, tempLock: true, filterCleaningDate: "2026-11-10", filterCleaningIntervalDays: null });
    });

    it("asks for the filter cleaning interval of this AC in days, and says what the default is", () => {
      const { fixture, root } = render();
      const field = root.querySelector<HTMLInputElement>("[formControlName='filterCleaningIntervalDays']");
      expect(field?.type).toBe("number");
      expect(root.querySelector(".interval-hint")?.textContent).toContain("30 days");
      fillValidForm(root);
      type(root, "filterCleaningIntervalDays", "20");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      expect(port.saved[0]?.input.details.filterCleaningIntervalDays).toBe(20);
    });

    it("refuses an interval below one day or with decimals", () => {
      const { fixture, root } = render();
      fillValidForm(root);
      type(root, "filterCleaningIntervalDays", "0");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved).toHaveSize(0);
      type(root, "filterCleaningIntervalDays", "2.5");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      expect(port.saved).toHaveSize(0);
    });

    it("refuses a hazard minimum that is not below the maximum", () => {
      const { fixture, root } = render();
      fillValidForm(root);
      type(root, "hazardMinTemp", "30");
      type(root, "hazardMaxTemp", "20");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved).toHaveSize(0);
      expect(root.querySelector(".form-error")?.textContent).toContain("Hazard minimum must be below the maximum");
    });

    it("stays on the page and shows the API's message when registration fails", () => {
      port.saveError = new Error("An AC unit with this gateway, node and slave address is already registered.");
      const { fixture, root, navigate } = render();
      fillValidForm(root);
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(root.querySelector(".form-error")?.textContent).toContain("already registered");
      expect(navigate).not.toHaveBeenCalled();
    });

    it("is for administrators: a site manager is told so and gets no form", () => {
      const { root } = render(null, "site_manager");
      expect(root.querySelector("form.ac-form")).toBeNull();
      expect(root.textContent).toContain("administrators");
    });
  });

  describe("an AC's details (settings/ac/:acId)", () => {
    it("shows the form filled in, with the device identity locked", () => {
      const { root } = render(RECEPTION.id);
      expect(root.querySelector<HTMLInputElement>("[formControlName='name']")?.value).toBe("Reception AC");
      expect(root.querySelector<HTMLInputElement>("[formControlName='locationLabel']")?.value).toBe("Pune Office, ground floor");
      expect(root.querySelector<HTMLInputElement>("[formControlName='make']")?.value).toBe("Samsung");
      expect(root.querySelector<HTMLSelectElement>("[formControlName='acType']")?.value).toBe("Ductable");
      expect(root.querySelector<HTMLInputElement>("[formControlName='tonnage']")?.value).toBe("1.5");
      expect(root.querySelector<HTMLInputElement>("[formControlName='tempLock']")?.checked).toBeTrue();
      expect(root.querySelector<HTMLInputElement>("[formControlName='filterCleaningDate']")?.value).toBe("2026-11-01");
      expect(root.querySelector<HTMLInputElement>("[formControlName='filterCleaningIntervalDays']")?.value).toBe("45");
      for (const gone of ["serialNo", "siteId", "gatewaySerial", "nodeSerial", "slaveAddress"]) {
        expect(root.querySelector(`[formControlName='${gone}']`)).withContext(gone).toBeNull();
      }
      const identity = text(root, ".ac-identity") ?? "";
      for (const part of ["GWY00013", "NODE00021", "slave 1", "Sample Office"]) expect(identity).toContain(part);
      expect(port.nodeLoads).toBe(0);
    });

    it("sends the new name and location for that unit's id", () => {
      const { fixture, root, navigate } = render(RECEPTION.id);
      type(root, "name", "Boardroom AC");
      type(root, "locationLabel", "Pune Office, 3rd floor");
      fixture.detectChanges();
      click(root, "button[type='submit']");
      fixture.detectChanges();
      expect(port.saved[0]?.acId).toBe(RECEPTION.id);
      expect(port.saved[0]?.input).toEqual(jasmine.objectContaining({ name: "Boardroom AC", siteId: "site-001", gatewaySerial: "GWY00013", slaveAddress: 1 }));
      expect(port.saved[0]?.input.location).toEqual({ label: "Pune Office, 3rd floor", lat: 18.5204, lng: 73.8567 });
      expect(toastr.success).toHaveBeenCalledWith("Boardroom AC updated.", "AC units");
      expect(navigate).toHaveBeenCalledWith(["/settings/ac"]);
    });

    it("says so when the AC does not exist", () => {
      const { root } = render("ac-unknown");
      expect(root.querySelector("form.ac-form")).toBeNull();
      expect(root.querySelector("[role='alert']")?.textContent).toContain("not found");
    });
  });
});
