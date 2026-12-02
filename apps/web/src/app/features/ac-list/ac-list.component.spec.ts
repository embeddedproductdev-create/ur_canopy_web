import { provideRouter } from "@angular/router";
import { TestBed } from "@angular/core/testing";
import { Observable, of, throwError } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import type { EnergyDataPort } from "../../core/data/energy-data.port";
import type { AcNodeOption, AcUnit, AcUnitInput, FilterCleaning, FilterCleaningInput, Site } from "../../core/models";
import { AcListComponent } from "./ac-list.component";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const SITES: readonly Site[] = [
  { id: "site-001", tenantId: "t1", name: "Sample Office", state: "Maharashtra", city: "Pune", zone: "West" },
  { id: "site-002", tenantId: "t1", name: "Sample Mall", state: "Maharashtra", city: "Mumbai", zone: "West" }
];

const RECEPTION: AcUnit = {
  id: "ac-GWY00013-NODE00021-1",
  name: "Reception AC",
  siteId: "site-001",
  siteName: "Sample Office",
  gatewaySerial: "GWY00013",
  nodeSerial: "NODE00021",
  slaveAddress: 1,
  location: { label: "Pune Office, ground floor", lat: 18.5204, lng: 73.8567 },
  details: { make: "Samsung", type: "Ductable", tonnage: 1.5, deviceType: "Device 1", hazardMinTemp: 16, hazardMaxTemp: 32, tempLock: true, filterCleaningDate: "2026-11-01", filterCleaningIntervalDays: null },
  filterCleaning: { intervalDays: 30, nextDue: "2026-12-01", status: "delayed", daysUntilDue: -3, daysLate: 3 },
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

const NODE_MALL: AcNodeOption = { gatewaySerial: "GWY00014", nodeSerial: "NODE00099", elementAddress: 5, nodeType: 0, siteId: "site-002", siteName: "Sample Mall" };
const NODE_OFFICE: AcNodeOption = { gatewaySerial: "GWY00013", nodeSerial: "NODE00030", elementAddress: 7, nodeType: 0, siteId: "site-001", siteName: "Sample Office" };
const NODE_RS485: AcNodeOption = { gatewaySerial: "GWY00013", nodeSerial: "NODE00021", elementAddress: 21, nodeType: 1, siteId: "site-001", siteName: "Sample Office" };

class FakePort {
  nodes: readonly AcNodeOption[] = [NODE_MALL, NODE_OFFICE, NODE_RS485];
  nodeLoads = 0;
  getAvailableAcNodes = (): Observable<readonly AcNodeOption[]> => {
    this.nodeLoads += 1;
    return of(this.nodes);
  };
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
  cleanings: readonly FilterCleaning[] = [];
  recorded: Array<{ acId: string; input: FilterCleaningInput }> = [];
  recordError: Error | null = null;
  getFilterCleanings = (_scope: unknown, _acId: string): Observable<readonly FilterCleaning[]> => of(this.cleanings);
  recordFilterCleaning = (_scope: unknown, acId: string, input: FilterCleaningInput): Observable<AcUnit> => {
    this.recorded.push({ acId, input });
    return this.recordError ? throwError(() => this.recordError) : of(RECEPTION);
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
      providers: [provideRouter([]), { provide: ENERGY_DATA, useValue: port as unknown as EnergyDataPort }]
    });
    TestBed.inject(AuthService).loginAs(role);
    const fixture = TestBed.createComponent(AcListComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  const text = (parent: Element, selector: string) => parent.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim();
  const click = (root: HTMLElement, selector: string) => root.querySelector<HTMLElement>(selector)!.click();

  beforeEach(() => {
    port = new FakePort();
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  describe("the Settings tab bar", () => {
    it("shows AC list and Meters tabs above the list, so Meters is one click away", () => {
      const { root } = render();
      const links = Array.from(root.querySelectorAll<HTMLAnchorElement>("app-settings-tabs nav.settings-tabs a"));
      expect(links.map((link) => link.getAttribute("href"))).toEqual(["/settings/ac", "/settings/meters"]);
      expect(root.querySelector("app-settings-tabs")?.nextElementSibling).not.toBeNull();
    });
  });

  describe("the list", () => {
    it("lists each AC with its number, name, set temperature and Online/Offline status, as in the design", () => {
      const { root } = render();
      const rows = Array.from(root.querySelectorAll(".ac-row")).map((row) => ({
        index: text(row, ".ac-index"),
        name: text(row, ".ac-name"),
        set: text(row, ".ac-set"),
        status: text(row, ".ac-status"),
        online: row.querySelector(".ac-status")?.classList.contains("online")
      }));
      expect(rows).toEqual([
        { index: "01", name: "Reception AC", set: "23°", status: "Online", online: true },
        { index: "02", name: "Atrium AC", set: "—", status: "Offline", online: false }
      ]);
    });

    it("shows the details of the first AC in the panel: name, device, model, location, hazard limits and filter counter", () => {
      const { root } = render();
      expect(text(root, ".detail-name")).toBe("Reception AC");
      expect(text(root, ".detail-device .detail-value")).toBe("NODE00021 · 1");
      expect(text(root, ".detail-model .detail-value")).toBe("Samsung Ductable");
      expect(text(root, ".detail-location .detail-value")).toBe("Pune Office, ground floor");
      expect(text(root, ".hazard-max")).toBe("32");
      expect(text(root, ".hazard-min")).toBe("16");
      const days = Math.max(0, Math.floor((Date.now() - Date.parse("2026-11-01T00:00:00Z")) / 86_400_000));
      // The default interval of config/app-settings.json is 30 days (client answer C1).
      expect(root.querySelector<HTMLInputElement>(".clean-filter-value")?.value).toBe(`${days}/30`);
    });

    it("counts the filter days against the AC's own cleaning interval and shows the cleaning status", () => {
      port.units = [{ ...RECEPTION, filterCleaning: { intervalDays: 45, nextDue: "2026-12-16", status: "completed", daysUntilDue: 12, daysLate: 0 } }, ATRIUM];
      const { root } = render();
      expect(root.querySelector<HTMLInputElement>(".clean-filter-value")?.value).toMatch(/\/45$/);
      expect(text(root, ".filter-status")).toBe("Completed · next due 16 Dec 2026");
    });

    it("words each cleaning status, with how many days late a Delayed or Missed filter is", () => {
      const statusOf = (filterCleaning: NonNullable<AcUnit["filterCleaning"]>) => {
        TestBed.resetTestingModule();
        port.units = [{ ...RECEPTION, filterCleaning }, ATRIUM];
        return text(render().root, ".filter-status");
      };
      expect(statusOf({ intervalDays: 30, nextDue: "2026-12-01", status: "upcoming", daysUntilDue: 3, daysLate: 0 })).toBe("Upcoming · due 1 Dec 2026");
      expect(statusOf({ intervalDays: 30, nextDue: "2026-12-01", status: "due_today", daysUntilDue: 0, daysLate: 0 })).toBe("Due today");
      expect(statusOf({ intervalDays: 30, nextDue: "2026-12-01", status: "delayed", daysUntilDue: -3, daysLate: 3 })).toBe("Delayed · 3 days late");
      expect(statusOf({ intervalDays: 30, nextDue: "2026-12-01", status: "missed", daysUntilDue: -9, daysLate: 9 })).toBe("Missed · 9 days late");
      expect(statusOf({ intervalDays: 30, nextDue: null, status: null, daysUntilDue: null, daysLate: 0 })).toBe("No cleaning recorded");
    });

    it("shows another AC's details when its row is chosen, with a dash for what was never recorded", () => {
      const { fixture, root } = render();
      root.querySelectorAll<HTMLElement>(".ac-row")[1]!.click();
      fixture.detectChanges();
      expect(text(root, ".detail-name")).toBe("Atrium AC");
      expect(text(root, ".detail-model .detail-value")).toBe("—");
      expect(text(root, ".hazard-max")).toBe("—");
      expect(root.querySelector<HTMLInputElement>(".clean-filter-value")?.value).toBe("—/30");
    });

    it("narrows the list to one location with the location filter", () => {
      const { fixture, root } = render();
      const select = root.querySelector<HTMLSelectElement>(".location-filter")!;
      expect(Array.from(select.options).map((option) => option.textContent?.trim())).toEqual(["Location", "Sample Mall", "Sample Office"]);
      select.value = "Sample Mall";
      select.dispatchEvent(new Event("change"));
      fixture.detectChanges();
      expect(Array.from(root.querySelectorAll(".ac-row .ac-name")).map((name) => name.textContent?.trim())).toEqual(["Atrium AC"]);
      expect(text(root, ".detail-name")).toBe("Atrium AC");
    });

    it("opens a menu on each row with Details and Remove (the report is on the Location page now)", () => {
      const { fixture, root } = render();
      expect(root.querySelector(".row-menu")).toBeNull();
      click(root, ".ac-menu-button");
      fixture.detectChanges();
      const items = Array.from(root.querySelectorAll(".row-menu .menu-item")).map((item) => item.textContent?.trim());
      expect(items).toEqual(["Details", "Remove"]);
      expect(root.querySelector(".row-menu a.menu-report")).toBeNull();
    });

    describe("recording a filter cleaning (client answer C1)", () => {
      const fill = (root: HTMLElement, selector: string, value: string) => {
        const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
        field.value = value;
        field.dispatchEvent(new Event("input"));
      };
      const today = () => new Date().toISOString().slice(0, 10);

      it("opens a form for the date (today), the technician and remarks, without sending anything yet", () => {
        const { fixture, root } = render();
        click(root, ".filter-record");
        fixture.detectChanges();
        expect(root.querySelector(".modal-dialog")).not.toBeNull();
        expect(root.querySelector<HTMLInputElement>(".cleaning-date")?.value).toBe(today());
        expect(port.recorded).toHaveSize(0);
        expect(port.saved).toHaveSize(0);
      });

      it("needs the technician name before it sends", () => {
        const { fixture, root } = render();
        click(root, ".filter-record");
        fixture.detectChanges();
        click(root, ".cleaning-save");
        fixture.detectChanges();
        expect(port.recorded).toHaveSize(0);
        expect(root.querySelector(".modal-dialog .validation-error")?.textContent).toContain("technician");
      });

      it("records the cleaning for the chosen AC with date, technician and remarks, then reloads the list", () => {
        const { fixture, root } = render();
        const loadsBefore = port.loads;
        click(root, ".filter-record");
        fixture.detectChanges();
        fill(root, ".cleaning-technician", "R. Kumar");
        fill(root, ".cleaning-remarks", "Washed and refitted");
        fixture.detectChanges();
        click(root, ".cleaning-save");
        fixture.detectChanges();
        expect(port.recorded).toEqual([{ acId: RECEPTION.id, input: { cleanedOn: today(), technician: "R. Kumar", remarks: "Washed and refitted" } }]);
        expect(port.saved).toHaveSize(0);
        expect(port.loads).toBeGreaterThan(loadsBefore);
        expect(root.querySelector(".modal-dialog")).toBeNull();
        expect(root.querySelector(".ac-message")?.textContent).toContain("filter cleaning recorded");
      });

      it("keeps the form open and shows the API's message when recording fails", () => {
        port.recordError = new Error("cleanedOn cannot be in the future.");
        const { fixture, root } = render();
        click(root, ".filter-record");
        fixture.detectChanges();
        fill(root, ".cleaning-technician", "R. Kumar");
        fixture.detectChanges();
        click(root, ".cleaning-save");
        fixture.detectChanges();
        expect(root.querySelector(".modal-dialog .form-error")?.textContent).toContain("cannot be in the future");
      });

      it("closes the form without recording anything", () => {
        const { fixture, root } = render();
        click(root, ".filter-record");
        fixture.detectChanges();
        click(root, ".modal-close");
        fixture.detectChanges();
        expect(root.querySelector(".modal-dialog")).toBeNull();
        expect(port.recorded).toHaveSize(0);
      });

      it("lists the cleaning history of the selected AC, newest first", () => {
        port.cleanings = [
          { cleanedOn: "2026-11-20", technician: "S. Rao", remarks: "", recordedAt: "2026-11-20T10:00:00.000Z" },
          { cleanedOn: "2026-11-01", technician: "R. Kumar", remarks: "Washed", recordedAt: "2026-11-01T10:00:00.000Z" }
        ];
        const { root } = render();
        const rows = Array.from(root.querySelectorAll(".cleaning-history li")).map((row) => row.textContent?.replace(/\s+/g, " ").trim());
        expect(rows).toEqual(["20 Nov 2026 · S. Rao", "1 Nov 2026 · R. Kumar · Washed"]);
      });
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
        const { fixture, root } = render(role);
        expect(root.querySelector(".add-ac")).withContext(role).toBeNull();
        expect(root.querySelector(".ac-edit")).withContext(role).toBeNull();
        expect(root.querySelector(".ac-remove")).withContext(role).toBeNull();
        expect(root.querySelector(".filter-record")).withContext(role).toBeNull();
        expect(root.querySelectorAll(".ac-row")).withContext(role).toHaveSize(2);
        fixture.detectChanges();
        expect(root.querySelector(".ac-menu-button")).withContext(role).toBeNull();
      }
    });
  });

  describe("navigating to the details page", () => {
    it("opens Add New Ac Unit from the Add New AC button, and offers it to administrators only", () => {
      const { root } = render();
      expect(root.querySelector("a.add-ac")?.getAttribute("href")).toBe("/settings/ac/new");
      expect(root.querySelector("a.add-ac")?.textContent?.trim()).toBe("Add New AC");
      TestBed.resetTestingModule();
      expect(render("site_manager").root.querySelector(".add-ac")).toBeNull();
    });

    it("has Add New AC in the list header for administrators, so it is easy to find", () => {
      const { root } = render();
      expect(root.querySelector(".settings-head a.add-ac")?.getAttribute("href")).toBe("/settings/ac/new");
      expect(root.querySelector(".settings-head a.add-ac")?.textContent?.trim()).toBe("Add New AC");
      TestBed.resetTestingModule();
      expect(render("site_manager").root.querySelector(".settings-head .add-ac")).toBeNull();
    });

    it("opens the selected AC's details page from its pencil", () => {
      const { root } = render();
      expect(root.querySelector("a.ac-edit")?.getAttribute("href")).toBe("/settings/ac/" + RECEPTION.id);
    });

    it("opens an AC's details page from the row menu", () => {
      const { fixture, root } = render();
      click(root, ".ac-menu-button");
      fixture.detectChanges();
      expect(root.querySelector("a.menu-details")?.getAttribute("href")).toBe("/settings/ac/" + RECEPTION.id);
    });

    it("opens the details page when a row's name is clicked", () => {
      const { root } = render();
      expect(root.querySelector(".ac-row a.ac-name-link")?.getAttribute("href")).toBe("/settings/ac/" + RECEPTION.id);
    });

    it("keeps Add to Network on the details card, but it is not a way to create an AC and does nothing", () => {
      const { fixture, root } = render();
      const button = root.querySelector<HTMLElement>(".detail-actions .add-network");
      expect(button?.textContent?.trim()).toBe("Add to Network");
      expect(button?.tagName).toBe("BUTTON");
      expect(button?.getAttribute("aria-disabled")).toBe("true");
      expect(root.querySelector(".detail-card a.add-ac")).toBeNull();
      expect(root.querySelector(".detail-actions [href]")).toBeNull();
      button!.click();
      fixture.detectChanges();
      expect(port.saved).toHaveSize(0);
      expect(port.removed).toEqual([]);
      expect(root.querySelector("[role='alertdialog']")).toBeNull();
    });

    it("offers Add New AC from the empty list too", () => {
      port.units = [];
      const { root } = render();
      expect(root.querySelector(".ac-empty a.add-ac")?.getAttribute("href")).toBe("/settings/ac/new");
      expect(root.querySelector(".ac-empty a.add-ac")?.textContent?.trim()).toBe("Add New AC");
    });
  });

  describe("removing a unit", () => {
    it("asks first, and removes nothing when cancelled", () => {
      const { fixture, root } = render();
      click(root, ".ac-remove");
      fixture.detectChanges();
      expect(root.querySelector("[role='alertdialog']")?.textContent).toContain("Remove Reception AC from the network?");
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
