import express, { Router, type RequestHandler, type ErrorRequestHandler } from "express";
import { authenticateToken, requireAdmin } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { createRateLimiter } from "../middleware/rateLimiter.js";
import type { BugReportService } from "../services/bugReportService.js";

// Installed before the global 1 MB parser. The rest of the app keeps its existing limit.
export const bugBodyParser = express.json({ limit: "32kb", strict: true });
export const bugBodyError: ErrorRequestHandler = (error, _req, _res, next) => {
  next(new AppError(error?.type === "entity.too.large" ? 413 : 400, "INVALID_BUG_BODY", "Bug report body must be valid JSON within 32 KB."));
};
export function createBugRoutes(service: BugReportService): Router {
  const router = Router();
  const authenticated = createRateLimiter({ windowMs: 3600_000, maxRequests: 10, keyGenerator: req => req.user!.id });
  const anonymous = createRateLimiter({ windowMs: 3600_000, maxRequests: 5 });
  router.post("/", (req, res, next) => {
    if (req.headers.authorization !== undefined) return void authenticateToken(req, res, next);
    next();
  }, (req, res, next) => (req.user ? authenticated : anonymous)(req, res, next), async (req, res, next) => {
    try {
      const data = await service.create(req.body, req.user?.id ?? null, req.header("x-device-id"), req.header("x-app-version"));
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json({ success: true, data });
    } catch (error) { next(error); }
  });
  return router;
}
export function createAdminBugRoutes(service: BugReportService, mutationLimiter: RequestHandler): Router {
  const router = Router();
  router.use(authenticateToken, requireAdmin);
  router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  router.get("/", async (req, res, next) => {
    try { res.json({ success: true, data: await service.list(req.query) }); } catch (error) { next(error); }
  });
  router.get("/:id", async (req, res, next) => {
    try { res.json({ success: true, data: await service.detail(req.params.id) }); } catch (error) { next(error); }
  });
  router.patch("/:id", mutationLimiter, async (req, res, next) => {
    try { res.json({ success: true, data: await service.update(String(req.params.id), req.body, req.user!.id) }); } catch (error) { next(error); }
  });
  return router;
}
