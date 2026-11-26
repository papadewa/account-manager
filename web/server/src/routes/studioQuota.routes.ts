import express, { Router } from "express";
import { authenticateToken } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { StudioQuotaService } from "../services/studioQuotaService.js";

/**
 * Studio quota tier for a resolved license. A LIFETIME license keeps the PRO
 * plan row, so the tier must come from `license_type`, never from `plan.code`.
 */
export function studioPlanCodeFor(
  license: { license_type?: string | null } | null | undefined,
  planCode: string | null | undefined
): string {
  if (!license) return "FREE";
  if (String(license.license_type || "").toUpperCase() === "LIFETIME") return "LIFETIME";
  return planCode || "FREE";
}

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
    return studioPlanCodeFor(active, plan?.code);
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
