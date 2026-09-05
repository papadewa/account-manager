import fs from "fs";
import path from "path";
import { v4 as uuidv4 } from "uuid";
import { getSettingsDir } from "../portable.js";
import { getDesktopEndpoints } from "../config/desktopEndpoints.js";
import {
  EntitlementPayload, 
  UpdateManifest, 
  ApiResponse,
  UserEntity
} from "../../../shared/api-types.js";

/**
 * Desktop API Client Layer
 * 
 * Strict Principle:
 * - Local-First & Zero Credential: Never sends local browser profile paths, cookies, or website passwords.
 * - Non-Invasive Device ID: Uses app-generated UUID stored in portable Data/settings/device_id.txt.
 * - Offline Resilience: Caches verified entitlement locally; never locks out local workspace on network failure.
 * - Grace Period: Configurable offline grace period mechanism (duration is BUSINESS RULE: TBD).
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

interface EntitlementCacheRecord {
  user_id: string;
  entitlement: EntitlementPayload;
}

export class ApiClient {
  private baseUrl: string;
  private token: string | null = null;
  private authenticatedUserId: string | null = null;
  private timeoutMs: number = 8000;
  private settingsDirOverride: string | null;
  // Configurable offline grace period duration (BUSINESS RULE: TBD)
  public gracePeriodMs: number = 14 * 24 * 60 * 60 * 1000;

  constructor(customBaseUrl?: string, customSettingsDir?: string) {
    const appVersion = (() => {
      try {
        return (require("electron") as typeof import("electron")).app?.getVersion?.() || "0.0.0";
      } catch {
        return "0.0.0";
      }
    })();
    this.baseUrl = customBaseUrl || getDesktopEndpoints().API;
    this.settingsDirOverride = customSettingsDir || null;
    this.defaultAppVersion = appVersion;
  }

  private getSettingsDirectory(): string {
    return this.settingsDirOverride || getSettingsDir();
  }

  setBaseUrl(url: string): void {
    this.baseUrl = url.replace(/\/$/, "");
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
    // Remove a cache belonging to a different account, including legacy
    // unscoped cache files that cannot be trusted after this hardening gate.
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

  hasAuthenticatedSession(): boolean {
    return Boolean(this.token && this.authenticatedUserId);
  }

  /**
   * Non-invasive Persistent Device Identifier
   * Saved in <PortableRoot>/Data/settings/device_id.txt
   */
  getDeviceId(): string {
    const idPath = path.join(this.getSettingsDirectory(), "device_id.txt");
    try {
      if (fs.existsSync(idPath)) {
        const id = fs.readFileSync(idPath, "utf-8").trim();
        if (id.length >= 16) return id;
      }
      fs.mkdirSync(path.dirname(idPath), { recursive: true });
      const newId = `dev_${uuidv4().replace(/-/g, "")}`;
      fs.writeFileSync(idPath, newId, "utf-8");
      return newId;
    } catch {
      return `dev_${uuidv4().replace(/-/g, "")}`;
    }
  }

  /**
   * Local Entitlement Cache
   */
  getEntitlementCachePath(): string {
    return path.join(this.getSettingsDirectory(), "entitlement_cache.json");
  }

  private readCacheRecord(): EntitlementCacheRecord | null {
    const p = this.getEntitlementCachePath();
    if (!fs.existsSync(p)) return null;
    const parsed = JSON.parse(fs.readFileSync(p, "utf-8")) as Partial<EntitlementCacheRecord>;
    if (!parsed || typeof parsed.user_id !== "string" || !parsed.entitlement) return null;
    return parsed as EntitlementCacheRecord;
  }

  getCachedEntitlement(): EntitlementPayload | null {
    if (!this.authenticatedUserId) return null;
    try {
      const record = this.readCacheRecord();
      if (record?.user_id === this.authenticatedUserId && record.entitlement.user.id === this.authenticatedUserId) {
        return record.entitlement;
      }
    } catch {}
    return null;
  }

  /**
   * Authoritative effective entitlement.
   * If a valid session with cached entitlement exists, return it.
   * Otherwise, return the standard default FREE fallback entitlement.
   */
  getEffectiveEntitlement(): EntitlementPayload {
    const cached = this.getCachedEntitlement();
    if (cached) return cached;
    return this.getDefaultFallbackEntitlement();
  }

  saveCachedEntitlement(entitlement: EntitlementPayload): void {
    if (!this.authenticatedUserId || entitlement.user.id !== this.authenticatedUserId) {
      console.warn("[apiClient] refused to cache entitlement outside its authenticated user session.");
      return;
    }
    try {
      const p = this.getEntitlementCachePath();
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const tmp = p + ".tmp";
      const record: EntitlementCacheRecord = {
        user_id: this.authenticatedUserId,
        entitlement,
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

  private async fetchWithTimeout<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Device-Id": this.getDeviceId(),
      "X-App-Version": this.defaultAppVersion,
      ...(options.headers as Record<string, string> || {}),
    };

    if (this.token) {
      headers["Authorization"] = `Bearer ${this.token}`;
    }

    try {
      const res = await fetch(url, {
        ...options,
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
   * Verify license and retrieve authoritative entitlement
   * Handles offline grace period and clock rollback checks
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
        }),
      });

      if (entitlement.user.id !== this.authenticatedUserId) {
        this.clearCachedEntitlement();
        throw new ApiClientError("Entitlement user does not match the active session.", "protocol", null, "ENTITLEMENT_USER_MISMATCH");
      }
      this.saveCachedEntitlement(entitlement);
      return entitlement;
    } catch (err: any) {
      // HTTP responses are authoritative. 401/403, device-limit denials and
      // server failures must never be converted into a cached PRO response.
      if (!(err instanceof ApiClientError) || err.kind !== "transport") {
        this.clearCachedEntitlement();
        throw err;
      }
      // Offline fallback: inspect cached entitlement
      const cached = this.getCachedEntitlement();
      if (cached) {
        const now = Date.now();
        
        // Clock Rollback Detection
        if (now < (cached.verified_at - 60000)) {
          console.warn("[apiClient] Clock rollback detected. Enforcing fallback entitlement.");
          return this.getDefaultFallbackEntitlement(cached.user);
        }

        // Grace Period Evaluation (duration is configurable / BUSINESS RULE: TBD)
        const isWithinGracePeriod = (now - cached.verified_at) <= this.gracePeriodMs;
        if (isWithinGracePeriod) {
          return cached;
        } else {
          console.warn("[apiClient] Offline grace period expired. Falling back to default.");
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
   * Default fallback entitlement (Local-First fallback when offline/unauthenticated)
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
        extension_management: false,
        max_groups: 5, 
        max_accounts: 10, 
        max_presets: 1,
        max_devices: 1 
      },
      verified_at: Date.now(),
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
        app_version: "1.0.0",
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
   * Deactivate current device
   */
  async deactivateDevice(): Promise<boolean> {
    if (!this.hasAuthenticatedSession()) {
      throw new ApiClientError("Sign in before releasing a device.", "protocol", null, "AUTH_REQUIRED");
    }
    const deviceId = this.getDeviceId();
    const result = await this.fetchWithTimeout<{ deactivated: boolean }>("/licenses/deactivate", {
      method: "POST",
      body: JSON.stringify({
        device_identifier: deviceId,
      }),
    });
    if (result.deactivated) this.clearCachedEntitlement();
    return result.deactivated;
  }
}

export const apiClient = new ApiClient();
