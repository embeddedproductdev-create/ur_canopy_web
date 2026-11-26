import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { DateFieldComponent } from "./date-field.component";

@Component({
  standalone: true,
  imports: [DateFieldComponent],
  template: `<app-date-field name="startDate" label="Start date" [value]="value()" [max]="'2026-12-31'" (valueChange)="changes.push($event); value.set($event)" />`
})
class Host {
  readonly value = signal("2026-10-05");
  readonly changes: string[] = [];
}

describe("DateFieldComponent", () => {
  function render() {
    TestBed.configureTestingModule({ imports: [Host] });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      host: fixture.componentInstance,
      root,
      text: root.querySelector<HTMLInputElement>(".date-text")!,
      native: root.querySelector<HTMLInputElement>("input[type='date']")!
    };
  }

  function type(input: HTMLInputElement, value: string) {
    input.value = value;
    input.dispatchEvent(new Event("input"));
  }

  afterEach(() => TestBed.resetTestingModule());

  it("shows the date as dd-mm-yyyy with that placeholder, as in the design", () => {
    const { text } = render();
    expect(text.value).toBe("05-10-2026");
    expect(text.placeholder).toBe("dd-mm-yyyy");
    expect(text.getAttribute("aria-label")).toBe("Start date");
  });

  it("emits an ISO date when a complete, real date is typed", () => {
    const { fixture, host, text } = render();
    type(text, "21-11-2026");
    fixture.detectChanges();
    expect(host.changes).toEqual(["2026-11-21"]);
  });

  it("emits nothing while the typing is incomplete or not a real date", () => {
    const { host, text } = render();
    for (const attempt of ["2", "21-1", "31-02-2026", "21/11/2026", "aa-bb-cccc"]) type(text, attempt);
    expect(host.changes).toEqual([]);
  });

  it("emits an empty value when the field is cleared", () => {
    const { host, text } = render();
    type(text, "");
    expect(host.changes).toEqual([""]);
  });

  it("falls back to the stored date when the user leaves a half-typed field", () => {
    const { fixture, text } = render();
    type(text, "21-1");
    text.dispatchEvent(new Event("blur"));
    fixture.detectChanges();
    expect(text.value).toBe("05-10-2026");
  });

  it("takes a date from the calendar, which is the native date input kept out of sight", () => {
    const { fixture, host, root, native } = render();
    expect(native.getAttribute("name")).toBe("startDate");
    expect(native.max).toBe("2026-12-31");
    native.value = "2026-09-01";
    native.dispatchEvent(new Event("change"));
    fixture.detectChanges();
    expect(host.changes).toEqual(["2026-09-01"]);
    expect(root.querySelector<HTMLInputElement>(".date-text")?.value).toBe("01-09-2026");
  });

  it("opens the calendar from its button", () => {
    const { root, native } = render();
    const opened = spyOn(native, "showPicker").and.stub();
    root.querySelector<HTMLButtonElement>(".date-open")!.click();
    expect(opened).toHaveBeenCalled();
  });
});
