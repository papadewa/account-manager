import { Request, Response, Router } from "express";
import { ApiSuccessResponse } from "../../../../shared/api-types.js";
import { PortalService } from "../services/portalService.js";
import { CommercePricingService } from "../services/commercePricingService.js";
import { FeedbackRepository } from "../repositories/feedbackRepository.js";

export function createPublicRoutes(portal: PortalService, pricing: CommercePricingService, feedbackRepo?: FeedbackRepository): Router {
  const router = Router();

  router.get("/plans", (_req: Request, res: Response) => {
    const data = pricing.publicPlans();
    const response: ApiSuccessResponse<typeof data> = { success: true, data };
    res.setHeader("Cache-Control", "no-store");
    res.json(response);
  });

  router.get("/releases/latest", (req: Request, res: Response) => {
    const data = portal.getLatestRelease(
      typeof req.query.platform === "string" ? req.query.platform : "win32",
      typeof req.query.architecture === "string" ? req.query.architecture : "x64",
    );
    const response: ApiSuccessResponse<typeof data> = { success: true, data };
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    res.json(response);
  });

  router.get("/testimonials", (req: Request, res: Response) => {
    const limit = typeof req.query.limit === "string" ? Math.min(20, Math.max(1, parseInt(req.query.limit, 10) || 6)) : 6;
    const data = feedbackRepo ? feedbackRepo.listPublicTestimonials(limit) : [];
    const response: ApiSuccessResponse<typeof data> = { success: true, data };
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
    res.json(response);
  });

  return router;
}
