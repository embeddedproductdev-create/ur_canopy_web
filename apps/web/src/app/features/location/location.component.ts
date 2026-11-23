import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from "@angular/core";
import { forkJoin } from "rxjs";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope } from "../../core/models";
import { relativeTimeLabel } from "../../core/relative-time";

interface LocationRow {
  readonly id: string;
  readonly name: string;
  readonly city: string;
  readonly state: string;
  readonly zone: string;
  readonly meters: string;
  readonly hasOffline: boolean;
  readonly kwh: string;
  readonly seen: string;
}

@Component({
  selector: "app-location",
  standalone: true,
  templateUrl: "./location.component.html",
  styleUrl: "./location.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LocationComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;
  readonly rows = signal<readonly LocationRow[]>([]);
  readonly loading = signal(true);
  readonly error = signal("");

  ngOnInit(): void {
    this.load();
  }

  retry(): void {
    this.load();
  }

  private load(): void {
    const claims = this.claims();
    if (claims === null) {
      this.error.set("Sign in again to load your locations.");
      this.loading.set(false);
      return;
    }
    const scope = toDataScope(claims);
    this.loading.set(true);
    this.error.set("");
    forkJoin({
      overview: this.dataPort.getDashboardOverview(scope),
      sites: this.dataPort.getSites(scope)
    }).subscribe({
      next: ({ overview, sites }) => {
        const now = Date.now();
        this.rows.set(
          overview.locations.map((location) => ({
            id: location.id,
            name: location.name,
            city: location.city,
            state: location.state,
            zone: sites.find((site) => site.id === location.id)?.zone ?? "",
            meters: `${location.meters.online}/${location.meters.total} online`,
            hasOffline: location.meters.offline > 0,
            kwh: `${location.todayKwh.toLocaleString("en-IN", { maximumFractionDigits: 2 })} kWh`,
            seen: relativeTimeLabel(location.lastSeenAt, now) ?? "No packets yet"
          }))
        );
        this.loading.set(false);
      },
      error: () => {
        this.error.set("Locations could not be loaded. Try again.");
        this.rows.set([]);
        this.loading.set(false);
      }
    });
  }
}
