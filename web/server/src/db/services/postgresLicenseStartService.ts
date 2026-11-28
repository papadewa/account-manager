import { PostgresDatabase, SqlClient } from "../postgres.js";
import { EntitlementPayload, LicenseEntity, UserEntity } from "../../../../../shared/api-types.js";
import { AppError } from "../../middleware/errorHandler.js";
import { PostgresAuditRepository } from "../repositories/auditRepository.js";
import { PostgresDeviceRepository } from "../repositories/deviceRepository.js";
import { PostgresLicenseAllocationRepository } from "../repositories/licenseInventoryRepository.js";
import { PostgresLicenseRepository } from "../repositories/licenseRepository.js";
import { PostgresPlanRepository } from "../repositories/planRepository.js";
import { PostgresUserRepository } from "../repositories/userRepository.js";
import { PostgresDeviceCheckInService, DeviceCheckInInput } from "./postgresDeviceCheckInService.js";
import { calculateSubscriptionExpiry, EntitlementService, SUBSCRIPTION_DURATION_MS } from "../../services/entitlementService.js";

export interface DesktopCheckInInput {
  deviceIdentifier: string;
  deviceName?: string;
  platform?: string;
  architecture?: string;
  appVersion?: string;
}

export class PostgresLicenseStartService {
  private entitlement: EntitlementService;
  private checkIn: PostgresDeviceCheckInService;
  private allocations: PostgresLicenseAllocationRepository;

  constructor(
    private postgres: PostgresDatabase,
    private licenses: PostgresLicenseRepository,
    private planRepo: PostgresPlanRepository,
    devices: PostgresDeviceRepository,
    users: PostgresUserRepository,
    private audits: PostgresAuditRepository
  ) {
    this.entitlement = new EntitlementService(planRepo.toSyncLookup());
    this.checkIn = new PostgresDeviceCheckInService(postgres, devices, licenses, planRepo, users);
    this.allocations = new PostgresLicenseAllocationRepository(postgres);
  }

  async activateByRawKey(user: UserEntity, rawKey: string, device: DesktopCheckInInput): Promise<EntitlementPayload> {
    const keyHash = PostgresLicenseRepository.hashKey(rawKey);

    return await this.postgres.transaction(async (tx) => {
      const license = await this.licenses.findByKeyHashForUpdate(keyHash, tx);
      if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License key could not be found.");
      return await this.startWithinTransaction(user, license, device, true, tx);
    });
  }

  async verifyOrAutoStart(user: UserEntity, device: DesktopCheckInInput): Promise<EntitlementPayload> {
    return await this.postgres.transaction(async (tx) => {
      const records = await this.licenses.findByUserId(user.id, tx);
      const active = this.entitlement.selectCurrentLicense(records);
      if (active) {
        return await this.startWithinTransaction(user, active, device, false, tx);
      }

      const claimed = await this.licenses.findClaimedUnstartedByUser(user.id, tx);
      if (claimed.length > 1) {
        throw new AppError(409, "CLAIMED_LICENSE_CONFLICT", "Multiple unstarted licenses require administrator resolution.");
      }
      if (claimed.length === 1) {
        return await this.startWithinTransaction(user, claimed[0], device, false, tx);
      }

      const checkedIn = await this.checkIn.checkInWithinTransaction({
        userId: user.id,
        license: null,
        deviceIdentifier: device.deviceIdentifier,
        deviceName: device.deviceName,
        platform: device.platform,
        architecture: device.architecture,
        appVersion: device.appVersion,
      }, tx);

      return this.entitlement.resolveEntitlement({
        user,
        license: null,
        deviceId: checkedIn.device.device_identifier,
        deviceStatus: checkedIn.device.status,
        deviceRegistered: true,
      });
    });
  }

  async verifyByRawKey(user: UserEntity, rawKey: string, device: DesktopCheckInInput): Promise<EntitlementPayload> {
    const keyHash = PostgresLicenseRepository.hashKey(rawKey);

    return await this.postgres.transaction(async (tx) => {
      let license = await this.licenses.findByKeyHashForUpdate(keyHash, tx);
      if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License key could not be found.");
      if (license.user_id !== user.id) {
        throw new AppError(403, "LICENSE_ALREADY_ASSIGNED", "License is assigned to another user account.");
      }
      if (license.status === "REVOKED" || license.status === "SUSPENDED") {
        throw new AppError(403, `LICENSE_${license.status}`, `License is ${license.status.toLowerCase()}.`);
      }
      if (license.status === "EXPIRED" || this.entitlement.isLicenseEffectivelyExpired(license)) {
        await this.licenses.updateStatus(license.id, "EXPIRED", tx);
        license = { ...license, status: "EXPIRED" };
        const checkedIn = await this.checkIn.checkInWithinTransaction({
          userId: user.id,
          license: null,
          deviceIdentifier: device.deviceIdentifier,
          deviceName: device.deviceName,
          platform: device.platform,
          architecture: device.architecture,
          appVersion: device.appVersion,
        }, tx);
        return this.entitlement.resolveEntitlement({
          user,
          license,
          deviceId: checkedIn.device.device_identifier,
          deviceStatus: checkedIn.device.status,
          deviceRegistered: true,
        });
      }
      if (license.status !== "ACTIVE") {
        throw new AppError(403, "LICENSE_NOT_ACTIVE", "License is not active.");
      }
      return await this.startWithinTransaction(user, license, device, false, tx);
    });
  }

  private async startWithinTransaction(
    user: UserEntity,
    inputLicense: LicenseEntity,
    device: DesktopCheckInInput,
    allowUnbound: boolean,
    tx: SqlClient
  ): Promise<EntitlementPayload> {
    // Level 1: Target license lock
    let license = (await this.licenses.findByIdForUpdate(inputLicense.id, tx))!;
    if (license.user_id && license.user_id !== user.id) {
      throw new AppError(403, "LICENSE_ALREADY_ASSIGNED", "License is assigned to another user account.");
    }
    if (["REVOKED", "SUSPENDED", "EXPIRED"].includes(license.status)) {
      throw new AppError(403, `LICENSE_${license.status}`, `This license is ${license.status.toLowerCase()}.`);
    }
    if (this.entitlement.isLicenseEffectivelyExpired(license)) {
      throw new AppError(400, "LICENSE_EXPIRED", "License has expired.");
    }
    if (license.status !== "ACTIVE" && license.status !== "INACTIVE") {
      throw new AppError(409, "LICENSE_NOT_STARTABLE", "License cannot be started.");
    }

    const firstStart = license.status === "INACTIVE" && license.activated_at === null;
    if (firstStart) {
      // Level 2: Target allocation lock
      const allocation = await this.allocations.findByLicenseIdForUpdate(license.id, tx);
      if (allocation?.status === "ACTIVATED") {
        throw new AppError(409, "LICENSE_ALLOCATION_CONFLICT", "License allocation history conflicts with first activation.");
      }
      if (!license.user_id) {
        // One account owns at most one license: manual activation must not stack
        // a second key on an account that already has an active or claimed key.
        if (allowUnbound) {
          const current = this.entitlement.selectCurrentLicense(await this.licenses.findByUserId(user.id, tx));
          if (current && current.id !== license.id) {
            throw new AppError(409, "ACTIVE_LICENSE_EXISTS", "This account already has an active license. License stacking is not allowed.");
          }
          if ((await this.licenses.findClaimedUnstartedByUser(user.id, tx)).length > 0) {
            throw new AppError(409, "UNSTARTED_LICENSE_EXISTS", "This account already has a license waiting for Desktop activation. License stacking is not allowed.");
          }
        }
        if (!allowUnbound || !(await this.licenses.bindUserIfUnbound(license.id, user.id, tx))) {
          throw new AppError(409, "LICENSE_OWNERSHIP_REQUIRED", "License must be claimed by this account before automatic activation.");
        }
      }
      const startedAt = Date.now();
      const expiresAt = license.license_type === "SUBSCRIPTION"
        ? license.billing_cycle === "YEARLY"
          ? calculateSubscriptionExpiry(startedAt, "YEARLY")
          : license.billing_cycle === "MONTHLY"
            ? calculateSubscriptionExpiry(startedAt, "MONTHLY")
            : startedAt + SUBSCRIPTION_DURATION_MS
        : null;

      await this.licenses.setActivatedAt(license.id, startedAt, expiresAt, tx);
      license = (await this.licenses.findById(license.id, tx))!;
    } else if (!license.user_id) {
      throw new AppError(409, "LICENSE_OWNERSHIP_REQUIRED", "Active license ownership is invalid.");
    }

    const checkedIn = await this.checkIn.checkInWithinTransaction({
      userId: user.id,
      license,
      deviceIdentifier: device.deviceIdentifier,
      deviceName: device.deviceName,
      platform: device.platform,
      architecture: device.architecture,
      appVersion: device.appVersion,
    }, tx);

    if (firstStart) {
      const allocation = await this.allocations.findByLicenseId(license.id, tx);
      if (allocation?.status === "ALLOCATED" && (await this.allocations.markActivated(license.id, tx))) {
        await this.audits.log({
          admin_user_id: user.id,
          action: "LICENSE_ALLOCATION_ACTIVATED",
          target_type: "LICENSE_ALLOCATION",
          target_id: allocation.id,
          metadata: { license_id: license.id, batch_id: allocation.batch_id, sales_channel_id: allocation.sales_channel_id },
        }, tx);
      }
      await this.audits.log({
        admin_user_id: user.id,
        action: "LICENSE_STARTED_ON_DESKTOP",
        target_type: "LICENSE",
        target_id: license.id,
        metadata: { license_id: license.id, user_id: user.id, license_type: license.license_type, billing_cycle: license.billing_cycle },
      }, tx);
    }

    if (checkedIn.license?.plan_id) {
      await this.planRepo.findById(checkedIn.license.plan_id, tx);
    }

    return this.entitlement.resolveEntitlement({
      user,
      license: checkedIn.license,
      deviceId: checkedIn.device.device_identifier,
      deviceStatus: checkedIn.device.status,
      deviceRegistered: true,
    });
  }
}
