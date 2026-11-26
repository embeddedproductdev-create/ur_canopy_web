import { TestBed } from "@angular/core/testing";
import { SevenSegmentComponent } from "./seven-segment.component";

describe("SevenSegmentComponent", () => {
  function render(value: string) {
    const fixture = TestBed.createComponent(SevenSegmentComponent);
    fixture.componentRef.setInput("value", value);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it("draws one display digit per character and lights the right segments (2 = 5, 4 = 4)", () => {
    const root = render("24");
    const digits = root.querySelectorAll("svg.digit");
    expect(digits).toHaveSize(2);
    expect(digits[0]!.querySelectorAll(".seg.on")).toHaveSize(5);
    expect(digits[1]!.querySelectorAll(".seg.on")).toHaveSize(4);
  });

  it("lights every segment for 8 and none but the middle one for a dash", () => {
    expect(render("8").querySelectorAll(".seg.on")).toHaveSize(7);
    TestBed.resetTestingModule();
    expect(render("—").querySelectorAll(".seg.on")).toHaveSize(1);
  });

  it("keeps the value as text for screen readers", () => {
    expect(render("24").textContent?.trim()).toBe("24");
  });
});
