/**
 * DEV-ONLY local entitlement override. NEVER AUTHORITATIVE.
 *
 * Purpose: let an unpackaged local development runtime expose PRO-only
 * UI/capabilities for capability testing without a real PRO account.
 *
 * What it is NOT: a license, subscription, device activation, offline
 * cache entry, backend override, or license-key bypass. It only overlays
 * the in-memory effective capability returned to local feature gating.
 * It never writes to settings, Data/, offline cache, device records,
 * license tables, or the server, and no backend payload is derived from it.
 *
 * Activation requires ALL of:
 *   - devRuntime === true, supplied once at startup by the main process
 *     from its existing unpackaged check (app.isPackaged is read there via
 *     the static Electron import, which the compiled ESM main process
 *     supports; this loader performs no Electron API access at all)
 *   - explicit per-launch opt-in: ACCOUNT_MANAGER_DEV_PRO === "1"
 *     (START-DEV-PRO.bat; the normal shortcut never sets it)
 *   - process.env.NODE_ENV !== "production" (independent backstop)
 *   - a valid local-dev/entitlement.override.json under the repo root
 *     with the exact minimal schema { "plan": "PRO" }
 * Anything else (missing/malformed/unsupported/oversized file, sensitive
 * keys present) falls back to normal entitlement with no crash.
 */

import fs from "fs";
import path from "path";
import type { EntitlementPayload } from "../../../shared/api-types.js";

export const LOCAL_DEV_OVERRIDE_DIRNAME = "local-dev";
export const LOCAL_DEV_OVERRIDE_FILENAME = "entitlement.override.json";
const MAX_OVERRIDE_BYTES = 1024;

// Keys that must never appear in the override file. Their presence means
// the file is not the benign dev schema (possible secret smuggling), so
// the override stays inactive.
const SENSITIVE_KEY_PATTERN =
  /(secret|password|passwd|token|private[_-]?key|api[_-]?key|license[_-]?key|database_url|jwt|session|encryption|backup|auth|bearer|cookie|credit|card)/i;

export interface LocalDevOverrideGate {
  /** True only when set by the main process from its unpackaged check. */
  devRuntime: boolean;
  /** True only with explicit per-launch opt-in (ACCOUNT_MANAGER_DEV_PRO). */
  optIn: boolean;
  nodeEnv?: string;
}

/**
 * All conditions required; no single boolean is trusted alone.
 * NOTE: this function performs no Electron API access by design (the
 * compiled ESM main process has no dynamic require); the main process
 * supplies devRuntime once at startup from its static app import.
 */
export function isLocalDevOverrideAllowed(gate: LocalDevOverrideGate): boolean {
  return gate.devRuntime === true && gate.optIn === true && gate.nodeEnv !== "production";
}

/** Reads the explicit per-launch opt-in without ever printing its value. */
export function isLocalDevOptedIn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ACCOUNT_MANAGER_DEV_PRO === "1";
}

export interface LocalDevOverride {
  plan: "PRO";
}

/**
 * Read + strictly validate the override. Returns the minimal activation
 * record, or undefined for every non-qualifying case (missing file,
 * oversized, malformed JSON, non-object, wrong/unsupported plan,
 * sensitive keys present, disallowed runtime).
 */
export function readLocalDevEntitlementOverride(
  gate: LocalDevOverrideGate,
  rootDir?: string,
): LocalDevOverride | undefined {
  if (!isLocalDevOverrideAllowed(gate)) return undefined;
  const root = rootDir ?? process.cwd();
  const file = path.join(root, LOCAL_DEV_OVERRIDE_DIRNAME, LOCAL_DEV_OVERRIDE_FILENAME);
  let raw: string;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_OVERRIDE_BYTES) return undefined;
    raw = fs.readFileSync(file, "utf-8");
  } catch {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const rec = parsed as Record<string, unknown>;
  if (rec.plan !== "PRO") return undefined;
  for (const key of Object.keys(rec)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) return undefined;
  }
  return { plan: "PRO" };
}

/**
 * Overlay PRO capability onto an authoritative base WITHOUT mutating it:
 * user/device identity, cache records, and server state pass through
 * untouched; only license/limits/features flip to PRO semantics.
 */
export function applyLocalDevProCapability(base: EntitlementPayload): EntitlementPayload {
  return {
    ...base,
    license: {
      plan: "PRO",
      licenseType: "SUBSCRIPTION",
      status: "ACTIVE",
      activatedAt: null,
      expiresAt: null,
    },
    limits: { accounts: null, groups: null, presets: null, devices: null },
    features: {
      unlimited_groups: true,
      unlimited_accounts: true,
      unlimited_presets: true,
      unlimited_devices: true,
      extension_management: true,
      max_groups: null,
      max_accounts: null,
      max_presets: null,
      max_devices: null,
    },
    verified_at: base.verified_at,
  };
}
