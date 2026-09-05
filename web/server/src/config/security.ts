const DEVELOPMENT_JWT_SECRET = "development_super_secret_jwt_key_change_in_production";
const DEVELOPMENT_WEB_SESSION_SECRET = "development_web_session_secret_change_in_production_32_chars";

function isWeakSecret(value: string | undefined, knownPlaceholder: string): boolean {
  if (!value) return true;
  const normalized = value.trim();
  return normalized.length < 32 || normalized === knownPlaceholder || /change[_ -]?in[_ -]?production/i.test(normalized);
}

export function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === "production") {
    if (isWeakSecret(configured, DEVELOPMENT_JWT_SECRET)) {
      throw new Error("JWT_SECRET must be configured with at least 32 non-placeholder characters in production.");
    }
    return configured!;
  }
  return configured || DEVELOPMENT_JWT_SECRET;
}

export function getJwtExpiresIn(): string {
  return process.env.JWT_EXPIRES_IN?.trim() || "7d";
}

export function getWebSessionSecret(): string {
  const configured = process.env.WEB_SESSION_SECRET?.trim();
  if (process.env.NODE_ENV === "production") {
    if (isWeakSecret(configured, DEVELOPMENT_WEB_SESSION_SECRET)) {
      throw new Error("WEB_SESSION_SECRET must be configured with at least 32 non-placeholder characters in production.");
    }
    return configured!;
  }
  return configured || DEVELOPMENT_WEB_SESSION_SECRET;
}

function parseDeploymentUrl(name: string, required: boolean): URL | null {
  const value = process.env[name]?.trim();
  if (!value || value.includes("your_") || (required && value.includes("example.com"))) {
    if (!required) return null;
    throw new Error(`${name} must be configured in production.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid absolute URL.`);
  }
  if (required && parsed.protocol !== "https:") {
    throw new Error(`${name} must use HTTPS in production.`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${name} must not contain credentials, query parameters, or fragments.`);
  }
  return parsed;
}

export function getPublicOrigin(): string | null {
  const required = process.env.NODE_ENV === "production";
  const parsed = parseDeploymentUrl("PUBLIC_ORIGIN", required);
  if (!parsed) return null;
  if (parsed.pathname !== "/") throw new Error("PUBLIC_ORIGIN must contain only an origin without a path.");
  return parsed.origin;
}

export type TrustProxySetting = false | number | string | string[];

/**
 * Express must trust only the reverse proxy that is actually allowed to reach
 * the application listener. A blanket boolean trust makes attacker-supplied
 * forwarding headers authoritative and is therefore never accepted.
 */
export function getTrustProxySetting(env: NodeJS.ProcessEnv = process.env): TrustProxySetting {
  const configured = env.TRUST_PROXY?.trim();
  if (!configured || configured.toLowerCase() === "false") return false;
  if (configured.toLowerCase() === "true") {
    throw new Error("TRUST_PROXY=true is too broad; configure trusted proxy addresses or subnets.");
  }
  if (/^\d+$/.test(configured)) {
    if (env.NODE_ENV === "production") {
      throw new Error("Production TRUST_PROXY must use explicit proxy addresses or subnets, not a hop count.");
    }
    return Number.parseInt(configured, 10);
  }
  const entries = configured.split(",").map(value => value.trim()).filter(Boolean);
  if (entries.length === 0 || entries.some(value => ["*", "0.0.0.0/0", "::/0"].includes(value))) {
    throw new Error("TRUST_PROXY contains an unsafe catch-all value.");
  }
  return entries.length === 1 ? entries[0] : entries;
}

export function assertProductionSecurityConfig(): void {
  if (process.env.NODE_ENV !== "production") return;
  getJwtSecret();
  getWebSessionSecret();
  const publicOrigin = getPublicOrigin();
  const redirect = parseDeploymentUrl("GOOGLE_WEB_REDIRECT_URI", true)!;
  if (redirect.origin !== publicOrigin || redirect.pathname !== "/api/v1/web-auth/google/callback") {
    throw new Error("GOOGLE_WEB_REDIRECT_URI must use PUBLIC_ORIGIN and the web OAuth callback path.");
  }

  const webClientId = process.env.GOOGLE_WEB_CLIENT_ID?.trim();
  const webClientSecret = process.env.GOOGLE_WEB_CLIENT_SECRET?.trim();
  if (!webClientId || webClientId.includes("your_") || !webClientSecret || webClientSecret.includes("your_")) {
    throw new Error("GOOGLE_WEB_CLIENT_ID and GOOGLE_WEB_CLIENT_SECRET must be configured in production.");
  }

  const corsOrigin = process.env.CORS_ORIGIN?.trim();
  if (corsOrigin?.split(",").some(origin => origin.trim() === "*")) {
    throw new Error("CORS_ORIGIN cannot contain '*' when credentials are enabled.");
  }
  const configuredOrigins = corsOrigin?.split(",").map(origin => origin.trim().replace(/\/$/, "")).filter(Boolean) || [];
  if (configuredOrigins.some(origin => origin !== publicOrigin)) {
    throw new Error("Production CORS_ORIGIN must be omitted for same-origin use or contain only PUBLIC_ORIGIN.");
  }
  if (getTrustProxySetting(process.env) === false) {
    throw new Error("TRUST_PROXY must identify the production reverse proxy address or subnet.");
  }
}

export type DatabaseEngine = "sqlite" | "postgres";

/**
 * Fail-closed post-cutover engine and environment boundary. DB_SCOPE is explicit
 * so safety never depends on recognizing a provider hostname.
 */
export function validateRuntimeDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseEngine {
  const engine = env.DB_ENGINE?.trim().toLowerCase();
  if (engine !== "sqlite" && engine !== "postgres") {
    throw new Error("DB_ENGINE must be explicitly configured as sqlite or postgres.");
  }
  const production = env.NODE_ENV === "production";
  if (production && engine !== "postgres") {
    throw new Error("DB_ENGINE must be postgres for the post-cutover production runtime.");
  }
  if (production && env.DB_SCOPE !== "production") {
    throw new Error("DB_SCOPE must be production for the production runtime.");
  }
  if (!production && engine === "postgres" && !["local", "test"].includes(env.DB_SCOPE || "")) {
    throw new Error("Non-production PostgreSQL requires DB_SCOPE=local or DB_SCOPE=test; production authority is refused.");
  }
  if (engine === "postgres") {
    if (!env.DATABASE_URL) throw new Error("DATABASE_URL must be configured for PostgreSQL.");
    if (production && env.DATABASE_SSL !== "true") throw new Error("DATABASE_SSL must be true in production.");
    if (production && env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "true") {
      throw new Error("DATABASE_SSL_REJECT_UNAUTHORIZED must be true in production.");
    }
  }
  return engine;
}
