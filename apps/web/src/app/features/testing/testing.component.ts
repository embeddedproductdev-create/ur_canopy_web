import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from "@angular/core";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type DashboardOverview, type SystemHealth } from "../../core/models";
import { relativeTimeLabel } from "../../core/relative-time";

interface HealthRow {
  readonly name: string;
  readonly state: string;
  readonly good: boolean;
}

const SUMMARY: Readonly<Record<SystemHealth["status"], string>> = {
  ok: "All systems working",
  degraded: "Some services are down",
  unreachable: "The API is not answering"
};

/** A status panel so changes can be checked from inside the app. */
@Component({
  selector: "app-testing",
  standalone: true,
  templateUrl: "./testing.component.html",
  styleUrl: "./testing.component.css",
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TestingComponent implements OnInit {
  private readonly dataPort = inject(ENERGY_DATA);
  private readonly claims = inject(AuthService).claims;
  readonly health = signal<SystemHealth | null>(null);
  readonly overview = signal<DashboardOverview | null>(null);
  readonly checking = signal(true);

  readonly summary = computed(() => {
    const health = this.health();
    return health === null ? "Checking…" : SUMMARY[health.status];
  });

  readonly rows = computed<readonly HealthRow[]>(() => {
    const health = this.health();
    if (health === null) return [];
    const reachable = health.status !== "unreachable";
    return [
      { name: "API", state: reachable ? "Reachable" : "Unreachable", good: reachable },
      {
        name: "MongoDB",
        state: health.mongo === "up" ? "Up" : health.mongo === "down" ? "Down" : "Unknown",
        good: health.mongo === "up"
      },
      {
        name: "MQTT broker",
        state: health.mqtt === "connected" ? "Connected" : health.mqtt === "disconnected" ? "Disconnected" : "Unknown",
        good: health.mqtt === "connected"
      }
    ];
  });

  readonly meters = computed(() => {
    const data = this.overview();
    if (data === null) return "";
    const online = data.locations.reduce((total, location) => total + location.meters.online, 0);
    return `${online} of ${data.meters} meters online`;
  });

  readonly newestPacket = computed(() => {
    const data = this.overview();
    if (data === null) return "";
    const ago = relativeTimeLabel(data.lastSeenAt, Date.now());
    return ago === null ? "No packets received yet" : `Newest packet: ${ago}`;
  });

  ngOnInit(): void {
    this.refresh();
  }

  refresh(): void {
    this.checking.set(true);
    this.dataPort.getHealth().subscribe((health) => {
      this.health.set(health);
      this.checking.set(false);
    });
    const claims = this.claims();
    if (claims !== null) {
      this.dataPort.getDashboardOverview(toDataScope(claims)).subscribe({
        next: (overview) => this.overview.set(overview),
        error: () => this.overview.set(null)
      });
    }
  }
}
