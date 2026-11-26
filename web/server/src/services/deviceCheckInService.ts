import Database from "better-sqlite3";
import { v4 as uuidv4 } from "uuid";
import { DeviceEntity, LicenseEntity } from "../../../../shared/api-types.js";
import { AppError } from "../middleware/errorHandler.js";
import { DeviceRepository } from "../repositories/deviceRepository.js";
import { LicenseRepository } from "../repositories/licenseRepository.js";
import { PlanRepository } from "../repositories/planRepository.js";
import { EntitlementService, OFFICIAL_LIMITS } from "./entitlementService.js";

export interface DeviceCheckInInput {
  userId: string;
  license: LicenseEntity | null;
  deviceIdentifier: string;
  deviceName?: string;
  platform?: string;
  architecture?: string;
  appVersion?: string;
}

export interface DeviceCheckInResult {
  device: DeviceEntity;
  license: LicenseEntity | null;
  activeCount: number;
  limit: number;
}

/**
 * The only server-side path allowed to create or reactivate a device slot.
 * All callers execute under BEGIN IMMEDIATE so the capacity check and write
 * are serialized even when several desktop check-ins arrive together.
 */
export class DeviceCheckInService {
  private entitlements: EntitlementService;

  constructor(
    private db: Database.Database,
    private devices: DeviceRepository,
    private licenses: LicenseRepository,
    plans: PlanRepository,
  ) {
    this.entitlements = new EntitlementService(plans);
  }

  checkIn(input: DeviceCheckInInput): DeviceCheckInResult {
    try {
      return this.db.transaction(() => this.checkInWithinTransaction(input)).immediate();
    } catch (error) {
      // A denied transaction rolls its writes back. Reconcile the derived
      // counter in a separate tiny transaction so operational/admin views do
      // not keep a stale value after a full-capacity denial.
      if (error instanceof AppError && error.code === "ACTIVATION_LIMIT_REACHED" && input.license) {
        this.db.transaction(() => {
          this.licenses.setActivatedDevices(
            input.license!.id,
            this.devices.countActiveByLicense(input.license!.id),
          );
        }).immediate();
      }
      throw error;
    }
  }

  checkInWithinTransaction(input: DeviceCheckInInput): DeviceCheckInResult {
    const identifier = typeof input.deviceIdentifier === "string" ? input.deviceIdentifier.trim() : "";
    if (!identifier || identifier.length > 256) {
      throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "A valid device identifier is required.");
    }

    const license = input.license ? this.licenses.findById(input.license.id) : null;
    if (license) {
      if (license.user_id !== input.userId) {
        throw new AppError(403, "LICENSE_ALREADY_ASSIGNED", "License is assigned to another user account.");
      }
      if (license.status !== "ACTIVE") {
        throw new AppError(403, `LICENSE_${license.status}`, `License is ${license.status.toLowerCase()}.`);
      }
      if (this.entitlements.isLicenseEffectivelyExpired(license)) {
        throw new AppError(400, "LICENSE_EXPIRED", "License has expired.");
      }
      if (!Number.isSafeInteger(license.activation_limit) || license.activation_limit < 1) {
        throw new AppError(500, "INVALID_LICENSE_CONFIGURATION", "License device limit is invalid.");
      }

      // Auto-cleanup stale devices (>30 days no heartbeat) before capacity check
      const STALE_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000;
      const now = Date.now();
      const activeDevices = this.devices.findByLicenseId(license.id);
      let releasedAny = false;
      for (const d of activeDevices) {
        if (d.device_identifier !== identifier && (now - (d.last_seen_at || 0)) > STALE_THRESHOLD_MS) {
          this.devices.markReleased(d.id, now);
          releasedAny = true;
        }
      }
      if (releasedAny) {
        this.licenses.setActivatedDevices(license.id, this.devices.countActiveByLicense(license.id));
      }
    }

    const existing = this.devices.findByUserAndIdentifier(input.userId, identifier);
    const targetLicenseId = license?.id ?? null;
    const alreadyOccupiesTarget = Boolean(
      existing
      && existing.status === "ACTIVE"
      && existing.license_id === targetLicenseId
    );
    const currentCount = license
      ? this.devices.countActiveByLicense(license.id)
      : this.devices.countActiveUnlicensedByUser(input.userId);
    const limit = license?.activation_limit ?? OFFICIAL_LIMITS.FREE.devices;

    // A heartbeat for the same active device never consumes another slot.
    if (!alreadyOccupiesTarget && currentCount >= limit) {
      if (license) this.licenses.setActivatedDevices(license.id, currentCount);
      throw new AppError(
        400,
        "ACTIVATION_LIMIT_REACHED",
        license
          ? `License activation limit of ${limit} devices reached. Release another device from the account portal and try again.`
          : `The FREE plan supports ${limit} active device per account. Release the other device from the account portal and try again.`,
      );
    }

    const previousLicenseId = existing?.status === "ACTIVE" ? existing.license_id : null;
    const device = this.devices.upsertAuthorized({
      id: existing?.id || `dev_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
      user_id: input.userId,
      license_id: targetLicenseId,
      device_identifier: identifier,
      device_name: input.deviceName || "Windows Desktop",
      platform: input.platform || "win32",
      architecture: input.architecture || "x64",
      application_version: input.appVersion || "1.0.0",
    });

    if (previousLicenseId && previousLicenseId !== targetLicenseId) {
      this.licenses.setActivatedDevices(previousLicenseId, this.devices.countActiveByLicense(previousLicenseId));
    }
    const activeCount = license
      ? this.devices.countActiveByLicense(license.id)
      : this.devices.countActiveUnlicensedByUser(input.userId);
    if (license) this.licenses.setActivatedDevices(license.id, activeCount);

    return {
      device,
      license: license ? this.licenses.findById(license.id)! : null,
      activeCount,
      limit,
    };
  }
}
