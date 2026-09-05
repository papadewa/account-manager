import { Router, Request, Response } from "express";
import { ApiSuccessResponse } from "../../../../shared/api-types.js";

export function createHealthRoutes(): Router {
  const router = Router();

  router.get("/", (req: Request, res: Response) => {
    const response: ApiSuccessResponse<{
      status: string;
      version: string;
      timestamp: number;
      uptime: number;
    }> = {
      success: true,
      data: {
        status: "healthy",
        version: "1.0.0",
        timestamp: Date.now(),
        uptime: process.uptime(),
      },
    };
    res.json(response);
  });

  return router;
}
