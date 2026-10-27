import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { ActivatedRoute } from "@angular/router";

@Component({
  selector: "app-placeholder",
  standalone: true,
  template: `
    <!-- TODO(Figma frame: route-specific frame from the route's frame data): Replace this placeholder when the client Figma is available. -->
    <section class="placeholder-page">
      <div class="placeholder-icon"><i class="fa-solid fa-layer-group" aria-hidden="true"></i></div>
      <span class="eyebrow">FEATURE PREVIEW</span>
      <h1>{{ title }}</h1>
      <p>This screen is reserved for the {{ title }} experience. It will be connected to the live platform after the API and design handoff.</p>
      <span class="placeholder-tag"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> Figma frame: {{ frame }} · placeholder</span>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .placeholder-page { display: grid; min-height: 365px; justify-items: center; align-content: center; padding: 35px; border: 1px solid #e9edf0; border-radius: 12px; background: #fff; text-align: center; }
    .placeholder-icon { display: grid; width: 48px; height: 48px; place-items: center; margin-bottom: 15px; border-radius: 15px; background: #edf6f1; color: #358369; font-size: 18px; }
    .eyebrow { color: #479279; font-size: 8px; font-weight: 800; letter-spacing: 1.2px; }
    h1 { margin: 8px 0; color: #20384e; font-size: 22px; }
    p { max-width: 430px; margin: 0; color: #84919c; font-size: 10px; line-height: 1.7; }
    .placeholder-tag { display: flex; align-items: center; gap: 6px; margin-top: 18px; padding: 7px 9px; border-radius: 6px; background: #f5f7f8; color: #7e8c97; font-size: 8px; font-weight: 650; }
    .placeholder-tag i { color: #7ca993; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PlaceholderComponent {
  private readonly route = inject(ActivatedRoute);
  readonly title: string = this.route.snapshot.data["title"] as string;
  readonly frame: string = this.route.snapshot.data["frame"] as string;
}
