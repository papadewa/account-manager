import { PostgresDatabase, SqlClient } from "../postgres.js";
import { v4 as uuidv4 } from "uuid";
import { DeviceEntity, LicenseEntity } from "../../../../../shared/api-types.js";
import { AppError } from "../../middleware/errorHandler.js";
import { PostgresDeviceRepository } from "../repositories/deviceRepository.js";
import { PostgresLicenseRepository } from "../repositories/licenseRepository.js";
import { PostgresPlanRepository } from "../repositories/planRepository.js";
import { PostgresUserRepository } from "../repositories/userRepository.js";
import { EntitlementService, OFFICIAL_LIMITS } from "../../services/entitlementService.js";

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

export class PostgresDeviceCheckInService {
  private entitlements: EntitlementService;

  constructor(
    private postgres: PostgresDatabase,
    private devices: PostgresDeviceRepository,
    private licenses: PostgresLicenseRepository,
    planRepo: PostgresPlanRepository,
    private users: PostgresUserRepository
  ) {
    this.entitlements = new EntitlementService(planRepo.toSyncLookup());
  }

  async checkIn(input: DeviceCheckInInput): Promise<DeviceCheckInResult> {
    try {
      return await this.postgres.transaction(async (tx) => {
        return await this.checkInWithinTransaction(input, tx);
      });
    } catch (error) {
      if (error instanceof AppError && error.code === "ACTIVATION_LIMIT_REACHED" && input.license) {
        try {
          await this.postgres.transaction(async (tx) => {
            const currentCount = await this.devices.countActiveByLicense(input.license!.id, tx);
            await this.licenses.setActivatedDevices(input.license!.id, currentCount, tx);
          });
        } catch {
          // Ignore secondary reconciliation failure
        }
      }
      throw error;
    }
  }

  async checkInWithinTransaction(input: DeviceCheckInInput, tx: SqlClient): Promise<DeviceCheckInResult> {
    const identifier = typeof input.deviceIdentifier === "string" ? input.deviceIdentifier.trim() : "";
    if (!identifier || identifier.length > 256) {
      throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "A valid device identifier is required.");
    }

    let license: LicenseEntity | null = null;
    if (input.license) {
      // Level 1: Row lock on target license serializes capacity check
      license = await this.licenses.findByIdForUpdate(input.license.id, tx);
      if (!license) {
        throw new AppError(404, "LICENSE_NOT_FOUND", "License could not be found.");
      }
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
      const activeDevices = await this.devices.findByLicenseId(license.id, tx);
      let releasedAny = false;
      for (const d of activeDevices) {
        if (d.device_identifier !== identifier && (now - (d.last_seen_at || 0)) > STALE_THRESHOLD_MS) {
          await this.devices.markReleased(d.id, now, tx);
          releasedAny = true;
        }
      }
      if (releasedAny) {
        const count = await this.devices.countActiveByLicense(license.id, tx);
        await this.licenses.setActivatedDevices(license.id, count, tx);
      }
    } else {
      // Level 6: Row lock on user row when checking in under FREE plan (no license)
      await this.users.findByIdForUpdate(input.userId, tx);
    }

    const existing = await this.devices.findByUserAndIdentifier(input.userId, identifier, tx);
    const targetLicenseId = license?.id ?? null;
    const alreadyOccupiesTarget = Boolean(
      existing &&
      existing.status === "ACTIVE" &&
      existing.license_id === targetLicenseId
    );

    const currentCount = license
      ? await this.devices.countActiveByLicense(license.id, tx)
      : await this.devices.countActiveUnlicensedByUser(input.userId, tx);
    const limit = license?.activation_limit ?? OFFICIAL_LIMITS.FREE.devices;

    // A heartbeat for the same active device never consumes another slot.
    if (!alreadyOccupiesTarget && currentCount >= limit) {
      if (license) await this.licenses.setActivatedDevices(license.id, currentCount, tx);
      throw new AppError(
        400,
        "ACTIVATION_LIMIT_REACHED",
        license
          ? `License activation limit of ${limit} devices reached. Release another device from the account portal and try again.`
          : `The FREE plan supports ${limit} active device per account. Release the other device from the account portal and try again.`
      );
    }

    const previousLicenseId = existing?.status === "ACTIVE" ? existing.license_id : null;
    const device = await this.devices.upsertAuthorized({
      id: existing?.id || `dev_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
      user_id: input.userId,
      license_id: targetLicenseId,
      device_identifier: identifier,
      device_name: input.deviceName || "Windows Desktop",
      platform: input.platform || "win32",
      architecture: input.architecture || "x64",
      application_version: input.appVersion || "1.0.0",
    }, tx);

    if (previousLicenseId && previousLicenseId !== targetLicenseId) {
      const prevCount = await this.devices.countActiveByLicense(previousLicenseId, tx);
      await this.licenses.setActivatedDevices(previousLicenseId, prevCount, tx);
    }
    const activeCount = license
      ? await this.devices.countActiveByLicense(license.id, tx)
      : await this.devices.countActiveUnlicensedByUser(input.userId, tx);
    if (license) {
      await this.licenses.setActivatedDevices(license.id, activeCount, tx);
    }

    return {
      device,
      license: license ? (await this.licenses.findById(license.id, tx))! : null,
      activeCount,
      limit,
    };
  }
}
