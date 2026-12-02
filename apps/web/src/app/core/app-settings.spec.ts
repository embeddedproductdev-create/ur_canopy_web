import { APP_SETTINGS } from "./app-settings";
import { FILTER_CYCLE_DAYS } from "../features/ac-list/ac-list.component";
import { PAGE_SIZE } from "../features/alerts/alerts.component";
import { STALE_AFTER_MS } from "../features/dashboard/dashboard.component";
import { FREQUENCY_MIN, FREQUENCY_SPAN } from "../features/energy/energy.component";
import { REFRESH_MS } from "../features/location/location-site.component";
import { PACKET_FRESH_MS } from "../features/testing/testing.component";

describe("web values come from config/app-settings.json", () => {
  it("reads the shared settings file built into the app", () => {
    expect(APP_SETTINGS.presence.acOfflineAfterSec).toBe(360);
    expect(APP_SETTINGS.ui.alertsPageSize).toBe(5);
  });

  it("uses the file's values on every screen that had a fixed number", () => {
    expect(FILTER_CYCLE_DAYS).toBe(APP_SETTINGS.filterCleaning.defaultIntervalDays);
    expect(PAGE_SIZE).toBe(APP_SETTINGS.ui.alertsPageSize);
    expect(STALE_AFTER_MS).toBe(APP_SETTINGS.presence.siteStaleAfterSec * 1000);
    expect(PACKET_FRESH_MS).toBe(APP_SETTINGS.presence.packetFreshSec * 1000);
    expect(REFRESH_MS).toBe(APP_SETTINGS.ui.locationRefreshSec * 1000);
    expect(FREQUENCY_MIN).toBe(APP_SETTINGS.ui.frequencyGaugeMinHz);
    expect(FREQUENCY_SPAN).toBe(APP_SETTINGS.ui.frequencyGaugeMaxHz - APP_SETTINGS.ui.frequencyGaugeMinHz);
  });
});
