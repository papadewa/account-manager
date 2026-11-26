import Database from "better-sqlite3";
import { EntitlementPayload, LicenseEntity, UserEntity } from "../../../../shared/api-types.js";
import { AppError } from "../middleware/errorHandler.js";
import { AuditRepository } from "../repositories/auditRepository.js";
import { DeviceRepository } from "../repositories/deviceRepository.js";
import { LicenseAllocationRepository } from "../repositories/licenseInventoryRepository.js";
import { LicenseRepository } from "../repositories/licenseRepository.js";
import { PlanRepository } from "../repositories/planRepository.js";
import { DeviceCheckInService } from "./deviceCheckInService.js";
import { calculateSubscriptionExpiry, EntitlementService, SUBSCRIPTION_DURATION_MS } from "./entitlementService.js";

export interface DesktopCheckInInput {
  deviceIdentifier: string;
  deviceName?: string;
  platform?: string;
  architecture?: string;
  appVersion?: string;
}

/** Transactional first-start shared by manual key activation and Desktop auto-start. */
export class LicenseStartService {
  private entitlement: EntitlementService;
  private checkIn: DeviceCheckInService;
  private allocations: LicenseAllocationRepository;

  constructor(
    private db: Database.Database,
    private licenses: LicenseRepository,
    plans: PlanRepository,
    devices: DeviceRepository,
    private audits: AuditRepository,
  ) {
    this.entitlement = new EntitlementService(plans);
    this.checkIn = new DeviceCheckInService(db, devices, licenses, plans);
    this.allocations = new LicenseAllocationRepository(db);
  }

  activateByRawKey(user: UserEntity, rawKey: string, device: DesktopCheckInInput): EntitlementPayload {
    try {
      return this.db.transaction(() => {
        const license = this.licenses.findByRawKey(rawKey);
        if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License key could not be found.");
        return this.startWithinTransaction(user, license, device, true);
      }).immediate();
    } catch (error) {
      this.reconcileAfterCapacityDenial(error, this.licenses.findByRawKey(rawKey));
      throw error;
    }
  }

  verifyOrAutoStart(user: UserEntity, device: DesktopCheckInInput): EntitlementPayload {
    let candidate: LicenseEntity | null = null;
    try {
      return this.db.transaction(() => {
        const records = this.licenses.findByUserId(user.id);
        const active = this.entitlement.selectCurrentLicense(records);
        if (active) { candidate = active; return this.startWithinTransaction(user, active, device, false); }

        const claimed = this.licenses.findClaimedUnstartedByUser(user.id);
        if (claimed.length > 1) {
          throw new AppError(409, "CLAIMED_LICENSE_CONFLICT", "Multiple unstarted licenses require administrator resolution.");
        }
        if (claimed.length === 1) { candidate = claimed[0]; return this.startWithinTransaction(user, claimed[0], device, false); }

        const checkedIn = this.checkIn.checkInWithinTransaction({
          userId: user.id,
          license: null,
          deviceIdentifier: device.deviceIdentifier,
          deviceName: device.deviceName,
          platform: device.platform,
          architecture: device.architecture,
          appVersion: device.appVersion,
        });
        return this.entitlement.resolveEntitlement({
          user,
          license: null,
          deviceId: checkedIn.device.device_identifier,
          deviceStatus: checkedIn.device.status,
          deviceRegistered: true,
        });
      }).immediate();
    } catch (error) {
      this.reconcileAfterCapacityDenial(error, candidate);
      throw error;
    }
  }

  verifyByRawKey(user: UserEntity, rawKey: string, device: DesktopCheckInInput): EntitlementPayload {
    return this.db.transaction(() => {
      let license = this.licenses.findByRawKey(rawKey);
      if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License key could not be found.");
      if (license.user_id !== user.id) {
        throw new AppError(403, "LICENSE_ALREADY_ASSIGNED", "License is assigned to another user account.");
      }
      if (license.status === "REVOKED" || license.status === "SUSPENDED") {
        throw new AppError(403, `LICENSE_${license.status}`, `License is ${license.status.toLowerCase()}.`);
      }
      if (license.status === "EXPIRED" || this.entitlement.isLicenseEffectivelyExpired(license)) {
        this.licenses.updateStatus(license.id, "EXPIRED");
        license = { ...license, status: "EXPIRED" };
        const checkedIn = this.checkIn.checkInWithinTransaction({
          userId: user.id, license: null, deviceIdentifier: device.deviceIdentifier,
          deviceName: device.deviceName, platform: device.platform,
          architecture: device.architecture, appVersion: device.appVersion,
        });
        return this.entitlement.resolveEntitlement({
          user, license, deviceId: checkedIn.device.device_identifier,
          deviceStatus: checkedIn.device.status, deviceRegistered: true,
        });
      }
      if (license.status !== "ACTIVE") {
        throw new AppError(403, "LICENSE_NOT_ACTIVE", "License is not active.");
      }
      return this.startWithinTransaction(user, license, device, false);
    }).immediate();
  }

  private startWithinTransaction(
    user: UserEntity,
    inputLicense: LicenseEntity,
    device: DesktopCheckInInput,
    allowUnbound: boolean,
  ): EntitlementPayload {
    let license = this.licenses.findById(inputLicense.id)!;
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
      const allocation = this.allocations.findByLicenseId(license.id);
      if (allocation?.status === "ACTIVATED") {
        throw new AppError(409, "LICENSE_ALLOCATION_CONFLICT", "License allocation history conflicts with first activation.");
      }
      if (!license.user_id) {
        // One account owns at most one license: manual activation must not stack
        // a second key on an account that already has an active or claimed key.
        if (allowUnbound) {
          const current = this.entitlement.selectCurrentLicense(this.licenses.findByUserId(user.id));
          if (current && current.id !== license.id) {
            throw new AppError(409, "ACTIVE_LICENSE_EXISTS", "This account already has an active license. License stacking is not allowed.");
          }
          if (this.licenses.findClaimedUnstartedByUser(user.id).length > 0) {
            throw new AppError(409, "UNSTARTED_LICENSE_EXISTS", "This account already has a license waiting for Desktop activation. License stacking is not allowed.");
          }
        }
        if (!allowUnbound || !this.licenses.bindUserIfUnbound(license.id, user.id)) {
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
      // This update and the device check-in share BEGIN IMMEDIATE. Any capacity
      // denial rolls the clock, owner binding, allocation, device, and counter back.
      this.licenses.setActivatedAt(license.id, startedAt, expiresAt);
      license = this.licenses.findById(license.id)!;
    } else if (!license.user_id) {
      throw new AppError(409, "LICENSE_OWNERSHIP_REQUIRED", "Active license ownership is invalid.");
    }

    const checkedIn = this.checkIn.checkInWithinTransaction({
      userId: user.id,
      license,
      deviceIdentifier: device.deviceIdentifier,
      deviceName: device.deviceName,
      platform: device.platform,
      architecture: device.architecture,
      appVersion: device.appVersion,
    });

    if (firstStart) {
      const allocation = this.allocations.findByLicenseId(license.id);
      if (allocation?.status === "ALLOCATED" && this.allocations.markActivated(license.id)) {
        this.audits.log({
          admin_user_id: user.id,
          action: "LICENSE_ALLOCATION_ACTIVATED",
          target_type: "LICENSE_ALLOCATION",
          target_id: allocation.id,
          metadata: { license_id: license.id, batch_id: allocation.batch_id, sales_channel_id: allocation.sales_channel_id },
        });
      }
      this.audits.log({
        admin_user_id: user.id,
        action: "LICENSE_STARTED_ON_DESKTOP",
        target_type: "LICENSE",
        target_id: license.id,
        metadata: { license_id: license.id, user_id: user.id, license_type: license.license_type, billing_cycle: license.billing_cycle },
      });
    }
    return this.entitlement.resolveEntitlement({
      user,
      license: checkedIn.license,
      deviceId: checkedIn.device.device_identifier,
      deviceStatus: checkedIn.device.status,
      deviceRegistered: true,
    });
  }

  private reconcileAfterCapacityDenial(error: unknown, license: LicenseEntity | null): void {
    if (!(error instanceof AppError) || error.code !== "ACTIVATION_LIMIT_REACHED" || !license) return;
    this.db.transaction(() => {
      const count = (this.db.prepare(
        "SELECT COUNT(*) AS count FROM devices WHERE license_id = ? AND status = 'ACTIVE'"
      ).get(license.id) as { count: number }).count;
      this.licenses.setActivatedDevices(license.id, count);
    }).immediate();
  }
}
