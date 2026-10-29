export interface ApiConfig {
  port: number;
  jwtSecret: string;
  devLoginEnabled: boolean;
  commandTimeoutMs: number;
  commandRetries: number;
  corsOrigin: string;
  mongoUri: string;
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
    commandTimeoutMs: integer(env.COMMAND_TIMEOUT_MS, 30000),
    commandRetries: integer(env.COMMAND_RETRIES, 0),
    corsOrigin: env.WEB_ORIGIN ?? "http://localhost:4200",
    mongoUri: env.MONGO_URI ?? "mongodb://localhost:27017/energy?directConnection=true",
  };
}
