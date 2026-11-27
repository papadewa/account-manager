import { 
  EntitlementPayload, 
  EntitlementLimits,
  LicenseEntity, 
  PlanEntity, 
  UserEntity, 
  UserRole, 
  LicenseStatus,
  LicenseType,
  PlanCode,
  DeviceStatus 
} from "../../../../shared/api-types.js";
import { PlanRepository } from "../repositories/planRepository.js";
import { AppError } from "../middleware/errorHandler.js";

/** Subscription duration in milliseconds (30 days). Configurable constant — legacy fallback for pre-Phase 11 unactivated subscriptions. */
export const SUBSCRIPTION_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Calculates calendar-based expiration with deterministic end-of-month clamping.
 * - MONTHLY: exactly 1 calendar month from activation date (e.g. Jan 31 -> Feb 28/29; Aug 31 -> Sep 30)
 * - YEARLY: exactly 1 calendar year from activation date (e.g. Feb 29 -> Feb 28)
 */
export function calculateSubscriptionExpiry(activatedAt: number, cycle: "MONTHLY" | "YEARLY"): number {
  const date = new Date(activatedAt);
  const startDay = date.getUTCDate();
  const startMonth = date.getUTCMonth();
  const startYear = date.getUTCFullYear();
  const startHours = date.getUTCHours();
  const startMinutes = date.getUTCMinutes();
  const startSeconds = date.getUTCSeconds();
  const startMs = date.getUTCMilliseconds();

  if (cycle === "MONTHLY") {
    const targetMonth = (startMonth + 1) % 12;
    const targetYear = startYear + Math.floor((startMonth + 1) / 12);
    const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    const clampedDay = Math.min(startDay, daysInTargetMonth);
    return Date.UTC(targetYear, targetMonth, clampedDay, startHours, startMinutes, startSeconds, startMs);
  } else {
    const targetYear = startYear + 1;
    const daysInTargetMonth = new Date(Date.UTC(targetYear, startMonth + 1, 0)).getUTCDate();
    const clampedDay = Math.min(startDay, daysInTargetMonth);
    return Date.UTC(targetYear, startMonth, clampedDay, startHours, startMinutes, startSeconds, startMs);
  }
}

/**
 * Official Phase 10 Resource Limits Constants
 * FREE: accounts = 10, groups = 5, presets = 1, devices = 1
 * PRO (Subscription & Lifetime): content resources are unlimited. Device
 * capacity is resolved from each license's activation_limit at runtime.
 */
export const OFFICIAL_LIMITS = {
  FREE: {
    accounts: 10,
    groups: 5,
    presets: 1,
    devices: 1,
  },
  PRO: {
    accounts: null,
    groups: null,
    presets: null,
    devices: null,
  },
} as const;

/**
 * Entitlement Service — Centralized Entitlement & Policy Resolver Engine (Phase 9 & 10)
 * 
 * Strict Principle:
 * - The SERVER is the authoritative source for feature entitlement and resource limit decisions.
 * - plan: FREE | PRO  (which plan the user has)
 * - license_type: FREE | SUBSCRIPTION | LIFETIME  (how they purchased it)
 * - PRO Subscription & PRO Lifetime have unlimited content resources while
 *   devices always use the license-specific activation_limit.
 * - Expiration check uses server time. Expired subscription loses PRO and reverts to FREE limits.
 */
export interface PlanLookup {
  findById(id: string): PlanEntity | null;
  findByCode(code: PlanCode): PlanEntity | null;
}

export class EntitlementService {
  constructor(private planRepo: PlanLookup) {}

  /**
   * Checks whether a SUBSCRIPTION license is effectively expired using SERVER time.
   * Only applies time-based expiry to SUBSCRIPTION licenses with a non-null expires_at.
   * REVOKED and SUSPENDED are NOT treated as expired — they have distinct semantics.
   * LIFETIME licenses (expires_at = NULL) are never expired.
   */
  isLicenseEffectivelyExpired(license: LicenseEntity): boolean {
    // Only SUBSCRIPTION licenses can time-expire
    if (license.license_type === "SUBSCRIPTION" && license.expires_at !== null) {
      if (Date.now() >= license.expires_at) return true;
    }
    // Already marked EXPIRED by a prior server check
    if (license.status === "EXPIRED") return true;
    return false;
  }

  /**
   * Deterministic current-license selection shared by portal and future API use.
   * Valid ACTIVE LIFETIME wins over valid ACTIVE SUBSCRIPTION, then FREE.
   * Ties prefer the farthest expiry, latest activation, latest creation, then id.
   */
  selectCurrentLicense(licenses: LicenseEntity[], now = Date.now()): LicenseEntity | null {
    const valid = licenses.filter(license => {
      if (license.status !== "ACTIVE") return false;
      if (license.license_type === "SUBSCRIPTION" && license.expires_at !== null && now >= license.expires_at) return false;
      return true;
    });
    const priority: Record<LicenseType, number> = { FREE: 1, SUBSCRIPTION: 2, LIFETIME: 3 };
    return [...valid].sort((a, b) =>
      priority[b.license_type] - priority[a.license_type]
      || (b.expires_at ?? Number.MAX_SAFE_INTEGER) - (a.expires_at ?? Number.MAX_SAFE_INTEGER)
      || (b.activated_at ?? 0) - (a.activated_at ?? 0)
      || b.created_at - a.created_at
      || a.id.localeCompare(b.id)
    )[0] || null;
  }

  /**
   * Resolves the authoritative EntitlementPayload for a given user, license, and device.
   * This is the single source of truth for all feature and resource limit decisions.
   */
  resolveEntitlement(params: {
    user: { id: string; email: string; display_name: string; role: UserRole };
    license: LicenseEntity | null;
    deviceId: string;
    deviceStatus?: DeviceStatus;
    deviceRegistered?: boolean;
    customPlanCode?: string;
  }): EntitlementPayload {
    const { user, license, deviceId, deviceStatus = "ACTIVE", deviceRegistered, customPlanCode } = params;

    let plan: PlanEntity | null = null;
    let effectiveLicense = license;

    // Perform server-side expiry evaluation (do not trust stored status alone)
    if (effectiveLicense && this.isLicenseEffectivelyExpired(effectiveLicense)) {
      effectiveLicense = { ...effectiveLicense, status: "EXPIRED" };
    }

    if (customPlanCode) {
      plan = this.planRepo.findByCode(customPlanCode);
    } else if (effectiveLicense && effectiveLicense.status === "ACTIVE") {
      plan = this.planRepo.findById(effectiveLicense.plan_id);
      if (effectiveLicense.license_type !== "FREE" && (!plan || plan.code === "FREE")) {
        // A valid paid SUBSCRIPTION/LIFETIME license is PRO by contract. A missing
        // plan record (partial plan sync) or a stale plan_id pointing at the FREE
        // plan must never downgrade it, otherwise the portal shows PRO while the
        // desktop reports FREE for the same account.
        plan = this.planRepo.findByCode("PRO") || plan;
      }
    }

    // Default fallback to FREE plan if no active license or plan not found
    if (!plan) {
      plan = this.planRepo.findByCode("FREE") || {
        id: "plan_free_fallback",
        name: "Starter Free",
        code: "FREE",
        description: "Free default plan",
        max_devices: OFFICIAL_LIMITS.FREE.devices,
        max_groups: OFFICIAL_LIMITS.FREE.groups,
        max_accounts: OFFICIAL_LIMITS.FREE.accounts,
        max_presets: OFFICIAL_LIMITS.FREE.presets,
        status: "ACTIVE",
        created_at: 0,
        updated_at: 0,
      };
    }

    const isLicenseActive = effectiveLicense ? effectiveLicense.status === "ACTIVE" : false;
    const isPro = plan.code !== "FREE" && isLicenseActive;

    // Determine license_type for response
    const licenseType: LicenseType = effectiveLicense ? effectiveLicense.license_type : "FREE";
    const licenseStatus: LicenseStatus = effectiveLicense ? effectiveLicense.status : "ACTIVE";
    const activatedAt = effectiveLicense ? effectiveLicense.activated_at : null;
    const expiresAt = effectiveLicense ? effectiveLicense.expires_at : null;

    // Official Phase 10 Resource Limits:
    // FREE: accounts: 10, groups: 5, presets: 1, devices: 1
    // PRO content resources remain unlimited, but devices are per-license.
    const limits: EntitlementLimits = isPro
      ? { ...OFFICIAL_LIMITS.PRO, devices: effectiveLicense!.activation_limit }
      : { ...OFFICIAL_LIMITS.FREE };

    return {
      user: {
        id: user.id,
        email: user.email,
        display_name: user.display_name,
        role: user.role,
      },
      license: {
        plan: plan.code,
        licenseType,
        status: licenseStatus,
        activatedAt,
        expiresAt,
      },
      device: {
        device_id: deviceId,
        status: deviceStatus,
        registered: deviceRegistered ?? Boolean(deviceId && deviceId !== "device_unknown"),
      },
      limits,
      features: {
        unlimited_groups: limits.groups === null,
        unlimited_accounts: limits.accounts === null,
        unlimited_presets: limits.presets === null,
        unlimited_devices: false,
        // Policy: managing browser extensions is part of the app for every plan.
        // PRO sells capacity, extra tabs and Creative Studio time, not the
        // extension manager, so this flag never signals a plan tier.
        extension_management: true,
        max_groups: limits.groups,
        max_accounts: limits.accounts,
        max_presets: limits.presets,
        max_devices: limits.devices,
      },
      verified_at: Date.now(),
    };
  }

  /**
   * Evaluates if a new device activation is allowed under the license limit.
   * FREE = max 1 device. Every active PRO license uses its explicit
   * activation_limit, including legacy high-capacity licenses.
   */
  canActivateDevice(license: LicenseEntity | null, currentActiveCount: number): boolean {
    if (!license) {
      return currentActiveCount < OFFICIAL_LIMITS.FREE.devices;
    }
    if (license.status !== "ACTIVE" && license.status !== "INACTIVE") {
      return currentActiveCount < OFFICIAL_LIMITS.FREE.devices;
    }
    if (this.isLicenseEffectivelyExpired(license)) {
      return currentActiveCount < OFFICIAL_LIMITS.FREE.devices;
    }
    return Number.isSafeInteger(license.activation_limit)
      && license.activation_limit > 0
      && currentActiveCount < license.activation_limit;
  }

  /**
   * Checks whether a resource creation is allowed against current count and user's license.
   */
  checkLimit(
    resource: "accounts" | "groups" | "presets" | "devices",
    currentCount: number,
    license?: LicenseEntity | null
  ): { allowed: boolean; limit: number | null; error?: string } {
    const isLicenseActive = license && license.status === "ACTIVE" && !this.isLicenseEffectivelyExpired(license);
    const isPro = Boolean(isLicenseActive);

    const limit = isPro
      ? (resource === "devices" ? license!.activation_limit : null)
      : OFFICIAL_LIMITS.FREE[resource];
    if (limit === null) {
      return { allowed: true, limit: null };
    }

    if (currentCount >= limit) {
      const resourceLabels: Record<string, string> = {
        accounts: "Account",
        groups: "Group",
        presets: "Preset",
        devices: "Device",
      };
      return {
        allowed: false,
        limit,
        error: `${resourceLabels[resource] || "Resource"} limit reached.`,
      };
    }

    return { allowed: true, limit };
  }

  /**
   * Enforces resource limit. Throws 403 ENTITLEMENT_LIMIT_REACHED if currentCount >= limit.
   */
  enforceLimit(
    resource: "accounts" | "groups" | "presets" | "devices",
    currentCount: number,
    license?: LicenseEntity | null
  ): void {
    const check = this.checkLimit(resource, currentCount, license);
    if (!check.allowed) {
      throw new AppError(403, "ENTITLEMENT_LIMIT_REACHED", check.error || "Resource limit reached.");
    }
  }
}
