import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { environment } from "../../../environments/environment";
import { AuthService } from "../../core/auth.service";
import { ENERGY_DATA } from "../../core/data/data.providers";
import { toDataScope, type DashboardOverview, type SystemHealth } from "../../core/models";
import { relativeTimeLabel } from "../../core/relative-time";
import { APP_SETTINGS } from "../../core/app-settings";

interface HealthRow {
  readonly name: string;
  readonly state: string;
  readonly good: boolean;
  /** Why it is not connected, shown only when it is not. */
  readonly log: string | null;
  /** Where to look for more about this connection. */
  readonly link: { readonly label: string; readonly href: string; readonly internal: boolean };
}

const LINKS = {
  api: { label: "Open health report", href: `${environment.apiBaseUrl}/health`, internal: false },
  mongo: { label: "Open MongoDB browser", href: environment.tools.mongoUi, internal: false },
  broker: { label: "Open Node-RED", href: environment.tools.nodeRed, internal: false },
  devices: { label: "Open Analytics", href: "/analytics", internal: true }
} as const;

/** Packets older than this mean the devices (or Node-RED's Auto traffic) are not reaching the app. */
export const PACKET_FRESH_MS = APP_SETTINGS.presence.packetFreshSec * 1000;

const SUMMARY: Readonly<Record<SystemHealth["status"], string>> = {
  ok: "All systems working",
  degraded: "Some services are down",
  unreachable: "The API is not answering"
};

/** A status panel so changes can be checked from inside the app. */
@Component({
  selector: "app-testing",
  standalone: true,
  imports: [RouterLink],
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
    const checked = new Date(health.time).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    return [
      {
        name: "API",
        link: LINKS.api,
        state: reachable ? "Reachable" : "Unreachable",
        good: reachable,
        log: reachable ? null : `The API did not answer at ${checked}. Check that it is running (./run-app.sh logs api).`
      },
      {
        name: "MongoDB",
        link: LINKS.mongo,
        state: health.mongo === "up" ? "Up" : health.mongo === "down" ? "Down" : "Unknown",
        good: health.mongo === "up",
        log: health.mongo === "down" ? `MongoDB did not answer the API's check at ${checked}. Check ./run-app.sh logs mongo.` : null
      },
      {
        name: "MQTT broker",
        link: LINKS.broker,
        state: health.mqtt === "connected" ? "Connected" : health.mqtt === "disconnected" ? "Disconnected" : "Unknown",
        good: health.mqtt === "connected",
        log:
          health.mqtt === "disconnected"
            ? `The API is not connected to the MQTT broker (checked at ${checked}). Check Node-RED: ./run-app.sh logs nodered.`
            : null
      },
      this.deviceDataRow()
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

  private deviceDataRow(): HealthRow {
    const data = this.overview();
    if (data === null) return { name: "Device data", link: LINKS.devices, state: "Unknown", good: false, log: null };
    const now = Date.now();
    const seen = data.lastSeenAt === null ? Number.NaN : Date.parse(data.lastSeenAt);
    if (!Number.isNaN(seen) && now - seen <= PACKET_FRESH_MS) {
      return { name: "Device data", link: LINKS.devices, state: "Receiving packets", good: true, log: null };
    }
    const ago = relativeTimeLabel(data.lastSeenAt, now);
    return {
      name: "Device data",
      link: LINKS.devices,
      state: "No recent packets",
      good: false,
      log:
        ago === null
          ? "No packet has been received yet. Check that Node-RED Auto traffic (or a gateway) is publishing, and that ingest and the broker are up."
          : `The last packet arrived ${ago}. Check that Node-RED Auto traffic (or a gateway) is publishing, and that ingest and the broker are up.`
    };
  }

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
