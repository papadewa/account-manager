import fs from "fs";
import path from "path";
import crypto from "crypto";
import { getSettingsDir } from "../portable.js";
import { getDesktopEndpoints } from "../config/desktopEndpoints.js";
import {
  EntitlementPayload, 
  UpdateManifest, 
  ApiResponse,
  UserEntity,
  StudioQuotaStatus,
  StudioSessionStartResponse
} from "../../../shared/api-types.js";
import {
  DeviceIdentityService,
  SecureStorageAdapter,
  ElectronSafeStorageAdapter,
} from "./deviceIdentityService.js";
import { AntiRollbackService } from "./antiRollbackService.js";
import { createRequire } from "module";
import type {
  LocalDevOverrideGate,
  LocalDevOverride,
} from "../dev/localEntitlementOverride.js";

type LocalDevOverrideModule = {
  isLocalDevOptedIn: (env?: NodeJS.ProcessEnv) => boolean;
  readLocalDevEntitlementOverride: (gate: LocalDevOverrideGate, rootDir?: string) => LocalDevOverride | undefined;
  applyLocalDevProCapability: (base: EntitlementPayload) => EntitlementPayload;
};

let cachedLocalDevModule: LocalDevOverrideModule | null | undefined = undefined;

function getLocalDevOverrideModule(): LocalDevOverrideModule | null {
  if (cachedLocalDevModule !== undefined) {
    return cachedLocalDevModule;
  }
  try {
    const req = createRequire(import.meta.url);
    try {
      cachedLocalDevModule = req("../dev/localEntitlementOverride.js") as LocalDevOverrideModule;
    } catch {
      cachedLocalDevModule = req("../../../dist-electron/desktop/electron/dev/localEntitlementOverride.js") as LocalDevOverrideModule;
    }
  } catch {
    cachedLocalDevModule = null;
  }
  return cachedLocalDevModule;
}

function isLocalDevOptedIn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ACCOUNT_MANAGER_DEV_PRO === "1";
}

function readLocalDevEntitlementOverride(
  gate: LocalDevOverrideGate,
  rootDir?: string,
): LocalDevOverride | undefined {
  if (!gate.devRuntime || !gate.optIn || gate.nodeEnv === "production") {
    return undefined;
  }
  const mod = getLocalDevOverrideModule();
  if (!mod || typeof mod.readLocalDevEntitlementOverride !== "function") {
    return undefined;
  }
  return mod.readLocalDevEntitlementOverride(gate, rootDir);
}

function applyLocalDevProCapability(base: EntitlementPayload): EntitlementPayload {
  const mod = getLocalDevOverrideModule();
  if (!mod || typeof mod.applyLocalDevProCapability !== "function") {
    return base;
  }
  return mod.applyLocalDevProCapability(base);
}

let devOverrideNoticeLogged = false;

/**
 * Desktop API Client Layer (Hardened Phase 14E)
 * 
 * Strict Principles:
 * - Local-First & Zero Credential: Never sends local browser profile paths, cookies, or website passwords.
 * - Installation-Scoped Cryptographic Device ID: Uses DPAPI-protected high-entropy secret; prevents trivial cloning.
 * - Offline Resilience with Integrity & Anti-Rollback: Caches verified entitlement locally with HMAC and separate anti-rollback state.
 * - Offline Grace Period: 14 days baseline from authoritative server verification time.
 * - Authoritative Denials: Authoritative server rejections purge cache immediately and never fall back.
 */

export type ApiClientErrorKind = "http" | "transport" | "protocol";

export class ApiClientError extends Error {
  constructor(
    message: string,
    public kind: ApiClientErrorKind,
    public status: number | null = null,
    public code: string = "API_REQUEST_FAILED",
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export const AUTHORITATIVE_DENIAL_CODES = new Set([
  "LICENSE_REVOKED",
  "LICENSE_EXPIRED",
  "LICENSE_INVALID",
  "LICENSE_OWNERSHIP_MISMATCH",
  "LICENSE_ALREADY_ASSIGNED",
  "ACTIVATION_LIMIT_REACHED",
  "DEVICE_NOT_AUTHORIZED",
  "DEVICE_LIMIT_EXCEEDED",
  "USER_SUSPENDED",
  "USER_DISABLED",
  "UNAUTHORIZED",
  "TOKEN_EXPIRED",
  "INVALID_TOKEN",
  "INVALID_LICENSE_KEY",
  "LICENSE_NOT_FOUND",
  "SERVICE_UNAVAILABLE",
]);

export interface EntitlementCacheRecord {
  version: number;
  user_id: string;
  device_id: string;
  generation: number;
  server_time: number;
  entitlement: EntitlementPayload;
  hmac: string;
}

export class ApiClient {
  private baseUrl: string;
  private token: string | null = null;
  private authenticatedUserId: string | null = null;
  private timeoutMs: number = 8000;
  private settingsDirOverride: string | null;
  public gracePeriodMs: number = 14 * 24 * 60 * 60 * 1000; // 14 days locked baseline

  private deviceIdentityService: DeviceIdentityService;
  private antiRollbackService: AntiRollbackService;

  constructor(
    customBaseUrl?: string,
    customSettingsDir?: string,
    customStorageAdapter?: SecureStorageAdapter,
    customAppVersion?: string,
  ) {
    const appVersion = (() => {
      try {
        const req = createRequire(import.meta.url);
        return (req("electron") as typeof import("electron")).app?.getVersion?.() || "0.0.0";
      } catch {
        return "0.0.0";
      }
    })();
    this.baseUrl = customBaseUrl || getDesktopEndpoints().API;
    this.settingsDirOverride = customSettingsDir || null;
    this.defaultAppVersion = customAppVersion?.trim() || appVersion;

    const initialSettingsDir = this.getSettingsDirectory();
    const adapter = customStorageAdapter || new ElectronSafeStorageAdapter();
    this.deviceIdentityService = new DeviceIdentityService(initialSettingsDir, adapter);
    this.antiRollbackService = new AntiRollbackService(initialSettingsDir, adapter);
  }

  private getSettingsDirectory(): string {
    return this.settingsDirOverride || getSettingsDir();
  }

  /**
   * Set custom secure storage adapter (e.g. for deterministic unit test simulations).
   */
  setStorageAdapter(adapter: SecureStorageAdapter): void {
    this.deviceIdentityService.setStorageAdapter(adapter);
    this.antiRollbackService.setStorageAdapter(adapter);
  }

  setBaseUrl(url: string): void {
    this.baseUrl = url.replace(/\/$/, "");
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setToken(token: string | null): void {
    this.token = token;
    if (!token) this.authenticatedUserId = null;
  }

  getToken(): string | null {
    return this.token;
  }

  setAuthenticatedSession(token: string, userId: string): void {
    const normalizedUserId = typeof userId === "string" ? userId.trim() : "";
    if (!token || !normalizedUserId) {
      throw new ApiClientError("A valid authenticated session is required.", "protocol", null, "AUTH_REQUIRED");
    }
    if (this.authenticatedUserId && this.authenticatedUserId !== normalizedUserId) {
      this.clearCachedEntitlement();
    }
    this.token = token;
    this.authenticatedUserId = normalizedUserId;

    try {
      const record = this.readCacheRecord();
      if (!record || record.user_id !== normalizedUserId) this.clearCachedEntitlement();
    } catch {
      this.clearCachedEntitlement();
    }
  }

  clearAuthenticatedSession(): void {
    this.clearCachedEntitlement();
    this.token = null;
    this.authenticatedUserId = null;
  }

  /** Authenticated user id, or null when signed out. */
  getAuthenticatedUserId(): string | null {
    return this.authenticatedUserId;
  }

  hasAuthenticatedSession(): boolean {
    return Boolean(this.token && this.authenticatedUserId);
  }

  /**
   * Non-invasive Persistent Device Identifier
   * Authority: DPAPI-protected installation secret -> deterministic derived public ID.
   * Display/compatibility material: Data/settings/device_id.txt.
   */
  getDeviceId(): string {
    return this.deviceIdentityService.getPublicDeviceId();
  }

  ensureDeviceIdentityPersisted(): void {
    this.deviceIdentityService.ensurePersisted();
  }

  /**
   * Private device secret.
   * SCOPE: Electron-main only. NEVER exposed to renderer, API, logs, or updater.
   */
  getDeviceSecret(): string {
    return this.deviceIdentityService.getDeviceSecret();
  }

  /**
   * Local Entitlement Cache Path
   */
  getEntitlementCachePath(): string {
    return path.join(this.getSettingsDirectory(), "entitlement_cache.json");
  }

  /**
   * Computes HMAC-SHA256 integrity envelope for cache record using local device secret.
   */
  private computeCacheHmac(
    userId: string,
    deviceId: string,
    generation: number,
    serverTime: number,
    entitlement: EntitlementPayload
  ): string {
    const secret = this.deviceIdentityService.getDeviceSecret();
    const canonical = JSON.stringify({
      userId,
      deviceId,
      generation,
      serverTime,
      plan: entitlement.license.plan,
      licenseType: entitlement.license.licenseType,
      status: entitlement.license.status,
      expiresAt: entitlement.license.expiresAt,
      limits: entitlement.limits,
      features: entitlement.features,
    });
    return crypto.createHmac("sha256", secret).update(canonical).digest("hex");
  }

  private readCacheRecord(): EntitlementCacheRecord | null {
    const p = this.getEntitlementCachePath();
    if (!fs.existsSync(p)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(p, "utf-8")) as Partial<EntitlementCacheRecord>;
      if (!parsed || typeof parsed.user_id !== "string" || !parsed.entitlement) return null;
      return parsed as EntitlementCacheRecord;
    } catch {
      return null;
    }
  }

  /**
   * Inspects and validates local cached entitlement.
   * Validates:
   * 1. Session user matching
   * 2. Installation device identity matching
   * 3. HMAC integrity protection (against manual editing/tampering)
   * 4. Anti-rollback validation against separate protected state (against replay of old cache)
   */
  getCachedEntitlement(): EntitlementPayload | null {
    if (!this.authenticatedUserId) return null;
    try {
      const record = this.readCacheRecord();
      if (!record) return null;

      // 1. Session user binding
      if (record.user_id !== this.authenticatedUserId || record.entitlement.user.id !== this.authenticatedUserId) {
        return null;
      }

      // 2. Installation device identity binding
      const currentDeviceId = this.getDeviceId();
      if (record.device_id !== currentDeviceId || record.entitlement.device.device_id !== currentDeviceId) {
        console.warn("[apiClient] Cached entitlement bound to different device ID. Discarding.");
        return null;
      }

      // 3. HMAC integrity verification
      if (typeof record.hmac !== "string" || !record.generation || !record.server_time) {
        console.warn("[apiClient] Entitlement cache lacks valid HMAC envelope. Discarding.");
        return null;
      }

      const expectedHmac = this.computeCacheHmac(
        record.user_id,
        record.device_id,
        record.generation,
        record.server_time,
        record.entitlement
      );
      if (record.hmac !== expectedHmac) {
        console.warn("[apiClient] Entitlement cache HMAC mismatch / tampering detected. Discarding.");
        return null;
      }

      // 4. Anti-rollback & clock anomaly verification
      const rollbackCheck = this.antiRollbackService.validateCacheAgainstAntiRollback(
        record.generation,
        record.server_time,
        Date.now()
      );
      if (!rollbackCheck.valid) {
        console.warn(`[apiClient] Entitlement cache rejected by anti-rollback: ${rollbackCheck.reason}`);
        return null;
      }

      return record.entitlement;
    } catch {
      return null;
    }
  }

  /**
   * Authoritative effective entitlement.
   * If a valid session with cached entitlement exists, return it.
   * Otherwise, return the standard default FREE fallback entitlement.
   *
   * DEV-ONLY overlay: in an unpackaged non-production runtime with explicit
   * per-launch opt-in (ACCOUNT_MANAGER_DEV_PRO=1) only, a valid
   * local-dev/entitlement.override.json upgrades the RETURNED in-memory
   * capability to PRO for UI testing. The authoritative base
   * (cache records, device identity, server state) is never mutated by it.
   */
  private localDevUnpackaged = false;

  /**
   * Called ONCE at main-process startup with the existing unpackaged check
   * (static app import; no dynamic require). Default false = deny.
   * Test seam: tests set it directly.
   */
  setLocalDevUnpackaged(value: boolean): void {
    this.localDevUnpackaged = value === true;
  }

  getEffectiveEntitlement(): EntitlementPayload {
    const cached = this.getCachedEntitlement();
    const authoritative = cached ?? this.getDefaultFallbackEntitlement();
    const override = readLocalDevEntitlementOverride({
      devRuntime: this.localDevUnpackaged,
      optIn: isLocalDevOptedIn(),
      nodeEnv: process.env.NODE_ENV,
    });
    if (!override) return authoritative;
    if (!devOverrideNoticeLogged) {
      devOverrideNoticeLogged = true;
      try {
        console.log("[dev] Local entitlement override active: PRO capability for local development only (non-authoritative).");
      } catch {}
    }
    return applyLocalDevProCapability(authoritative);
  }

  /**
   * Applies the dev-only PRO capability overlay onto an entitlement snapshot
   * returned by verifyLicense/activateLicense when running under START-DEV-PRO,
   * without altering packaged/production payloads or cached server snapshots.
   */
  applyLocalDevCapabilityOverlay(entitlement: EntitlementPayload): EntitlementPayload {
    const override = readLocalDevEntitlementOverride({
      devRuntime: this.localDevUnpackaged,
      optIn: isLocalDevOptedIn(),
      nodeEnv: process.env.NODE_ENV,
    });
    if (!override) return entitlement;
    return applyLocalDevProCapability(entitlement);
  }

  /**
   * Persists authoritative entitlement snapshot with HMAC integrity and updates anti-rollback state.
   */
  saveCachedEntitlement(entitlement: EntitlementPayload): void {
    if (!this.authenticatedUserId || entitlement.user.id !== this.authenticatedUserId) {
      console.warn("[apiClient] refused to cache entitlement outside its authenticated user session.");
      return;
    }
    try {
      const p = this.getEntitlementCachePath();
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const tmp = `${p}.tmp`;

      // Server-issued verification time as primary persisted entitlement anchor
      const serverTime = typeof entitlement.verified_at === "number" && entitlement.verified_at > 0
        ? entitlement.verified_at
        : Date.now();

      const generation = this.antiRollbackService.recordAuthoritativeServerVerification(serverTime);
      const deviceId = this.getDeviceId();
      const normalizedEntitlement: EntitlementPayload = {
        ...entitlement,
        device: {
          ...(entitlement.device || { status: "ACTIVE", registered: true }),
          device_id: deviceId,
        },
        limits: entitlement.limits || {
          accounts: null,
          groups: null,
          presets: null,
          devices: null,
        },
      };

      const hmac = this.computeCacheHmac(this.authenticatedUserId, deviceId, generation, serverTime, normalizedEntitlement);

      const record: EntitlementCacheRecord = {
        version: 2,
        user_id: this.authenticatedUserId,
        device_id: deviceId,
        generation,
        server_time: serverTime,
        entitlement: normalizedEntitlement,
        hmac,
      };

      fs.writeFileSync(tmp, JSON.stringify(record, null, 2), "utf-8");
      fs.renameSync(tmp, p);
    } catch (e: any) {
      console.warn("[apiClient] failed to cache entitlement:", e?.message);
    }
  }

  clearCachedEntitlement(): void {
    try {
      const p = this.getEntitlementCachePath();
      if (fs.existsSync(p)) fs.unlinkSync(p);
      if (fs.existsSync(`${p}.tmp`)) fs.unlinkSync(`${p}.tmp`);
    } catch (e: any) {
      console.warn("[apiClient] failed to clear entitlement cache:", e?.message);
    }
  }

  private defaultAppVersion: string = "0.0.0";

  private async fetchWithTimeout<T>(endpoint: string, options: RequestInit & { skipAuth?: boolean } = {}): Promise<T> {
    const url = `${this.baseUrl}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const { skipAuth, ...fetchOptions } = options;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Device-Id": this.getDeviceId(),
      "X-App-Version": this.defaultAppVersion,
      ...((fetchOptions.headers as Record<string, string>) || {}),
    };

    if (this.token && !skipAuth) {
      headers["Authorization"] = `Bearer ${this.token}`;
    }

    try {
      const res = await fetch(url, {
        ...fetchOptions,
        headers,
        signal: controller.signal,
      });

      let body: ApiResponse<T>;
      try {
        body = await res.json() as ApiResponse<T>;
      } catch {
        throw new ApiClientError(
          `Platform returned an invalid response (${res.status}).`,
          res.ok ? "protocol" : "http",
          res.status,
          "INVALID_API_RESPONSE",
        );
      }
      if (!res.ok || !body.success) {
        const apiError = "error" in body ? body.error : undefined;
        throw new ApiClientError(
          apiError?.message || `API error ${res.status}`,
          "http",
          res.status,
          apiError?.code || `HTTP_${res.status}`,
        );
      }

      return body.data;
    } catch (err: any) {
      if (err instanceof ApiClientError) throw err;
      if (err?.name === "AbortError") {
        throw new ApiClientError(
          "Request to Account Manager platform timed out.",
          "transport",
          null,
          "NETWORK_TIMEOUT",
        );
      }
      throw new ApiClientError(
        err?.message || "Unable to reach Account Manager platform.",
        "transport",
        null,
        "NETWORK_UNAVAILABLE",
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Fetch current authenticated user info
   */
  async fetchCurrentUser(): Promise<UserEntity | null> {
    if (!this.token) return null;
    return this.fetchWithTimeout<UserEntity>("/auth/me");
  }

  /**
   * Exchange desktop token for a web session token (for embedded web hub SSO)
   */
  async requestDesktopSSO(): Promise<{ success: boolean; webToken: string } | null> {
    if (!this.token) return null;
    return this.fetchWithTimeout<{ success: boolean; webToken: string }>("/web-auth/desktop-sso", {
      method: "POST",
    });
  }

  /**
   * Fetch Google OAuth config from platform
   */
  async fetchGoogleOAuthConfig(): Promise<{
    client_id: string;
    auth_endpoint: string;
    scopes: string[];
    is_configured: boolean;
  }> {
    return this.fetchWithTimeout<{
      client_id: string;
      auth_endpoint: string;
      scopes: string[];
      is_configured: boolean;
    }>("/auth/google/config");
  }

  /**
   * Exchange Google OAuth code for session token
   */
  async exchangeGoogleAuth(
    code: string,
    codeVerifier: string,
    redirectUri: string,
    mockUser?: any
  ): Promise<{ user: UserEntity; token: string }> {
    const result = await this.fetchWithTimeout<{ user: UserEntity; token: string }>("/auth/google/exchange", {
      method: "POST",
      body: JSON.stringify({
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
        mock_user: mockUser,
      }),
    });

    this.setAuthenticatedSession(result.token, result.user.id);
    return result;
  }

  /**
   * Dev session login helper
   */
  async loginDevSession(email: string, displayName?: string): Promise<{ user: UserEntity; token: string }> {
    const result = await this.fetchWithTimeout<{ user: UserEntity; token: string }>("/auth/dev-session", {
      method: "POST",
      body: JSON.stringify({
        email,
        display_name: displayName,
      }),
    });

    this.setAuthenticatedSession(result.token, result.user.id);
    return result;
  }

  /**
   * Check for application updates
   */
  async checkUpdate(currentVersion: string = this.defaultAppVersion || "0.0.0"): Promise<UpdateManifest> {
    const installedVersion = currentVersion || this.defaultAppVersion || "0.0.0";
    try {
      const platform = process.platform === "win32" ? "win32" : process.platform;
      const arch = process.arch;
      const manifest = await this.fetchWithTimeout<UpdateManifest>(
        `/updates/check?version=${encodeURIComponent(installedVersion)}&platform=${platform}&architecture=${arch}`
      );
      return {
        ...manifest,
        current_version: manifest.current_version || installedVersion,
        latest_version: manifest.latest_version || installedVersion,
      };
    } catch (err: any) {
      return {
        update_available: false,
        current_version: installedVersion,
        latest_version: installedVersion,
        mandatory: false,
        download_url: "",
        package_hash: "",
        release_notes: [],
        published_at: Date.now(),
      };
    }
  }

  /**
   * Fetch current user's active license & resolved entitlements
   */
  async fetchLicenseMe(): Promise<EntitlementPayload> {
    return this.fetchWithTimeout<EntitlementPayload>("/licenses/me");
  }

  /**
   * Fetch list of user's licenses
   */
  async fetchMyLicenses(): Promise<any[]> {
    return this.fetchWithTimeout<any[]>("/licenses/my");
  }

  /**
   * Verify license and retrieve authoritative entitlement.
   * Enforces:
   * - Authoritative denial classifications (immediately clears cache and re-throws)
   * - Offline grace period (14 days for subscriptions; Lifetime never downgrades)
   * - Subscription expiry vs Lifetime semantics
   * - Clock rollback detection against server wall-clock anchor
   */
  async verifyLicense(licenseKey?: string): Promise<EntitlementPayload> {
    if (!this.hasAuthenticatedSession()) {
      throw new ApiClientError("Sign in before verifying a license.", "protocol", null, "AUTH_REQUIRED");
    }
    try {
      const deviceId = this.getDeviceId();
      const entitlement = await this.fetchWithTimeout<EntitlementPayload>("/licenses/verify", {
        method: "POST",
        body: JSON.stringify({
          device_identifier: deviceId,
          license_key: licenseKey,
          device_name: "Windows PC",
          platform: process.platform,
          architecture: process.arch,
          app_version: this.defaultAppVersion,
        }),
      });

      if (entitlement.user.id !== this.authenticatedUserId) {
        this.clearCachedEntitlement();
        throw new ApiClientError("Entitlement user does not match the active session.", "protocol", null, "ENTITLEMENT_USER_MISMATCH");
      }
      this.saveCachedEntitlement(entitlement);
      return entitlement;
    } catch (err: any) {
      if (err instanceof ApiClientError) {
        // Locked Rule: Authoritative application denials must never fall back to cached PRO
        if (AUTHORITATIVE_DENIAL_CODES.has(err.code)) {
          this.clearCachedEntitlement();
          throw err;
        }

        // 4xx client errors are authoritative rejections
        if (err.kind === "http" && err.status && err.status >= 400 && err.status < 500) {
          this.clearCachedEntitlement();
          throw err;
        }

        // Transport errors or 5xx server issues proceed to offline evaluation
      } else {
        throw err;
      }

      // Offline fallback: inspect and validate cached entitlement
      const cached = this.getCachedEntitlement();
      if (cached) {
        const now = Date.now();
        const serverAnchor = cached.verified_at;

        // 1. Clock Rollback Detection against server wall-clock anchor
        // Minor drift (< 60s) is tolerated for NTP corrections
        if (now < (serverAnchor - 60_000)) {
          console.warn("[apiClient] Significant clock rollback detected. Enforcing fallback entitlement.");
          return this.getDefaultFallbackEntitlement(cached.user);
        }

        // 2. Subscription Expiry Check (for SUBSCRIPTION licenses with explicit expiresAt)
        // Locked Rule: Lifetime licenses (expiresAt: null) do not have subscription expiry semantics
        if (cached.license.licenseType === "SUBSCRIPTION" && cached.license.expiresAt !== null) {
          if (now >= cached.license.expiresAt) {
            console.warn("[apiClient] Subscription has expired offline. Falling back to default.");
            return this.getDefaultFallbackEntitlement(cached.user);
          }
        }

        // 3. Lifetime licenses are permanent by contract. No offline timer may
        // downgrade them to FREE: only an authoritative server denial can.
        if (cached.license.licenseType === "LIFETIME" && cached.license.status === "ACTIVE") {
          return cached;
        }

        // 4. Offline Grace Period Evaluation (14 days baseline for subscriptions)
        const isWithinGracePeriod = (now - serverAnchor) <= this.gracePeriodMs;
        if (isWithinGracePeriod) {
          return cached;
        } else {
          console.warn("[apiClient] Offline grace period (14 days) expired. Falling back to default.");
          return this.getDefaultFallbackEntitlement(cached.user);
        }
      }

      return this.getDefaultFallbackEntitlement({
        id: this.authenticatedUserId!,
        email: "",
        display_name: "Offline User",
        role: "USER",
      });
    }
  }

  /**
   * Default fallback entitlement (Local-First fallback when offline/unauthenticated).
   * Non-destructive: groups/accounts above limit remain visible and locked.
   */
  getDefaultFallbackEntitlement(user?: { id: string; email: string; display_name: string; role: any }): EntitlementPayload {
    return {
      user: user || { id: "local_user", email: "", display_name: "Local User", role: "USER" },
      license: { plan: "FREE", licenseType: "FREE", status: "ACTIVE", activatedAt: null, expiresAt: null },
      device: { device_id: this.getDeviceId(), status: "ACTIVE", registered: false },
      limits: {
        accounts: 10,
        groups: 5,
        presets: 1,
        devices: 1,
      },
      features: { 
        unlimited_groups: false,
        unlimited_accounts: false,
        unlimited_presets: false,
        unlimited_devices: false,
        // Extension management is available to every plan, signed in or not.
        extension_management: true,
        max_groups: 5, 
        max_accounts: 10, 
        max_presets: 1, 
        max_devices: 1 
      },
      // Unverified local fallback must never report as server-verified.
      verified_at: 0,
    };
  }

  /**
   * Activate license on current device
   */
  async activateLicense(licenseKey: string, deviceName: string = "Windows PC"): Promise<EntitlementPayload> {
    if (!this.hasAuthenticatedSession()) {
      throw new ApiClientError("Sign in before activating a license.", "protocol", null, "AUTH_REQUIRED");
    }
    const deviceId = this.getDeviceId();
    const entitlement = await this.fetchWithTimeout<EntitlementPayload>("/licenses/activate", {
      method: "POST",
      body: JSON.stringify({
        license_key: licenseKey,
        device_identifier: deviceId,
        device_name: deviceName,
        platform: process.platform,
        architecture: process.arch,
        app_version: this.defaultAppVersion,
      }),
    });

    if (entitlement.user.id !== this.authenticatedUserId) {
      this.clearCachedEntitlement();
      throw new ApiClientError("Entitlement user does not match the active session.", "protocol", null, "ENTITLEMENT_USER_MISMATCH");
    }
    this.saveCachedEntitlement(entitlement);
    return entitlement;
  }

  /**
   * Release current device from the active license.
   * Canonical endpoint: /licenses/release (frees device slot, does not revoke license).
   */
  async deactivateDevice(): Promise<boolean> {
    if (!this.hasAuthenticatedSession()) {
      throw new ApiClientError("Sign in before releasing a device.", "protocol", null, "AUTH_REQUIRED");
    }
    const deviceId = this.getDeviceId();
    try {
      const result = await this.fetchWithTimeout<{ released?: boolean; deactivated?: boolean }>("/licenses/release", {
        method: "POST",
        body: JSON.stringify({
          device_identifier: deviceId,
        }),
      });
      const released = Boolean(result.released || result.deactivated);
      if (released) this.clearCachedEntitlement();
      return released;
    } catch (err: any) {
      // Compatibility fallback if backend only exposes /licenses/deactivate
      if (err instanceof ApiClientError && err.status === 404) {
        const result = await this.fetchWithTimeout<{ deactivated: boolean }>("/licenses/deactivate", {
          method: "POST",
          body: JSON.stringify({
            device_identifier: deviceId,
          }),
        });
        if (result.deactivated) this.clearCachedEntitlement();
        return result.deactivated;
      }
      throw err;
    }
  }

  /**
   * Submits a user-initiated bug report (Phase J).
   * Auth identity comes from this client's Bearer token (server-derived);
   * user_id is never sent. Anonymous mode omits Authorization entirely
   * (per-call skipAuth — no token swap, safe under concurrency).
   * Logs only operational metadata, never payload/headers/contact details.
   */
  async submitBugReport(payload: BugReportSubmitPayload, options?: { anonymous?: boolean }): Promise<BugReportSubmitResult> {
    try {
      return await this.fetchWithTimeout<BugReportSubmitResult>("/bugs", {
        method: "POST",
        body: JSON.stringify(buildBugReportBody(payload, options)),
        ...(options?.anonymous ? { skipAuth: true } : {}),
      });
    } catch (err: any) {
      console.warn("[apiClient] bug report submit failed:", err?.code || err?.status || "transport");
      throw err;
    }
  }

  /**
   * Submits user rating and feedback to the server.
   */
  async submitFeedback(payload: { rating: number; comment?: string; display_name?: string }): Promise<{ id: string; message: string }> {
    return this.fetchWithTimeout<{ id: string; message: string }>("/feedback", {
      method: "POST",
      body: JSON.stringify({
        rating: payload.rating,
        comment: payload.comment,
        display_name: payload.display_name,
        platform: process.platform,
        app_version: this.defaultAppVersion,
      }),
    });
  }

  async startStudioSession(): Promise<StudioSessionStartResponse> {
    return this.fetchWithTimeout<StudioSessionStartResponse>("/studio/quota/session/start", {
      method: "POST",
    });
  }

  async getStudioQuotaStatus(): Promise<StudioQuotaStatus> {
    return this.fetchWithTimeout<StudioQuotaStatus>("/studio/quota/status");
  }

  /** Credits today's winstreak from ordinary app usage (no studio quota used). */
  async touchStudioStreak(): Promise<StudioQuotaStatus> {
    return this.fetchWithTimeout<StudioQuotaStatus>("/studio/quota/streak/touch", {
      method: "POST",
    });
  }
}

export interface BugReportSubmitPayload {
  category: "BUG" | "CRASH" | "AUTH" | "PERFORMANCE" | "OTHER";
  title: string;
  description: string;
  contact_email?: string | null;
  app_version?: string | null;
  platform?: string | null;
  os_info?: string | null;
  diagnostics?: Record<string, unknown> | null;
  anonymous_reason?: "LOGIN_FAILURE" | "OAUTH_FAILURE" | "STARTUP_FAILURE" | "CRASH_BEFORE_AUTH";
}

export interface BugReportSubmitResult {
  id: string;
  status: string;
  created_at: number;
}

/**
 * Build the exact POST /api/v1/bugs body (pure, unit-testable).
 * user_id/status/admin_notes are never emitted; diagnostics omitted (not {})
 * when the user opts out; anonymous_reason only on the explicit anonymous path.
 */
export function buildBugReportBody(
  payload: BugReportSubmitPayload,
  options?: { anonymous?: boolean },
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    category: payload.category,
    title: payload.title,
    description: payload.description,
  };
  if (payload.contact_email) body.contact_email = payload.contact_email;
  if (payload.app_version) body.app_version = payload.app_version;
  if (payload.platform) body.platform = payload.platform;
  if (payload.os_info) body.os_info = payload.os_info;
  if (payload.diagnostics !== undefined && payload.diagnostics !== null) body.diagnostics = payload.diagnostics;
  if (options?.anonymous && payload.anonymous_reason) body.anonymous_reason = payload.anonymous_reason;
  return body;
}

export const apiClient = new ApiClient();
