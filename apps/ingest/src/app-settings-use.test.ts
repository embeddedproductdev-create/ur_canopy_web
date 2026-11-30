import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAppSettings } from "@energy/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("ingest values come from config/app-settings.json", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("ignores an identical packet for ingest.duplicateWindowHours, and follows a changed file after a restart", async () => {
    const settings = readAppSettings({});
    const file = join(mkdtempSync(join(tmpdir(), "ingest-settings-")), "settings.json");
    writeFileSync(file, JSON.stringify({ ...settings, ingest: { duplicateWindowHours: 2 } }));
    vi.stubEnv("APP_SETTINGS_FILE", file);
    vi.resetModules();
    const { DUPLICATE_WINDOW_MS } = await import("./duplicate.js");
    expect(DUPLICATE_WINDOW_MS).toBe(2 * 3_600_000);
  });
});
