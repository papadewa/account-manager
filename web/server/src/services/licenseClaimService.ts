import Database from "better-sqlite3";
import { PortalLicenseClaimDto, UserEntity } from "../../../../shared/api-types.js";
import { AppError } from "../middleware/errorHandler.js";
import { AuditRepository } from "../repositories/auditRepository.js";
import { LicenseAllocationRepository } from "../repositories/licenseInventoryRepository.js";
import { LicenseRepository } from "../repositories/licenseRepository.js";
import { PlanRepository } from "../repositories/planRepository.js";
import { EntitlementService } from "./entitlementService.js";

/**
 * Portal ownership claim. SQLite BEGIN IMMEDIATE maps to a row-locking
 * transaction around the license/user predicates when moved to PostgreSQL.
 */
export class LicenseClaimService {
  private entitlement: EntitlementService;
  private allocations: LicenseAllocationRepository;

  constructor(
    private db: Database.Database,
    private licenses: LicenseRepository,
    plans: PlanRepository,
    private audits: AuditRepository,
  ) {
    this.entitlement = new EntitlementService(plans);
    this.allocations = new LicenseAllocationRepository(db);
  }

  claim(user: UserEntity, rawKey: unknown): PortalLicenseClaimDto {
    if (!LicenseRepository.isPlausibleRawKey(rawKey)) {
      throw new AppError(400, "INVALID_LICENSE_KEY", "License key is invalid or cannot be claimed.");
    }

    return this.db.transaction(() => {
      const license = this.licenses.findByRawKey(rawKey);
      if (!license) {
        throw new AppError(400, "LICENSE_CLAIM_NOT_ELIGIBLE", "License key is invalid or cannot be claimed.");
      }
      const allocation = this.allocations.findByLicenseId(license.id);
      if (allocation?.status === "ACTIVATED") {
        throw new AppError(409, "LICENSE_CLAIM_NOT_ELIGIBLE", "License key is invalid or cannot be claimed.");
      }
      if (license.user_id === user.id && license.status === "INACTIVE" && license.activated_at === null) {
        return this.toResult(license, true);
      }
      if (license.user_id && license.user_id !== user.id) {
        throw new AppError(409, "LICENSE_CLAIM_NOT_ELIGIBLE", "License key is invalid or cannot be claimed.");
      }
      if (license.status !== "INACTIVE" || license.activated_at !== null) {
        throw new AppError(409, "LICENSE_CLAIM_NOT_ELIGIBLE", "License key is invalid or cannot be claimed.");
      }

      const owned = this.licenses.findByUserId(user.id);
      if (this.entitlement.selectCurrentLicense(owned)) {
        throw new AppError(409, "ACTIVE_LICENSE_EXISTS", "An active PRO license already exists on this account.");
      }
      if (this.licenses.findClaimedUnstartedByUser(user.id).length > 0) {
        throw new AppError(409, "UNSTARTED_LICENSE_EXISTS", "This account already has a license ready for Desktop activation.");
      }
      if (!this.licenses.bindUserIfUnbound(license.id, user.id)) {
        throw new AppError(409, "LICENSE_CLAIM_CHANGED", "License ownership changed before the claim completed.");
      }
      const claimed = this.licenses.findById(license.id)!;
      this.audits.log({
        admin_user_id: user.id,
        action: "LICENSE_CLAIMED_BY_USER",
        target_type: "LICENSE",
        target_id: claimed.id,
        metadata: {
          license_id: claimed.id,
          user_id: user.id,
          license_type: claimed.license_type,
          billing_cycle: claimed.billing_cycle,
          result: "CLAIMED_NOT_STARTED",
        },
      });
      return this.toResult(claimed, false);
    }).immediate();
  }

  private toResult(license: ReturnType<LicenseRepository["findById"]> & {}, alreadyOwned: boolean): PortalLicenseClaimDto {
    if (!license || license.license_type === "FREE") {
      throw new AppError(400, "LICENSE_CLAIM_NOT_ELIGIBLE", "License key is invalid or cannot be claimed.");
    }
    return {
      claimed: true,
      alreadyOwned,
      maskedKey: license.key_prefix,
      plan: "PRO",
      licenseType: license.license_type,
      billingCycle: license.license_type === "SUBSCRIPTION" ? license.billing_cycle ?? null : null,
      status: "CLAIMED_NOT_STARTED",
    };
  }
}
