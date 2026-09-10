import { Router, Request, Response, NextFunction } from "express";
import Database from "better-sqlite3";
import { UserRepository } from "../repositories/userRepository.js";
import { LicenseRepository } from "../repositories/licenseRepository.js";
import { PlanRepository } from "../repositories/planRepository.js";
import { DeviceRepository } from "../repositories/deviceRepository.js";
import { AuditRepository } from "../repositories/auditRepository.js";
import { CommerceRepository } from "../repositories/commerceRepository.js";
import { CommercePricingService } from "../services/commercePricingService.js";
import { NotificationRepository } from "../repositories/notificationRepository.js";
import { FeedbackRepository } from "../repositories/feedbackRepository.js";
import { WebSessionRepository } from "../repositories/webSessionRepository.js";
import { DeviceService } from "../services/deviceService.js";
import { EntitlementService } from "../services/entitlementService.js";
import { LicenseInventoryService, resolveInventoryProduct } from "../services/licenseInventoryService.js";
import { createRateLimiter } from "../middleware/rateLimiter.js";
import { authenticateToken, requireAdmin } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { safeAdminLicenseDto } from "../security/licenseCredentialDto.js";
import { safeAdminUserListDto } from "../security/adminUserDto.js";
import { revealLicenseCredential } from "../services/licenseCredentialRecoveryService.js";
import { createAdminBugRoutes } from "./bugs.routes.js";
import { BugReportService } from "../services/bugReportService.js";
import { BugReportRepository } from "../repositories/bugReportRepository.js";
import { 
  ApiSuccessResponse, 
  AdminOverviewStats, 
  DiscountType, 
  PromotionStatus, 
  OrderMode 
} from "../../../../shared/api-types.js";

export function createAdminRoutes(
  db: Database.Database,
  userRepo: UserRepository,
  licenseRepo: LicenseRepository,
  planRepo: PlanRepository,
  deviceRepo: DeviceRepository,
  auditRepo: AuditRepository,
  commerceRepo: CommerceRepository,
  notificationRepo: NotificationRepository,
  webSessionRepo: WebSessionRepository,
  deviceService: DeviceService,
): Router {
  const router = Router();
  const entitlementService = new EntitlementService(planRepo);
  const inventoryService = new LicenseInventoryService(db, licenseRepo, planRepo, auditRepo);
  const inventoryMutationLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 30,
    message: "Too many inventory changes. Please wait before trying again.",
    keyGenerator: req => req.user?.id || req.ip || "unknown_admin",
  });
  const licenseRevealLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 20,
    message: "Too many license reveal requests. Please wait before trying again.",
    keyGenerator: req => req.user?.id || req.ip || "unknown_admin",
  });
  // Phase D (R4): dedicated limiter for sensitive user mutations (promote /
  // suspend / restore). 30/min per admin matches the inventory-mutation budget
  // and never gates normal GET/list/search traffic.
  const userMutationLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 30,
    message: "Too many user changes. Please wait before trying again.",
    keyGenerator: req => req.user?.id || req.ip || "unknown_admin",
  });

  // All admin routes require valid authentication token and ADMIN role
  router.use(authenticateToken);
  router.use(requireAdmin);
  router.use("/bugs", createAdminBugRoutes(new BugReportService(new BugReportRepository(db, auditRepo), deviceRepo), inventoryMutationLimiter));

  const pricing = new CommercePricingService(db);
  router.get("/commerce/pricing", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: pricing.adminView() });
  });
  router.put("/commerce/pricing", inventoryMutationLimiter, (req, res, next) => {
    try {
      const data = pricing.updatePrices(req.user!.id, req.body ?? {});
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (error) { next(error); }
  });
  router.post("/commerce/founder/reconcile", inventoryMutationLimiter, (req, res, next) => {
    try {
      const data = pricing.reconcile(req.user!.id, req.body ?? {});
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (error) { next(error); }
  });

  // =========================================================================
  // 1. OVERVIEW STATISTICS (GET /api/v1/admin/overview)
  // =========================================================================
  router.get("/overview", (req: Request, res: Response, next: NextFunction) => {
    try {
      const totalUsers = (db.prepare("SELECT COUNT(*) as cnt FROM users").get() as any).cnt;

      const activeLicenses = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'ACTIVE'").get() as any).cnt;
      const inactiveLicenses = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'INACTIVE'").get() as any).cnt;
      const expiredLicenses = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'EXPIRED'").get() as any).cnt;
      const revokedLicenses = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'REVOKED'").get() as any).cnt;

      const proMonthly = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'ACTIVE' AND license_type = 'SUBSCRIPTION' AND billing_cycle = 'MONTHLY'").get() as any).cnt;
      const proYearly = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'ACTIVE' AND license_type = 'SUBSCRIPTION' AND billing_cycle = 'YEARLY'").get() as any).cnt;
      const proLifetime = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'ACTIVE' AND license_type = 'LIFETIME'").get() as any).cnt;

      // Users who have at least one ACTIVE PRO/LIFETIME license
      const proUsersCount = (db.prepare(`
        SELECT COUNT(DISTINCT user_id) as cnt
        FROM licenses
        WHERE status = 'ACTIVE' AND user_id IS NOT NULL
      `).get() as any).cnt;

      const freeUsers = Math.max(0, totalUsers - proUsersCount);
      const registeredDevices = (db.prepare("SELECT COUNT(*) as cnt FROM devices WHERE status = 'ACTIVE'").get() as any).cnt;

      const stats: AdminOverviewStats = {
        total_users: totalUsers,
        free_users: freeUsers,
        pro_monthly: proMonthly,
        pro_yearly: proYearly,
        pro_lifetime: proLifetime,
        active_licenses: activeLicenses,
        inactive_licenses: inactiveLicenses,
        expired_licenses: expiredLicenses,
        revoked_licenses: revokedLicenses,
        registered_devices: registeredDevices,
      };

      const response: ApiSuccessResponse<AdminOverviewStats> = {
        success: true,
        data: stats,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.get("/diagnostics", (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      const mem = process.memoryUsage();
      const start = Date.now();
      let dbReady = false;
      let dbLatencyMs = -1;
      try {
        db.prepare("SELECT 1").get();
        dbReady = true;
        dbLatencyMs = Date.now() - start;
      } catch {
        dbReady = false;
      }
      res.json({
        success: true,
        data: {
          timestamp: Date.now(),
          uptimeSeconds: Math.floor(process.uptime()),
          memory: {
            rssBytes: mem.rss,
            heapUsedBytes: mem.heapUsed,
            heapTotalBytes: mem.heapTotal,
          },
          database: {
            connected: dbReady,
            readinessLatencyMs: dbLatencyMs,
          },
          pool: {
            total: 1,
            idle: 0,
            waiting: 0,
            inUse: 1,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 2. USER MANAGEMENT (GET, GET /:id, POST /:id/suspend, POST /:id/restore, PATCH /:id/role)
  // =========================================================================
  router.get("/users", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { search, status, role, limit, offset } = req.query;
      const result = userRepo.listAll({
        search: search ? String(search) : undefined,
        status: status ? String(status) : undefined,
        role: role ? String(role) : undefined,
        limit: limit ? parseInt(String(limit), 10) : 50,
        offset: offset ? parseInt(String(offset), 10) : 0,
      });

      // Phase D (R3): minimized list DTO — no provider identifiers.
      const response: ApiSuccessResponse<{ users: ReturnType<typeof safeAdminUserListDto>[]; total: number }> = {
        success: true,
        data: { users: result.users.map(safeAdminUserListDto), total: result.total },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.get("/users/:id", (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = userRepo.findById(String(req.params.id));
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }

      const licenses = licenseRepo.findByUserId(user.id);
      const activeLicense = licenses.find(l => l.status === "ACTIVE") || null;
      const devices = deviceRepo.findByUserId(user.id);

      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: activeLicense,
        deviceId: "admin_inspect",
      });

      const response: ApiSuccessResponse<{
        user: typeof user;
        licenses: typeof licenses;
        devices: typeof devices;
        entitlement: typeof entitlement;
      }> = {
        success: true,
        data: {
          user,
          licenses,
          devices,
          entitlement,
        },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/users/:id/role", userMutationLimiter, (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = userRepo.findById(String(req.params.id));
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }
      if (req.body?.role !== "ADMIN") {
        throw new AppError(403, "ADMIN_ROLE_PROTECTED", "Admin access can only be removed directly in the database.");
      }

      if (user.role !== "ADMIN") {
        userRepo.updateRole(user.id, "ADMIN");
        auditRepo.log({
          admin_user_id: req.user!.id,
          action: "PROMOTE_USER_TO_ADMIN",
          target_type: "USER",
          target_id: user.id,
          metadata: { user_email: user.email, previous_role: user.role, new_role: "ADMIN" },
        });
      }

      res.json({ success: true, data: userRepo.findById(user.id)! });
    } catch (err) {
      next(err);
    }
  });

  router.post("/users/:id/suspend", userMutationLimiter, (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = userRepo.findById(String(req.params.id));
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }
      // Phase D (R1): HARD BLOCK — no admin (self or fellow) can be suspended
      // through User Management. Restore-to-ACTIVE stays available so a
      // historical suspended admin record remains recoverable.
      if (user.role === "ADMIN") {
        throw new AppError(403, "ADMIN_SUSPEND_PROTECTED", "Admin accounts cannot be suspended through User Management.");
      }

      db.transaction(() => {
        userRepo.updateStatus(user.id, "SUSPENDED");
        webSessionRepo.revokeAllForUser(user.id, Date.now());

        auditRepo.log({
          admin_user_id: req.user!.id,
          action: "SUSPEND_USER",
          target_type: "USER",
          target_id: user.id,
          metadata: {
            user_email: user.email,
            previous_status: user.status,
            new_status: "SUSPENDED",
          },
        });
      })();
      const updatedUser = userRepo.findById(user.id)!;

      const response: ApiSuccessResponse<{ user: typeof updatedUser; suspended: boolean }> = {
        success: true,
        data: { user: updatedUser, suspended: true },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post("/users/:id/restore", userMutationLimiter, (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = userRepo.findById(String(req.params.id));
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }

      db.transaction(() => {
        userRepo.updateStatus(user.id, "ACTIVE");

        auditRepo.log({
          admin_user_id: req.user!.id,
          action: "RESTORE_USER",
          target_type: "USER",
          target_id: user.id,
          metadata: {
            user_email: user.email,
            previous_status: user.status,
            new_status: "ACTIVE",
          },
        });
      })();
      const updatedUser = userRepo.findById(user.id)!;

      const response: ApiSuccessResponse<{ user: typeof updatedUser; restored: boolean }> = {
        success: true,
        data: { user: updatedUser, restored: true },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 3. LICENSE MANAGEMENT (GET, GET /:id, POST /generate, POST /:id/revoke, POST /:id/restore)
  // =========================================================================
  router.get("/licenses", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { search, status, license_type, limit, offset } = req.query;
      const result = licenseRepo.listAll({
        search: search ? String(search) : undefined,
        status: status ? String(status) : undefined,
        license_type: license_type ? String(license_type) : undefined,
        limit: limit ? parseInt(String(limit), 10) : 50,
        offset: offset ? parseInt(String(offset), 10) : 0,
      });

      const response: ApiSuccessResponse<typeof result> = {
        success: true,
        data: result,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 3A. LICENSE INVENTORY & SALES ALLOCATION (Phase 13B)
  // =========================================================================
  router.get("/sales-channels", (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ success: true, data: { channels: inventoryService.channels.list() } });
    } catch (err) { next(err); }
  });

  router.patch("/sales-channels/:id/status", inventoryMutationLimiter, (req: Request, res: Response, next: NextFunction) => {
    try {
      const channel = inventoryService.updateChannelStatus({
        channelId: String(req.params.id), status: req.body?.status, adminUserId: req.user!.id,
      });
      res.json({ success: true, data: { channel } });
    } catch (err) { next(err); }
  });

  router.post("/license-batches", inventoryMutationLimiter, (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = inventoryService.generateBatch({
        adminUserId: req.user!.id,
        product: req.body?.product,
        quantity: req.body?.quantity,
        activationLimit: req.body?.activation_limit,
        salesChannelCode: req.body?.sales_channel_code,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  router.get("/license-batches", (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = inventoryService.batches.list({
        channel_id: req.query.channel_id ? String(req.query.channel_id) : undefined,
        license_type: req.query.license_type ? String(req.query.license_type) : undefined,
        billing_cycle: req.query.billing_cycle ? String(req.query.billing_cycle) : undefined,
        limit: req.query.limit ? Math.min(100, Math.max(1, Number(req.query.limit))) : 50,
        offset: req.query.offset ? Math.max(0, Number(req.query.offset)) : 0,
      });
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  router.get("/license-batches/:id", (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ success: true, data: inventoryService.getBatch(String(req.params.id)) });
    } catch (err) { next(err); }
  });

  router.get("/license-inventory/summary", (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ success: true, data: { products: inventoryService.allocations.summary() } });
    } catch (err) { next(err); }
  });

  router.get("/license-inventory", (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.query.product) resolveInventoryProduct(req.query.product);
      const result = inventoryService.allocations.inventory({
        product: req.query.product ? String(req.query.product).toUpperCase() : undefined,
        allocation_status: req.query.allocation_status ? String(req.query.allocation_status).toUpperCase() : undefined,
        license_status: req.query.license_status ? String(req.query.license_status).toUpperCase() : undefined,
        channel_id: req.query.channel_id ? String(req.query.channel_id) : undefined,
        batch_id: req.query.batch_id ? String(req.query.batch_id) : undefined,
        search: req.query.search ? String(req.query.search).slice(0, 200) : undefined,
        limit: req.query.limit ? Math.min(100, Math.max(1, Number(req.query.limit))) : 50,
        offset: req.query.offset ? Math.max(0, Number(req.query.offset)) : 0,
      });
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  router.post("/license-allocations/:id/release", inventoryMutationLimiter, (req: Request, res: Response, next: NextFunction) => {
    try {
      const allocation = inventoryService.releaseAllocation({
        allocationId: String(req.params.id), adminUserId: req.user!.id,
        acknowledged: req.body?.acknowledged, note: req.body?.note,
      });
      res.json({ success: true, data: { allocation } });
    } catch (err) { next(err); }
  });

  router.get("/licenses/:id", (req: Request, res: Response, next: NextFunction) => {
    try {
      const license = licenseRepo.findById(String(req.params.id));
      if (!license) {
        throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
      }

      const plan = planRepo.findById(license.plan_id);
      const user = license.user_id ? userRepo.findById(license.user_id) : null;
      const devices = deviceRepo.findByLicenseId(license.id);
      const safeLicense = safeAdminLicenseDto(license);

      const response: ApiSuccessResponse<{
        license: typeof safeLicense;
        plan: typeof plan;
        user: typeof user;
        devices: typeof devices;
      }> = {
        success: true,
        data: {
          license: safeLicense,
          plan,
          user,
          devices,
        },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post("/licenses/:id/reveal", licenseRevealLimiter, (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = db.transaction(() => {
        const license = licenseRepo.findById(String(req.params.id));
        if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
        const licenseKey = revealLicenseCredential(license);
        auditRepo.log({
          admin_user_id: req.user!.id,
          action: "LICENSE_KEY_REVEALED",
          target_type: "LICENSE",
          target_id: license.id,
          metadata: { license_id: license.id, key_prefix: license.key_prefix },
        });
        return { license_id: license.id, key_prefix: license.key_prefix, license_key: licenseKey };
      }).immediate();
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Pragma", "no-cache");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  router.post("/licenses/generate", inventoryMutationLimiter, (req: Request, res: Response, next: NextFunction) => {
    try {
      if (String(req.body?.plan_code || "PRO").toUpperCase() !== "PRO") {
        throw new AppError(400, "INVALID_INVENTORY_PRODUCT", "Only PRO inventory can be generated.");
      }
      const type = String(req.body?.license_type || "").toUpperCase();
      const cycle = String(req.body?.billing_cycle || "").toUpperCase();
      const product = type === "LIFETIME" ? "PRO_LIFETIME"
        : cycle === "MONTHLY" ? "PRO_MONTHLY"
          : cycle === "YEARLY" ? "PRO_YEARLY" : "";
      const generated = inventoryService.generateBatch({
        adminUserId: req.user!.id, product, quantity: 1,
        activationLimit: req.body?.activation_limit, salesChannelCode: req.body?.sales_channel_code,
      });
      const item = generated.keys[0];
      const batch = generated.batch;
      const response: ApiSuccessResponse<any> = {
        success: true,
        data: {
          license_id: item.license_id,
          raw_key: item.raw_key,
          license_key: item.raw_key,
          key_prefix: item.key_prefix,
          plan_code: "PRO",
          license_type: batch.license_type,
          billing_cycle: batch.billing_cycle,
          activation_limit: batch.activation_limit,
          status: "INACTIVE",
          batch_id: batch.id,
          warning: generated.warning,
        },
      };
      res.setHeader("Cache-Control", "no-store");
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post("/licenses/:id/revoke", (req: Request, res: Response, next: NextFunction) => {
    try {
      const license = licenseRepo.findById(String(req.params.id));
      if (!license) {
        throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
      }

      licenseRepo.updateStatus(license.id, "REVOKED");
      const updated = licenseRepo.findById(license.id)!;

      // Atomically log audit trail
      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "REVOKE_LICENSE",
        target_type: "LICENSE",
        target_id: license.id,
        metadata: {
          key_prefix: license.key_prefix,
          previous_status: license.status,
          new_status: "REVOKED",
        },
      });

      const safeUpdated = safeAdminLicenseDto(updated);
      const response: ApiSuccessResponse<{ license: typeof safeUpdated; revoked: boolean }> = {
        success: true,
        data: { license: safeUpdated, revoked: true },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post("/licenses/:id/restore", (req: Request, res: Response, next: NextFunction) => {
    try {
      const license = licenseRepo.findById(String(req.params.id));
      if (!license) {
        throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
      }

      const restored = licenseRepo.restoreLicense(license.id);

      // Atomically log audit trail
      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "RESTORE_LICENSE",
        target_type: "LICENSE",
        target_id: license.id,
        metadata: {
          key_prefix: license.key_prefix,
          previous_status: license.status,
          new_status: restored?.status,
        },
      });

      const safeRestored = safeAdminLicenseDto(restored!);
      const response: ApiSuccessResponse<{ license: typeof safeRestored; restored: boolean }> = {
        success: true,
        data: { license: safeRestored, restored: true },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 4. DEVICE MANAGEMENT (GET, POST /:id/release)
  // =========================================================================
  router.get("/devices", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { search, status, limit, offset } = req.query;
      const result = deviceRepo.listAll({
        search: search ? String(search) : undefined,
        status: status ? String(status) : undefined,
        limit: limit ? parseInt(String(limit), 10) : 50,
        offset: offset ? parseInt(String(offset), 10) : 0,
      });

      const response: ApiSuccessResponse<typeof result> = {
        success: true,
        data: result,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post("/devices/:id/release", (req: Request, res: Response, next: NextFunction) => {
    try {
      const released = deviceService.release(String(req.params.id));
      if (!released) {
        throw new AppError(404, "DEVICE_NOT_FOUND", "Device not found.");
      }
      const device = released.device;

      // Atomically log audit trail
      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "RELEASE_DEVICE",
        target_type: "DEVICE",
        target_id: device.id,
        metadata: {
          device_identifier: device.device_identifier,
          device_name: device.device_name,
          user_id: device.user_id,
          license_id: device.license_id,
        },
      });

      const response: ApiSuccessResponse<{ device: typeof device; released: boolean }> = {
        success: true,
        data: { device, released: true },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 5. AUDIT LOGS (GET /api/v1/admin/audit-logs) — READ-ONLY
  // =========================================================================
  router.get("/audit-logs", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { action, admin_user_id, limit, offset } = req.query;
      const result = auditRepo.list({
        action: action ? String(action) : undefined,
        admin_user_id: admin_user_id ? String(admin_user_id) : undefined,
        limit: limit ? parseInt(String(limit), 10) : 100,
        offset: offset ? parseInt(String(offset), 10) : 0,
      });

      const response: ApiSuccessResponse<typeof result> = {
        success: true,
        data: result,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 6. COMMERCE ADMINISTRATION FOUNDATION (Order Settings & Promotion Definitions)
  // =========================================================================
  router.get("/commerce/settings", (req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = commerceRepo.getSettings();
      const response: ApiSuccessResponse<typeof settings> = {
        success: true,
        data: settings,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.put("/commerce/settings", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { order_mode, is_ordering_open, scheduled_open_time, scheduled_close_time, timezone, closed_message } = req.body;

      if (order_mode && order_mode !== "MANUAL" && order_mode !== "SCHEDULED") {
        throw new AppError(400, "INVALID_ORDER_MODE", "order_mode must be MANUAL or SCHEDULED.");
      }

      const updated = commerceRepo.updateSettings({
        order_mode: order_mode as OrderMode,
        is_ordering_open: typeof is_ordering_open === "boolean" ? is_ordering_open : undefined,
        scheduled_open_time: typeof scheduled_open_time === "string" ? scheduled_open_time : undefined,
        scheduled_close_time: typeof scheduled_close_time === "string" ? scheduled_close_time : undefined,
        timezone: typeof timezone === "string" ? timezone : undefined,
        closed_message: typeof closed_message === "string" ? closed_message : undefined,
      });

      // Atomically log audit trail
      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "UPDATE_COMMERCE_SETTINGS",
        target_type: "COMMERCE_SETTINGS",
        target_id: "default_settings",
        metadata: {
          order_mode: updated.order_mode,
          is_ordering_open: updated.is_ordering_open,
          timezone: updated.timezone,
        },
      });

      const response: ApiSuccessResponse<typeof updated> = {
        success: true,
        data: updated,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.get("/commerce/promotions", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.query;
      const promotions = commerceRepo.listPromotions({
        status: status ? String(status) : undefined,
      });
      const response: ApiSuccessResponse<typeof promotions> = {
        success: true,
        data: promotions,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post("/commerce/promotions", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { code, description, discount_type, discount_value, applicable_plans, start_at, end_at, usage_limit, per_user_limit, status } = req.body;

      if (!code || typeof code !== "string" || !code.trim()) {
        throw new AppError(400, "CODE_REQUIRED", "Promo code is required.");
      }
      const discType = String(discount_type).toUpperCase() as DiscountType;
      if (discType !== "PERCENTAGE" && discType !== "FIXED") {
        throw new AppError(400, "INVALID_DISCOUNT_TYPE", "discount_type must be PERCENTAGE or FIXED.");
      }
      if (typeof discount_value !== "number" || discount_value <= 0) {
        throw new AppError(400, "INVALID_DISCOUNT_VALUE", "discount_value must be a positive number.");
      }

      const existing = commerceRepo.findPromotionByCode(code);
      if (existing) {
        throw new AppError(409, "PROMOTION_ALREADY_EXISTS", `Promo code '${code.trim().toUpperCase()}' already exists.`);
      }

      const created = commerceRepo.createPromotion({
        code,
        description,
        discount_type: discType,
        discount_value,
        applicable_plans: typeof applicable_plans === "string" ? applicable_plans : "ALL",
        start_at: typeof start_at === "number" ? start_at : null,
        end_at: typeof end_at === "number" ? end_at : null,
        usage_limit: typeof usage_limit === "number" ? usage_limit : null,
        per_user_limit: typeof per_user_limit === "number" ? per_user_limit : null,
        status: status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
      });

      // Atomically log audit trail
      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "CREATE_PROMOTION",
        target_type: "PROMOTION",
        target_id: created.id,
        metadata: {
          code: created.code,
          discount_type: created.discount_type,
          discount_value: created.discount_value,
          applicable_plans: created.applicable_plans,
        },
      });

      const response: ApiSuccessResponse<typeof created> = {
        success: true,
        data: created,
      };
      res.status(201).json(response);
    } catch (err) {
      next(err);
    }
  });

  router.put("/commerce/promotions/:id", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { description, discount_type, discount_value, applicable_plans, start_at, end_at, usage_limit, per_user_limit, status } = req.body;
      const existing = commerceRepo.findPromotionById(String(req.params.id));
      if (!existing) {
        throw new AppError(404, "PROMOTION_NOT_FOUND", "Promotion not found.");
      }

      const updated = commerceRepo.updatePromotion(existing.id, {
        description: typeof description !== "undefined" ? description : existing.description,
        discount_type: discount_type ? (String(discount_type).toUpperCase() as DiscountType) : existing.discount_type,
        discount_value: typeof discount_value === "number" ? discount_value : existing.discount_value,
        applicable_plans: typeof applicable_plans === "string" ? applicable_plans : existing.applicable_plans,
        start_at: typeof start_at !== "undefined" ? start_at : existing.start_at,
        end_at: typeof end_at !== "undefined" ? end_at : existing.end_at,
        usage_limit: typeof usage_limit !== "undefined" ? usage_limit : existing.usage_limit,
        per_user_limit: typeof per_user_limit !== "undefined" ? per_user_limit : existing.per_user_limit,
        status: status ? (String(status).toUpperCase() as PromotionStatus) : existing.status,
      });

      // Atomically log audit trail
      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "UPDATE_PROMOTION",
        target_type: "PROMOTION",
        target_id: existing.id,
        metadata: {
          code: existing.code,
          updated_fields: Object.keys(req.body),
        },
      });

      const response: ApiSuccessResponse<typeof updated> = {
        success: true,
        data: updated,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/commerce/promotions/:id/status", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.body;
      const st = String(status).toUpperCase() as PromotionStatus;
      if (st !== "ACTIVE" && st !== "INACTIVE") {
        throw new AppError(400, "INVALID_STATUS", "status must be ACTIVE or INACTIVE.");
      }

      const updated = commerceRepo.togglePromotionStatus(String(req.params.id), st);
      if (!updated) {
        throw new AppError(404, "PROMOTION_NOT_FOUND", "Promotion not found.");
      }

      // Atomically log audit trail
      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "TOGGLE_PROMOTION",
        target_type: "PROMOTION",
        target_id: updated.id,
        metadata: {
          code: updated.code,
          status: updated.status,
        },
      });

      const response: ApiSuccessResponse<typeof updated> = {
        success: true,
        data: updated,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 7. ADMIN NOTIFICATION FOUNDATION (GET, PUT, POST /test-email)
  // =========================================================================
  router.get("/notifications/settings", (req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = notificationRepo.getSettings();
      const response: ApiSuccessResponse<typeof settings> = {
        success: true,
        data: settings,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.put("/notifications/settings", (req: Request, res: Response, next: NextFunction) => {
    try {
      const { recipient_emails, notify_on_payment_proof, notify_on_license_alert, notify_on_system_alert, is_enabled } = req.body;

      const updated = notificationRepo.updateSettings({
        recipient_emails: typeof recipient_emails === "string" ? recipient_emails : undefined,
        notify_on_payment_proof: typeof notify_on_payment_proof === "boolean" ? notify_on_payment_proof : undefined,
        notify_on_license_alert: typeof notify_on_license_alert === "boolean" ? notify_on_license_alert : undefined,
        notify_on_system_alert: typeof notify_on_system_alert === "boolean" ? notify_on_system_alert : undefined,
        is_enabled: typeof is_enabled === "boolean" ? is_enabled : undefined,
      });

      // Atomically log audit trail
      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "UPDATE_NOTIFICATION_SETTINGS",
        target_type: "NOTIFICATION_SETTINGS",
        target_id: "default_notification_settings",
        metadata: {
          recipient_emails: updated.recipient_emails,
          is_enabled: updated.is_enabled,
        },
      });

      const response: ApiSuccessResponse<typeof updated> = {
        success: true,
        data: updated,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.post("/notifications/test-email", (req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = notificationRepo.getSettings();
      const recipients = settings.recipient_emails
        ? settings.recipient_emails.split(",").map(e => e.trim()).filter(Boolean)
        : [req.user!.email];

      if (recipients.length === 0) {
        throw new AppError(400, "NO_RECIPIENTS_CONFIGURED", "No admin recipient emails configured.");
      }

      // Atomically log audit trail
      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "SEND_TEST_EMAIL",
        target_type: "NOTIFICATION",
        target_id: null,
        metadata: {
          recipients,
          timestamp: Date.now(),
        },
      });

      const response: ApiSuccessResponse<{
        sent: boolean;
        recipients: string[];
        message: string;
      }> = {
        success: true,
        data: {
          sent: true,
          recipients,
          message: `Email pengujian simulasi berhasil dikirim ke: ${recipients.join(", ")}.`,
        },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // Feedback & Testimonial Moderation Endpoints
  const feedbackRepository = new FeedbackRepository(db);

  router.get("/feedbacks", (req: Request, res: Response, next: NextFunction) => {
    try {
      const rating = req.query.rating ? parseInt(req.query.rating as string, 10) : undefined;
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const is_featured = req.query.is_featured !== undefined ? req.query.is_featured === "true" : undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 50;
      const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : 0;

      const result = feedbackRepository.listAll({ rating, status, is_featured, limit, offset });
      const response: ApiSuccessResponse<typeof result> = {
        success: true,
        data: result,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/feedbacks/:id", (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const { is_featured, status, admin_notes } = req.body || {};

      const updated = feedbackRepository.update(id, {
        is_featured: typeof is_featured === "boolean" ? is_featured : undefined,
        status: status,
        admin_notes: typeof admin_notes === "string" ? admin_notes : undefined,
      });

      if (!updated) {
        res.status(404).json({ success: false, error: { code: "FEEDBACK_NOT_FOUND", message: "Ulasan tidak ditemukan." } });
        return;
      }

      auditRepo.log({
        admin_user_id: req.user!.id,
        action: "UPDATE_FEEDBACK",
        target_type: "feedback",
        target_id: id,
        metadata: { is_featured, status, admin_notes },
      });

      const response: ApiSuccessResponse<typeof updated> = {
        success: true,
        data: updated,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
