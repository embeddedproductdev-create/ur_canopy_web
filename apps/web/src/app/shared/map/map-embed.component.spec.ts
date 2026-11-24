import { TestBed } from "@angular/core/testing";
import { mapEmbedUrl, MapEmbedComponent } from "./map-embed.component";

describe("mapEmbedUrl", () => {
  it("builds a keyless Google Maps embed address for a place name", () => {
    expect(mapEmbedUrl("Pune, Maharashtra")).toBe(
      "https://www.google.com/maps?q=Pune%2C%20Maharashtra&z=12&output=embed"
    );
  });

  it("accepts coordinates", () => {
    expect(mapEmbedUrl("18.5204,73.8567", 15)).toBe(
      "https://www.google.com/maps?q=18.5204%2C73.8567&z=15&output=embed"
    );
  });
});

describe("MapEmbedComponent", () => {
  function render(query: string) {
    TestBed.configureTestingModule({ imports: [MapEmbedComponent] });
    const fixture = TestBed.createComponent(MapEmbedComponent);
    fixture.componentRef.setInput("query", query);
    fixture.componentRef.setInput("label", "Sample Office");
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => TestBed.resetTestingModule());

  it("shows a Google map iframe for the place", () => {
    const frame = render("Pune, Maharashtra").querySelector("iframe");
    expect(frame?.getAttribute("src")).toContain("https://www.google.com/maps?q=Pune%2C%20Maharashtra");
    expect(frame?.getAttribute("title")).toBe("Map of Sample Office");
  });

  it("shows a hint instead of a map when there is no place", () => {
    const root = render("");
    expect(root.querySelector("iframe")).toBeNull();
    expect(root.querySelector(".map-empty")?.textContent).toContain("Select a location");
  });
});
