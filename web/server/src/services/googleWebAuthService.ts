import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { getWebSessionSecret } from "../config/security.js";
import { AppError } from "../middleware/errorHandler.js";
import { OAuthStateConsumeResult, WebOAuthStateRecord } from "../repositories/webOAuthStateRepository.js";
import { hashOpaqueToken } from "./webSessionService.js";

const OAUTH_STATE_LIFETIME_MS = 10 * 60 * 1000;

export interface GoogleWebIdentity {
  sub: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface GoogleWebAuthProvider {
  exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string }): Promise<GoogleWebIdentity>;
}

export interface GoogleWebAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function getGoogleWebAuthConfig(): GoogleWebAuthConfig | null {
  const clientId = process.env.GOOGLE_WEB_CLIENT_ID?.trim().replace(/^["']|["']$/g, "") || "";
  const clientSecret = process.env.GOOGLE_WEB_CLIENT_SECRET?.trim().replace(/^["']|["']$/g, "") || "";
  const redirectUri = process.env.GOOGLE_WEB_REDIRECT_URI?.trim().replace(/^["']|["']$/g, "")
    || "http://127.0.0.1:4000/api/v1/web-auth/google/callback";
  if (!clientId || !clientSecret || clientId.includes("your_") || clientSecret.includes("your_")) return null;
  return { clientId, clientSecret, redirectUri };
}

export function validateInternalReturnTo(input: unknown, fallback = "/account"): string {
  if (typeof input !== "string" || !input) return fallback;
  let candidate = input.trim();
  try {
    for (let i = 0; i < 2; i++) {
      const decoded = decodeURIComponent(candidate);
      if (decoded === candidate) break;
      candidate = decoded;
    }
  } catch {
    throw new AppError(400, "INVALID_RETURN_TO", "Return destination is invalid.");
  }
  if (!candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\") || /[\u0000-\u001f]/.test(candidate)) {
    throw new AppError(400, "INVALID_RETURN_TO", "Return destination must be an internal path.");
  }
  const parsed = new URL(candidate, "https://account-manager.invalid");
  if (parsed.origin !== "https://account-manager.invalid") {
    throw new AppError(400, "INVALID_RETURN_TO", "Return destination must be an internal path.");
  }
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export const DESKTOP_BRIDGE_PATH = "/api/v1/web-auth/desktop/bridge";

export function buildDesktopBridgeReturnTo(port: number, state: string): string {
  if (isNaN(port) || port < 1024 || port > 65535) {
    throw new AppError(400, "INVALID_PORT", "A valid desktop loopback port (1024-65535) is required.");
  }
  const cleanState = typeof state === "string" ? state.trim() : "";
  if (!cleanState || !/^[a-zA-Z0-9_-]{8,128}$/.test(cleanState)) {
    throw new AppError(400, "INVALID_STATE", "A valid desktop state parameter is required.");
  }
  return `${DESKTOP_BRIDGE_PATH}?port=${port}&state=${encodeURIComponent(cleanState)}`;
}

export function parseDesktopBridgeReturnTo(returnTo: string): { port: number; state: string } | null {
  if (typeof returnTo !== "string" || !returnTo.startsWith(DESKTOP_BRIDGE_PATH)) return null;
  try {
    const parsed = new URL(returnTo, "https://account-manager.invalid");
    if (parsed.pathname !== DESKTOP_BRIDGE_PATH) return null;
    const port = parseInt(parsed.searchParams.get("port") || "", 10);
    const state = parsed.searchParams.get("state")?.trim() || "";
    if (isNaN(port) || port < 1024 || port > 65535) return null;
    if (!state || !/^[a-zA-Z0-9_-]{8,128}$/.test(state)) return null;
    return { port, state };
  } catch {
    return null;
  }
}

function encryptionKey(): Buffer {
  return crypto.createHash("sha256").update(getWebSessionSecret(), "utf8").digest();
}

function encryptVerifier(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

function decryptVerifier(value: string): string {
  const [version, ivValue, tagValue, encryptedValue] = value.split(".");
  if (version !== "v1" || !ivValue || !tagValue || !encryptedValue) {
    throw new AppError(400, "OAUTH_STATE_INVALID", "OAuth state material is invalid.");
  }
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivValue, "base64url"));
    decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedValue, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new AppError(400, "OAUTH_STATE_INVALID", "OAuth state material is invalid.");
  }
}

export interface OAuthStateStore {
  create(record: WebOAuthStateRecord): void | Promise<void>;
  consume(stateHash: string, now: number): OAuthStateConsumeResult | Promise<OAuthStateConsumeResult>;
  cleanup(now: number): number | Promise<number>;
}

export class GoogleWebAuthStateService {
  constructor(private states: OAuthStateStore) {}

  async createAuthorizationRequest(returnToInput: unknown, now = Date.now()): Promise<{ authorizationUrl: string; state: string; codeVerifier: string; returnTo: string }> {
    const config = getGoogleWebAuthConfig();
    if (!config) throw new AppError(503, "WEB_OAUTH_NOT_CONFIGURED", "Google web authentication is not configured.");
    const returnTo = validateInternalReturnTo(returnToInput);
    const state = crypto.randomBytes(32).toString("base64url");
    const codeVerifier = crypto.randomBytes(48).toString("base64url");
    const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");

    await this.states.cleanup(now);
    await this.states.create({
      id: `woa_${uuidv4().replace(/-/g, "").slice(0, 20)}`,
      state_hash: hashOpaqueToken(state),
      encrypted_pkce_verifier: encryptVerifier(codeVerifier),
      return_to: returnTo,
      created_at: now,
      expires_at: now + OAUTH_STATE_LIFETIME_MS,
      used_at: null,
    });

    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    return {
      authorizationUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      state,
      codeVerifier,
      returnTo,
    };
  }

  async consumeState(state: string | undefined, now = Date.now()): Promise<{ codeVerifier: string; returnTo: string }> {
    if (!state) throw new AppError(400, "OAUTH_STATE_REQUIRED", "OAuth state is required.");
    const result = await this.states.consume(hashOpaqueToken(state), now);
    if (result.status !== "valid") {
      if (result.status === "missing") throw new AppError(400, "OAUTH_STATE_MISMATCH", "OAuth state is invalid.");
      if (result.status === "expired") throw new AppError(400, "OAUTH_STATE_EXPIRED", "OAuth state has expired.");
      throw new AppError(400, "OAUTH_STATE_USED", "OAuth state has already been used.");
    }
    return {
      codeVerifier: decryptVerifier(result.record.encrypted_pkce_verifier),
      returnTo: validateInternalReturnTo(result.record.return_to),
    };
  }
}

export class DefaultGoogleWebAuthProvider implements GoogleWebAuthProvider {
  async exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string }): Promise<GoogleWebIdentity> {
    const config = getGoogleWebAuthConfig();
    if (!config) throw new AppError(503, "WEB_OAUTH_NOT_CONFIGURED", "Google web authentication is not configured.");
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: input.code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: input.redirectUri,
        grant_type: "authorization_code",
        code_verifier: input.codeVerifier,
      }),
    });
    if (!tokenResponse.ok) {
      const errBody = await tokenResponse.text().catch(() => "");
      console.error(`[web-auth] Google token exchange failed (HTTP ${tokenResponse.status}): ${errBody}`);
      throw new AppError(401, "GOOGLE_WEB_AUTH_FAILED", "Google authentication failed.");
    }
    const tokenData = await tokenResponse.json() as { access_token?: string };
    if (!tokenData.access_token) {
      console.error("[web-auth] Google token response missing access_token");
      throw new AppError(401, "GOOGLE_WEB_AUTH_FAILED", "Google authentication failed.");
    }

    const profileResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!profileResponse.ok) {
      const errBody = await profileResponse.text().catch(() => "");
      console.error(`[web-auth] Google profile retrieval failed (HTTP ${profileResponse.status}): ${errBody}`);
      throw new AppError(401, "GOOGLE_WEB_PROFILE_FAILED", "Google profile retrieval failed.");
    }
    const profile = await profileResponse.json() as {
      sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string;
    };
    if (!profile.sub || !profile.email || profile.email_verified !== true) {
      console.error("[web-auth] Google identity incomplete or unverified:", { hasSub: Boolean(profile.sub), hasEmail: Boolean(profile.email), verified: profile.email_verified });
      throw new AppError(401, "GOOGLE_WEB_IDENTITY_INVALID", "Google identity is incomplete or unverified.");
    }
    return {
      sub: profile.sub,
      email: profile.email,
      displayName: profile.name || profile.email.split("@")[0],
      avatarUrl: profile.picture || null,
    };
  }
}
