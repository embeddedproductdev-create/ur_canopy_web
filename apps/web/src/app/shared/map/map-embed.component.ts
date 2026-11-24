import { ChangeDetectionStrategy, Component, computed, inject, input } from "@angular/core";
import { DomSanitizer, type SafeResourceUrl } from "@angular/platform-browser";

/** Keyless Google Maps embed address for a place name or "lat,lng". */
export function mapEmbedUrl(query: string, zoom = 12): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(query)}&z=${zoom}&output=embed`;
}

/** A Google map centred on one place. The keyless embed shows a single place at a time. */
@Component({
  selector: "app-map-embed",
  standalone: true,
  template: `
    @if (src(); as url) {
      <iframe class="map-frame" [src]="url" [title]="'Map of ' + label()" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>
    } @else {
      <div class="map-empty">Select a location to see it on the map.</div>
    }
  `,
  styles: [
    `
      :host { display: block; }
      .map-frame { display: block; width: 100%; height: 100%; min-height: 320px; border: 0; }
      .map-empty { display: grid; place-items: center; min-height: 320px; color: #6b7785; font-size: 14px; }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MapEmbedComponent {
  private readonly sanitizer = inject(DomSanitizer);
  readonly query = input("");
  readonly label = input("the selected location");
  readonly zoom = input(12);

  readonly src = computed<SafeResourceUrl | null>(() => {
    const place = this.query().trim();
    return place.length === 0
      ? null
      : this.sanitizer.bypassSecurityTrustResourceUrl(mapEmbedUrl(place, this.zoom()));
  });
}
