import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

describe("loadConfig", () => {
  it("defaults to a 30 second timeout, no retries and local endpoints", () => {
    const config = loadConfig({ JWT_DEV_SECRET: "x".repeat(32) });
    expect(config).toMatchObject({
      port: 3000,
      commandTimeoutMs: 30000,
      commandRetries: 0,
      devLoginEnabled: false,
    });
    expect(config.mongoUri).toContain("localhost");
  });

  it("reads timeout, retries and dev login from the environment", () => {
    const config = loadConfig({
      JWT_DEV_SECRET: "x".repeat(32),
      COMMAND_TIMEOUT_MS: "5000",
      COMMAND_RETRIES: "2",
      NODE_ENV: "development",
    });
    expect(config).toMatchObject({ commandTimeoutMs: 5000, commandRetries: 2, devLoginEnabled: true });
  });

  it("requires a signing key", () => {
    expect(() => loadConfig({})).toThrow(/JWT_DEV_SECRET/);
  });
});
