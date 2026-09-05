import { NextFunction, Request, Response, Router } from "express";
import { ApiSuccessResponse, PortalDeviceReleaseDto, PortalLicenseClaimDto } from "../../../../shared/api-types.js";
import { AppError } from "../middleware/errorHandler.js";
import { createRateLimiter } from "../middleware/rateLimiter.js";
import { createCsrfProtection, createWebSessionAuthentication } from "../middleware/webSessionAuth.js";
import { UserRepository } from "../repositories/userRepository.js";
import { WebSessionRepository } from "../repositories/webSessionRepository.js";
import { DeviceService } from "../services/deviceService.js";
import { PortalService } from "../services/portalService.js";
import { LicenseClaimService } from "../services/licenseClaimService.js";
import { WebSessionService } from "../services/webSessionService.js";

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function createPortalRoutes(
  users: UserRepository,
  sessions: WebSessionRepository,
  portal: PortalService,
  deviceService: DeviceService,
  licenseClaims: LicenseClaimService,
): Router {
  const router = Router();
  const sessionService = new WebSessionService(sessions, users);
  const authenticate = createWebSessionAuthentication(sessionService);
  const csrf = createCsrfProtection(sessionService);
  const releaseLimiter = createRateLimiter({
    windowMs: positiveInteger(process.env.PORTAL_MUTATION_RATE_LIMIT_WINDOW_MS, 60_000),
    maxRequests: positiveInteger(process.env.PORTAL_MUTATION_RATE_LIMIT_MAX_REQUESTS, 20),
    message: "Too many portal mutation requests. Please try again later.",
    keyGenerator: req => req.webAuth?.user.id || req.ip || "unknown",
  });
  const claimLimiter = createRateLimiter({
    windowMs: positiveInteger(process.env.PORTAL_LICENSE_CLAIM_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    maxRequests: positiveInteger(process.env.PORTAL_LICENSE_CLAIM_RATE_LIMIT_MAX_REQUESTS, 20),
    message: "Too many license claim attempts. Please try again later.",
    keyGenerator: req => req.webAuth?.user.id || req.ip || "unknown",
  });

  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.use(authenticate);
  router.use((req: Request, _res: Response, next: NextFunction) => {
    const current = req.webAuth ? users.findById(req.webAuth.user.id) : null;
    if (!current) return next(new AppError(401, "UNAUTHENTICATED", "Portal authentication is required."));
    if (current.status === "SUSPENDED") {
      sessions.revokeAllForUser(current.id, Date.now());
      return next(new AppError(403, "USER_SUSPENDED", "User account is suspended."));
    }
    if (current.status === "DISABLED") {
      sessions.revokeAllForUser(current.id, Date.now());
      return next(new AppError(403, "USER_DISABLED", "User account is disabled."));
    }
    req.webAuth!.user = current;
    next();
  });

  router.get("/overview", (req: Request, res: Response) => {
    const data = portal.getOverview(
      req.webAuth!.user,
      typeof req.query.platform === "string" ? req.query.platform : "win32",
      typeof req.query.architecture === "string" ? req.query.architecture : "x64",
    );
    const response: ApiSuccessResponse<typeof data> = { success: true, data };
    res.setHeader("Cache-Control", "no-store");
    res.json(response);
  });

  router.get("/licenses", (req: Request, res: Response) => {
    const data = portal.getLicenses(req.webAuth!.user);
    const response: ApiSuccessResponse<typeof data> = { success: true, data };
    res.setHeader("Cache-Control", "no-store");
    res.json(response);
  });

  router.post("/licenses/claim", claimLimiter, csrf, (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: PortalLicenseClaimDto = licenseClaims.claim(req.webAuth!.user, req.body?.license_key);
      const response: ApiSuccessResponse<PortalLicenseClaimDto> = { success: true, data };
      res.setHeader("Cache-Control", "no-store");
      res.json(response);
    } catch (error) {
      next(error);
    }
  });

  router.get("/devices", (req: Request, res: Response) => {
    const data = portal.getDevices(req.webAuth!.user.id);
    const response: ApiSuccessResponse<typeof data> = { success: true, data };
    res.setHeader("Cache-Control", "no-store");
    res.json(response);
  });

  router.post("/devices/:id/release", releaseLimiter, csrf, (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = deviceService.release(String(req.params.id), req.webAuth!.user.id);
      if (!result) throw new AppError(404, "DEVICE_NOT_FOUND", "Device not found.");
      const data: PortalDeviceReleaseDto = {
        released: true,
        alreadyReleased: result.alreadyReleased,
        device: portal.mapDevice(result.device),
      };
      const response: ApiSuccessResponse<PortalDeviceReleaseDto> = { success: true, data };
      res.setHeader("Cache-Control", "no-store");
      res.json(response);
    } catch (error) {
      next(error);
    }
  });

  router.get("/releases", (req: Request, res: Response) => {
    const data = portal.getReleases(
      typeof req.query.platform === "string" ? req.query.platform : "win32",
      typeof req.query.architecture === "string" ? req.query.architecture : "x64",
    );
    const response: ApiSuccessResponse<typeof data> = { success: true, data };
    res.json(response);
  });

  return router;
}
