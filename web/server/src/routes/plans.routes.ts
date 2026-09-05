import { Router, Request, Response, NextFunction } from "express";
import { PlanRepository } from "../repositories/planRepository.js";
import { AppError } from "../middleware/errorHandler.js";
import { ApiSuccessResponse, PlanEntity } from "../../../../shared/api-types.js";

export function createPlansRoutes(planRepo: PlanRepository): Router {
  const router = Router();

  /**
   * GET /api/v1/plans
   * List available subscription plans
   */
  router.get("/", (req: Request, res: Response, next: NextFunction) => {
    try {
      const plans = planRepo.listActive();
      const response: ApiSuccessResponse<PlanEntity[]> = {
        success: true,
        data: plans,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/v1/plans/:code
   * Get plan details by plan code (FREE, PRO, LIFETIME)
   */
  router.get("/:code", (req: Request, res: Response, next: NextFunction) => {
    try {
      const plan = planRepo.findByCode(String(req.params.code));
      if (!plan) {
        throw new AppError(404, "PLAN_NOT_FOUND", "Plan code not found.");
      }
      const response: ApiSuccessResponse<PlanEntity> = {
        success: true,
        data: plan,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
