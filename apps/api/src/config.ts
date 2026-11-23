export interface ApiConfig {
  port: number;
  jwtSecret: string;
  devLoginEnabled: boolean;
  commandTimeoutMs: number;
  commandRetries: number;
  corsOrigin: string;
  mongoUri: string;
  /** Calendar used for "today" and month/hour buckets on the dashboard and analytics. */
  timeZone: string;
}

function integer(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`Expected a non-negative integer but received "${value}"`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const jwtSecret = env.JWT_DEV_SECRET;
  if (!jwtSecret) throw new Error("JWT_DEV_SECRET is required to verify tokens");
  return {
    port: integer(env.API_PORT, 3000),
    jwtSecret,
    devLoginEnabled: env.NODE_ENV === "development",
    // Must stay above the gateway's 20 s node timeout (RS485 v2 section 11) so its
    // 151 GATEWAY/-1 timeout ACK resolves the command before the API gives up.
    commandTimeoutMs: integer(env.COMMAND_TIMEOUT_MS, 30000),
    commandRetries: integer(env.COMMAND_RETRIES, 0),
    corsOrigin: env.WEB_ORIGIN ?? "http://localhost:4200",
    mongoUri: env.MONGO_URI ?? "mongodb://localhost:27017/energy?directConnection=true",
    timeZone: env.REPORT_TIME_ZONE ?? "Asia/Kolkata",
  };
}
