import { Router, Request, Response, NextFunction } from "express";
import Database from "better-sqlite3";
import { DeviceRepository } from "../repositories/deviceRepository.js";
import { LicenseRepository } from "../repositories/licenseRepository.js";
import { PlanRepository } from "../repositories/planRepository.js";
import { UserRepository } from "../repositories/userRepository.js";
import { EntitlementService } from "../services/entitlementService.js";
import { DeviceCheckInService } from "../services/deviceCheckInService.js";
import { DeviceService } from "../services/deviceService.js";
import { authenticateToken } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { ApiSuccessResponse, DeviceEntity } from "../../../../shared/api-types.js";

export function createDevicesRoutes(
  deviceRepo: DeviceRepository,
  licenseRepo: LicenseRepository,
  planRepo: PlanRepository,
  userRepo: UserRepository,
  db: Database.Database,
): Router {
  const router = Router();
  const entitlementService = new EntitlementService(planRepo);
  const deviceCheckIn = new DeviceCheckInService(db, deviceRepo, licenseRepo, planRepo);
  const deviceService = new DeviceService(db, deviceRepo, licenseRepo);

  /**
   * GET /api/v1/devices
   * List all devices registered under the current user
   */
  router.get("/", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const devices = deviceRepo.findByUserId(req.user!.id);
      const response: ApiSuccessResponse<DeviceEntity[]> = {
        success: true,
        data: devices,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/devices/register
   * Register or heartbeat a device with authoritative entitlement enforcement
   * - FREE: maximum 1 active device
   * - PRO: the license-specific activation_limit
   * - Re-registration / heartbeat of existing active device: always allowed
   */
  router.post("/register", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const { device_identifier, device_name, platform, architecture, app_version } = req.body;
      if (!device_identifier || typeof device_identifier !== "string") {
        throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "Device identifier is required.");
      }

      const user = userRepo.findById(req.user!.id);
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      const activeLicense = entitlementService.selectCurrentLicense(licenseRepo.findByUserId(user.id));
      const checkedIn = deviceCheckIn.checkIn({
        userId: user.id,
        license: activeLicense,
        deviceIdentifier: device_identifier,
        deviceName: device_name || "Personal Device",
        platform,
        architecture,
        appVersion: app_version,
      });

      const response: ApiSuccessResponse<DeviceEntity> = {
        success: true,
        data: checkedIn.device,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/devices/:id/deactivate
   * Deactivate a registered device (frees up device activation slot)
   */
  router.post("/:id/deactivate", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const device = deviceRepo.findById(String(req.params.id));
      if (!device) {
        throw new AppError(404, "DEVICE_NOT_FOUND", "Device not found.");
      }

      if (device.user_id !== req.user!.id && req.user!.role !== "ADMIN") {
        throw new AppError(403, "FORBIDDEN", "Cannot modify devices belonging to another user.");
      }

      deviceService.release(device.id, device.user_id);

      const response: ApiSuccessResponse<{ deactivated: boolean }> = {
        success: true,
        data: { deactivated: true },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
