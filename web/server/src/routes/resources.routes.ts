import { Router, Request, Response, NextFunction } from "express";
import Database from "better-sqlite3";
import { LicenseRepository } from "../repositories/licenseRepository.js";
import { PlanRepository } from "../repositories/planRepository.js";
import { UserRepository } from "../repositories/userRepository.js";
import { DeviceRepository } from "../repositories/deviceRepository.js";
import { EntitlementService } from "../services/entitlementService.js";
import { authenticateToken } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { ApiSuccessResponse } from "../../../../shared/api-types.js";
import { v4 as uuidv4 } from "uuid";

export function createResourcesRoutes(
  db: Database.Database,
  licenseRepo: LicenseRepository,
  planRepo: PlanRepository,
  userRepo: UserRepository,
  deviceRepo: DeviceRepository
): Router {
  const router = Router();
  const entitlementService = new EntitlementService(planRepo);

  // Ensure user_resources table exists for atomic server-side enforcement
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_resources (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK(type IN ('account', 'group', 'preset')),
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_resources_user_type ON user_resources(user_id, type);
  `);

  function getActiveLicense(userId: string) {
    const licenses = licenseRepo.findByUserId(userId);
    return licenses.find(l => l.status === "ACTIVE") || null;
  }

  /**
   * POST /api/v1/resources/validate
   * General authoritative validation endpoint for resource creation
   * Client sends { resource, current_count }.
   * Server NEVER trusts client plan or limit.
   */
  router.post("/validate", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const { resource, current_count } = req.body;
      const validResources = ["accounts", "groups", "presets", "devices"];

      if (!resource || !validResources.includes(resource)) {
        throw new AppError(400, "INVALID_RESOURCE", `Resource must be one of: ${validResources.join(", ")}`);
      }
      if (typeof current_count !== "number" || current_count < 0) {
        throw new AppError(400, "INVALID_COUNT", "current_count must be a non-negative number.");
      }

      const activeLicense = getActiveLicense(req.user!.id);
      entitlementService.enforceLimit(resource, current_count, activeLicense);

      const check = entitlementService.checkLimit(resource, current_count, activeLicense);

      const response: ApiSuccessResponse<{
        allowed: boolean;
        resource: string;
        current_count: number;
        limit: number | null;
      }> = {
        success: true,
        data: {
          allowed: true,
          resource,
          current_count,
          limit: check.limit,
        },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/resources/accounts
   * Atomically create an account under user entitlement limit
   */
  router.post("/accounts", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const { name } = req.body;
      const userId = req.user!.id;
      const activeLicense = getActiveLicense(userId);

      const tx = db.transaction(() => {
        const row = db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'account'").get(userId) as { cnt: number };
        const currentCount = row ? row.cnt : 0;

        // Server-Authoritative Check
        entitlementService.enforceLimit("accounts", currentCount, activeLicense);

        const newId = `acc_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
        const now = Date.now();
        db.prepare(
          "INSERT INTO user_resources (id, user_id, type, name, created_at) VALUES (?, ?, 'account', ?, ?)"
        ).run(newId, userId, name || `Account ${currentCount + 1}`, now);

        return { id: newId, count: currentCount + 1 };
      });

      const result = tx();
      res.status(201).json({
        success: true,
        data: {
          id: result.id,
          type: "account",
          current_count: result.count,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/resources/groups
   * Atomically create a group under user entitlement limit
   */
  router.post("/groups", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const { name } = req.body;
      const userId = req.user!.id;
      const activeLicense = getActiveLicense(userId);

      const tx = db.transaction(() => {
        const row = db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'group'").get(userId) as { cnt: number };
        const currentCount = row ? row.cnt : 0;

        // Server-Authoritative Check
        entitlementService.enforceLimit("groups", currentCount, activeLicense);

        const newId = `grp_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
        const now = Date.now();
        db.prepare(
          "INSERT INTO user_resources (id, user_id, type, name, created_at) VALUES (?, ?, 'group', ?, ?)"
        ).run(newId, userId, name || `Group ${currentCount + 1}`, now);

        return { id: newId, count: currentCount + 1 };
      });

      const result = tx();
      res.status(201).json({
        success: true,
        data: {
          id: result.id,
          type: "group",
          current_count: result.count,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/resources/presets
   * Atomically create a preset under user entitlement limit
   */
  router.post("/presets", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const { name } = req.body;
      const userId = req.user!.id;
      const activeLicense = getActiveLicense(userId);

      const tx = db.transaction(() => {
        const row = db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'preset'").get(userId) as { cnt: number };
        const currentCount = row ? row.cnt : 0;

        // Server-Authoritative Check
        entitlementService.enforceLimit("presets", currentCount, activeLicense);

        const newId = `pst_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
        const now = Date.now();
        db.prepare(
          "INSERT INTO user_resources (id, user_id, type, name, created_at) VALUES (?, ?, 'preset', ?, ?)"
        ).run(newId, userId, name || `Preset ${currentCount + 1}`, now);

        return { id: newId, count: currentCount + 1 };
      });

      const result = tx();
      res.status(201).json({
        success: true,
        data: {
          id: result.id,
          type: "preset",
          current_count: result.count,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/v1/resources/usage
   * Retrieve authoritative usage counts vs limits for the authenticated user
   */
  router.get("/usage", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.id;
      const user = userRepo.findById(userId);
      const activeLicense = getActiveLicense(userId);

      const entitlement = entitlementService.resolveEntitlement({
        user: user || { id: userId, email: req.user!.email, display_name: "", role: req.user!.role },
        license: activeLicense,
        deviceId: (req.headers["x-device-id"] as string) || "unknown",
      });

      const getCount = (t: string) => {
        const r = db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = ?").get(userId, t) as { cnt: number };
        return r ? r.cnt : 0;
      };

      const activeDevices = deviceRepo.findByUserId(userId).filter(d => d.status === "ACTIVE").length;

      const response: ApiSuccessResponse<{
        plan: string;
        usage: {
          accounts: number;
          groups: number;
          presets: number;
          devices: number;
        };
        limits: {
          accounts: number | null;
          groups: number | null;
          presets: number | null;
          devices: number | null;
        };
      }> = {
        success: true,
        data: {
          plan: entitlement.license.plan,
          usage: {
            accounts: getCount("account"),
            groups: getCount("group"),
            presets: getCount("preset"),
            devices: activeDevices,
          },
          limits: entitlement.limits,
        },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * DELETE /api/v1/resources/reset
   * Cleans all test resources for the authenticated user
   */
  router.delete("/reset", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      db.prepare("DELETE FROM user_resources WHERE user_id = ?").run(req.user!.id);
      res.json({ success: true, data: { reset: true } });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
