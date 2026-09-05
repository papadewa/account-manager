import { Router, Request, Response, NextFunction } from "express";
import Database from "better-sqlite3";
import { LicenseRepository } from "../repositories/licenseRepository.js";
import { PlanRepository } from "../repositories/planRepository.js";
import { DeviceRepository } from "../repositories/deviceRepository.js";
import { UserRepository } from "../repositories/userRepository.js";
import { EntitlementService } from "../services/entitlementService.js";
import { DeviceService } from "../services/deviceService.js";
import { parseActivationLimit } from "../services/licensePolicy.js";
import { AuditRepository } from "../repositories/auditRepository.js";
import { LicenseStartService } from "../services/licenseStartService.js";
import { authenticateToken, requireAdmin } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { ApiSuccessResponse, EntitlementPayload, LicenseType } from "../../../../shared/api-types.js";
import { v4 as uuidv4 } from "uuid";

export function createLicensesRoutes(
  licenseRepo: LicenseRepository,
  planRepo: PlanRepository,
  deviceRepo: DeviceRepository,
  userRepo: UserRepository,
  db: Database.Database,
): Router {
  const router = Router();
  const entitlementService = new EntitlementService(planRepo);
  const deviceService = new DeviceService(db, deviceRepo, licenseRepo);
  const auditRepo = new AuditRepository(db);
  const licenseStart = new LicenseStartService(db, licenseRepo, planRepo, deviceRepo, auditRepo);

  /**
   * GET /api/v1/licenses/me
   * Authoritative retrieval of current user's active license & resolved entitlements.
   * Performs server-side expiry check using server time — does NOT trust client clock.
   */
  router.get("/me", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = userRepo.findById(req.user!.id);
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }

      const activeLicense = entitlementService.selectCurrentLicense(licenseRepo.findByUserId(user.id));
      const deviceId = (req.headers["x-device-id"] as string) || "device_unknown";
      const registeredDevice = deviceId === "device_unknown"
        ? null
        : deviceRepo.findByUserAndIdentifier(user.id, deviceId);
      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: activeLicense,
        deviceId,
        deviceStatus: registeredDevice?.status,
        deviceRegistered: registeredDevice?.status === "ACTIVE"
          && registeredDevice.license_id === (activeLicense?.id ?? null),
      });

      const response: ApiSuccessResponse<EntitlementPayload> = {
        success: true,
        data: entitlement,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/licenses/activate
   * Server-Authoritative License Activation Flow:
   * 1. Validate license key (server normalizes & hashes — client cannot manipulate plan/type)
   * 2. Verify ownership (license must belong to authenticated user)
   * 3. Check license status and expiry using SERVER time
   * 4. On first activation: set activated_at = server_now, compute expires_at for SUBSCRIPTION
   * 5. Bind device, return entitlement
   * 
   * Security: Client CANNOT send plan, license_type, expires_at, or activated_at.
   * All these are determined by the server from the license record.
   */
  router.post("/activate", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const { license_key, device_identifier, device_name, platform, architecture, app_version } = req.body;

      // Validate required inputs — NEVER log the raw license_key value
      if (!license_key || typeof license_key !== "string") {
        throw new AppError(400, "INVALID_LICENSE_KEY", "License key is required.");
      }
      if (!device_identifier || typeof device_identifier !== "string") {
        throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "Device identifier is required.");
      }

      const user = userRepo.findById(req.user!.id);
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      const entitlement = licenseStart.activateByRawKey(user, license_key, {
        deviceIdentifier: device_identifier,
        deviceName: device_name,
        platform,
        architecture,
        appVersion: app_version,
      });

      const response: ApiSuccessResponse<EntitlementPayload> = {
        success: true,
        data: entitlement,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/licenses/verify
   * Authoritative server verification for license and device entitlement.
   * Used by desktop app for online license check-in (including offline grace period support).
   */
  router.post("/verify", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const { device_identifier, license_key } = req.body;
      const user = userRepo.findById(req.user!.id);
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }

      if (!device_identifier || typeof device_identifier !== "string") {
        throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "Device identifier is required.");
      }

      const desktop = {
        deviceIdentifier: device_identifier,
        deviceName: req.body.device_name,
        platform: req.body.platform,
        architecture: req.body.architecture,
        appVersion: req.body.app_version,
      };
      const entitlement = license_key && typeof license_key === "string"
        ? licenseStart.verifyByRawKey(user, license_key, desktop)
        : licenseStart.verifyOrAutoStart(user, desktop);

      const response: ApiSuccessResponse<EntitlementPayload> = {
        success: true,
        data: entitlement,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/licenses/deactivate
   * Deactivates a device from a license (frees up an activation slot).
   */
  router.post("/deactivate", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const { device_identifier } = req.body;
      if (!device_identifier) {
        throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "Device identifier is required.");
      }

      const device = deviceRepo.findByUserAndIdentifier(req.user!.id, device_identifier);
      if (!device) {
        throw new AppError(404, "DEVICE_NOT_FOUND", "Device is not registered.");
      }

      deviceService.release(device.id, req.user!.id);

      const response: ApiSuccessResponse<{ deactivated: boolean }> = {
        success: true,
        data: { deactivated: true },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/v1/licenses/my
   * Lists the authenticated user's licenses.
   * SECURITY: Never exposes raw key, key hash, or internal IDs beyond what is safe for display.
   */
  router.get("/my", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const licenses = licenseRepo.findByUserId(req.user!.id);
      const safeLicenses = licenses.map(l => {
        const plan = planRepo.findById(l.plan_id);
        return {
          id: l.id,
          key_prefix: l.key_prefix,
          plan_code: plan?.code || "FREE",
          plan_name: plan?.name || "Starter",
          license_type: l.license_type,
          status: l.status,
          activation_limit: l.activation_limit,
          activated_devices: l.activated_devices,
          activated_at: l.activated_at,
          starts_at: l.starts_at,
          expires_at: l.expires_at,
          created_at: l.created_at,
        };
      });

      const response: ApiSuccessResponse<typeof safeLicenses> = {
        success: true,
        data: safeLicenses,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/licenses/admin/generate
   * ADMIN-ONLY: Generates a new license for development/testing.
   * Returns the plaintext key ONCE — it is not stored in the database.
   * This endpoint is protected by admin role check.
   * 
   * SECURITY: This endpoint must NOT be exposed in production without proper admin auth.
   * No payment processing occurs here — this is for development/test license generation only.
   */
  router.post("/admin/generate", authenticateToken, requireAdmin, (req: Request, res: Response, next: NextFunction) => {
    try {
      if (process.env.NODE_ENV === "production" && process.env.ENABLE_LEGACY_LICENSE_GENERATION !== "1") {
        throw new AppError(404, "LEGACY_LICENSE_GENERATION_DISABLED", "Legacy license generation is disabled in production.");
      }
      const { plan_code, license_type, activation_limit, target_user_id } = req.body;

      // Validate inputs — server determines plan and type, not client
      const validPlans = ["FREE", "PRO"];
      const validTypes: LicenseType[] = ["FREE", "SUBSCRIPTION", "LIFETIME"];

      const planCode = (typeof plan_code === "string" ? plan_code.toUpperCase() : "FREE");
      const licType: LicenseType = (typeof license_type === "string" && validTypes.includes(license_type.toUpperCase() as LicenseType))
        ? license_type.toUpperCase() as LicenseType
        : "FREE";

      if (!validPlans.includes(planCode)) {
        throw new AppError(400, "INVALID_PLAN", `Plan must be one of: ${validPlans.join(", ")}`);
      }

      // Find the plan record
      const plan = planRepo.findByCode(planCode);
      if (!plan) {
        throw new AppError(404, "PLAN_NOT_FOUND", `Plan '${planCode}' not found in database.`);
      }

      // Find target user (use requesting admin if not specified)
      const targetUserId = typeof target_user_id === "string" ? target_user_id : req.user!.id;
      const targetUser = userRepo.findById(targetUserId);
      if (!targetUser) {
        throw new AppError(404, "USER_NOT_FOUND", `Target user '${targetUserId}' not found.`);
      }

      // Generate raw key — returned once, never persisted in plaintext
      const rawKey = LicenseRepository.generateRawKey(planCode);
      const licenseId = `lic_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
      const limit = parseActivationLimit(activation_limit);

      // Determine initial status: INACTIVE (will become ACTIVE on first activation)
      const newLicense = licenseRepo.create({
        id: licenseId,
        rawKey,
        user_id: targetUser.id,
        plan_id: plan.id,
        license_type: licType,
        activation_limit: limit,
        status: "INACTIVE",
        // expires_at is NOT set here — it is computed at first activation time
        expires_at: null,
        activated_at: null,
      });

      // SECURITY: Log only the prefix (never the raw key)
      console.log(`[admin:generate] License created: id=${newLicense.id} prefix=${newLicense.key_prefix} plan=${planCode} type=${licType} user=${targetUser.email}`);

      const response: ApiSuccessResponse<{
        license_id: string;
        raw_key: string;  // returned ONCE — store securely
        key_prefix: string;
        plan_code: string;
        license_type: LicenseType;
        activation_limit: number;
        status: string;
        warning: string;
      }> = {
        success: true,
        data: {
          license_id: newLicense.id,
          raw_key: rawKey,          // plaintext shown ONCE for dev/test use
          key_prefix: newLicense.key_prefix,
          plan_code: planCode,
          license_type: licType,
          activation_limit: limit,
          status: newLicense.status,
          warning: "Store this key securely. It will not be shown again.",
        },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
