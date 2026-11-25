import express, { Router } from "express";
import { authenticateToken } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { StudioQuotaService } from "../services/studioQuotaService.js";

export function createStudioQuotaRoutes(deps: {
  service: StudioQuotaService;
  userRepo: { findById(id: string): any };
  licenseRepo: { findByUserId(id: string): any };
  planRepo: { findById(id: string): any };
  entitlementService: { selectCurrentLicense(licenses: any[]): any };
}): Router {
  const router = Router();

  async function resolvePlanCode(userId: string): Promise<string> {
    const user = await deps.userRepo.findById(userId);
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    const licenses = await deps.licenseRepo.findByUserId(userId);
    const active = deps.entitlementService.selectCurrentLicense(licenses || []);
    if (!active) return "FREE";
    const plan = await deps.planRepo.findById(active.plan_id);
    return plan?.code || "FREE";
  }

  router.get("/quota/status", authenticateToken, async (req, res, next) => {
    try {
      const planCode = await resolvePlanCode(req.user!.id);
      const status = await deps.service.getStatus(req.user!.id, planCode);
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: status });
    } catch (err) {
      next(err);
    }
  });

  // Ordinary app usage credits the day's winstreak without touching studio quota.
  router.post("/quota/streak/touch", authenticateToken, async (req, res, next) => {
    try {
      const planCode = await resolvePlanCode(req.user!.id);
      const status = await deps.service.touchStreak(req.user!.id, planCode);
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: status });
    } catch (err) {
      next(err);
    }
  });

  router.post("/quota/session/start", authenticateToken, async (req, res, next) => {
    try {
      const planCode = await resolvePlanCode(req.user!.id);
      const result = await deps.service.startOrReuseSession(req.user!.id, planCode);
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
