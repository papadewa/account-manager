import { PostgresDatabase } from "../postgres.js";
import { PortalLicenseClaimDto, UserEntity, LicenseEntity } from "../../../../../shared/api-types.js";
import { AppError } from "../../middleware/errorHandler.js";
import { PostgresAuditRepository } from "../repositories/auditRepository.js";
import { PostgresLicenseAllocationRepository } from "../repositories/licenseInventoryRepository.js";
import { PostgresLicenseRepository } from "../repositories/licenseRepository.js";
import { PostgresPlanRepository } from "../repositories/planRepository.js";
import { PostgresUserRepository } from "../repositories/userRepository.js";
import { EntitlementService } from "../../services/entitlementService.js";

export class PostgresLicenseClaimService {
  private entitlement: EntitlementService;

  constructor(
    private postgres: PostgresDatabase,
    private licenseRepo: PostgresLicenseRepository,
    planRepo: PostgresPlanRepository,
    private userRepo: PostgresUserRepository,
    private allocationsRepo: PostgresLicenseAllocationRepository,
    private auditRepo: PostgresAuditRepository
  ) {
    this.entitlement = new EntitlementService(planRepo.toSyncLookup());
  }

  async claim(user: UserEntity, rawKey: unknown): Promise<PortalLicenseClaimDto> {
    if (!PostgresLicenseRepository.isPlausibleRawKey(rawKey)) {
      throw new AppError(400, "INVALID_LICENSE_KEY", "License key is invalid or cannot be claimed.");
    }

    // Never persist, query, or log plaintext keys in PostgreSQL.
    // Canonicalize and hash in application memory first.
    const keyHash = PostgresLicenseRepository.hashKey(rawKey);

    return await this.postgres.transaction(async (tx) => {
      // Level 1: Target license row lock
      const license = await this.licenseRepo.findByKeyHashForUpdate(keyHash, tx);
      if (!license) {
        throw new AppError(400, "LICENSE_CLAIM_NOT_ELIGIBLE", "License key is invalid or cannot be claimed.");
      }

      // Level 2: Target allocation row lock
      const allocation = await this.allocationsRepo.findByLicenseIdForUpdate(license.id, tx);
      if (allocation?.status === "ACTIVATED") {
        throw new AppError(409, "LICENSE_CLAIM_NOT_ELIGIBLE", "License key is invalid or cannot be claimed.");
      }

      // Idempotent retry: user already claimed this specific unstarted key
      if (license.user_id === user.id && license.status === "INACTIVE" && license.activated_at === null) {
        return this.toResult(license, true);
      }

      // Claimed by another user
      if (license.user_id && license.user_id !== user.id) {
        throw new AppError(409, "LICENSE_CLAIM_NOT_ELIGIBLE", "License key is invalid or cannot be claimed.");
      }

      // State check: must be inactive and unstarted
      if (license.status !== "INACTIVE" || license.activated_at !== null) {
        throw new AppError(409, "LICENSE_CLAIM_NOT_ELIGIBLE", "License key is invalid or cannot be claimed.");
      }

      // Level 6: User row lock (canonical order: licenses -> license_allocations -> users)
      // Serializes per-user claim decisions without hard unique constraint.
      const userRow = await this.userRepo.findByIdForUpdate(user.id, tx);
      if (!userRow) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }

      const owned = await this.licenseRepo.findByUserId(user.id, tx);
      if (this.entitlement.selectCurrentLicense(owned)) {
        throw new AppError(409, "ACTIVE_LICENSE_EXISTS", "An active PRO license already exists on this account.");
      }

      const unstarted = await this.licenseRepo.findClaimedUnstartedByUser(user.id, tx);
      if (unstarted.length > 0) {
        throw new AppError(409, "UNSTARTED_LICENSE_EXISTS", "This account already has a license ready for Desktop activation.");
      }

      const bound = await this.licenseRepo.bindUserIfUnbound(license.id, user.id, tx);
      if (!bound) {
        throw new AppError(409, "LICENSE_CLAIM_CHANGED", "License ownership changed before the claim completed.");
      }

      const claimed = (await this.licenseRepo.findById(license.id, tx))!;
      await this.auditRepo.log({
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
      }, tx);

      return this.toResult(claimed, false);
    });
  }

  private toResult(license: LicenseEntity, alreadyOwned: boolean): PortalLicenseClaimDto {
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
