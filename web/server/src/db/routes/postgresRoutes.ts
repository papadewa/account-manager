import { Router, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { v4 as uuidv4 } from "uuid";
import {
  ApiSuccessResponse,
  AdminOverviewStats,
  DiscountType,
  PromotionStatus,
  OrderMode,
  UserEntity,
  DeviceEntity,
  LicenseEntity,
  EntitlementPayload,
  PortalLicenseClaimDto,
  PortalDeviceReleaseDto,
  LicenseType,
  BillingCycle,
  ReleaseChannel,
  UpdateManifest,
} from "../../../../../shared/api-types.js";
import { safeReleaseDownloadUrl } from "../../services/releaseUrlPolicy.js";
import { compareSemver } from "../../routes/updates.routes.js";
import { AppError } from "../../middleware/errorHandler.js";
import { authenticateToken, requireAdmin, requireRole, generateToken } from "../../middleware/auth.js";
import { createRateLimiter } from "../../middleware/rateLimiter.js";
import { safeAdminLicenseDto } from "../../security/licenseCredentialDto.js";
import { safeAdminUserListDto } from "../../security/adminUserDto.js";
import { revealLicenseCredential } from "../../services/licenseCredentialRecoveryService.js";
import {
  clearWebSessionCookie,
  readCookie,
  setWebSessionCookie,
  webSessionCookieOptions,
} from "../../middleware/webSessionAuth.js";
import {
  DefaultGoogleWebAuthProvider,
  getGoogleWebAuthConfig,
  GoogleWebAuthProvider,
  GoogleWebAuthStateService,
  buildDesktopBridgeReturnTo,
  parseDesktopBridgeReturnTo,
} from "../../services/googleWebAuthService.js";
import { WEB_SESSION_IDLE_TIMEOUT_MS, generateOpaqueToken, hashOpaqueToken } from "../../services/webSessionService.js";
import { parseActivationLimit } from "../../services/licensePolicy.js";
import { emailService } from "../../services/emailService.js";
import { PostgresDatabase } from "../postgres.js";
import { PostgresUserRepository } from "../repositories/userRepository.js";
import { PostgresPlanRepository } from "../repositories/planRepository.js";
import { PostgresLicenseRepository } from "../repositories/licenseRepository.js";
import { PostgresDeviceRepository } from "../repositories/deviceRepository.js";
import { PostgresVersionRepository } from "../repositories/versionRepository.js";
import { PostgresAuditRepository } from "../repositories/auditRepository.js";
import { PostgresCommerceRepository } from "../repositories/commerceRepository.js";
import { PostgresNotificationRepository } from "../repositories/notificationRepository.js";
import { PostgresWebSessionRepository } from "../repositories/webSessionRepository.js";
import { PostgresWebOAuthStateRepository } from "../repositories/webOAuthStateRepository.js";
import {
  PostgresLicenseAllocationRepository,
  PostgresLicenseBatchRepository,
  PostgresSalesChannelRepository,
} from "../repositories/licenseInventoryRepository.js";
import { PostgresResourceRepository } from "../repositories/resourceRepository.js";
import { PostgresDeviceCheckInService } from "../services/postgresDeviceCheckInService.js";
import { PostgresDeviceService } from "../services/postgresDeviceService.js";
import { PostgresLicenseStartService } from "../services/postgresLicenseStartService.js";
import { PostgresLicenseClaimService } from "../services/postgresLicenseClaimService.js";
import { PostgresCommercePricingService } from "../services/postgresCommercePricingService.js";
import { PostgresLicenseInventoryService } from "../services/postgresLicenseInventoryService.js";
import { PostgresPortalService } from "../services/postgresPortalService.js";
import { PostgresWebSessionService } from "../services/postgresWebSessionService.js";
import { EntitlementService } from "../../services/entitlementService.js";
import { StudioQuotaService } from "../../services/studioQuotaService.js";
import { createStudioQuotaRoutes } from "../../routes/studioQuota.routes.js";
import { createBugRoutes, createAdminBugRoutes } from "../../routes/bugs.routes.js";
import { BugReportService } from "../../services/bugReportService.js";
import { PostgresBugReportRepository } from "../repositories/bugReportRepository.js";

export interface PostgresRouteDependencies {
  postgres: PostgresDatabase;
  userRepo: PostgresUserRepository;
  planRepo: PostgresPlanRepository;
  licenseRepo: PostgresLicenseRepository;
  deviceRepo: PostgresDeviceRepository;
  versionRepo: PostgresVersionRepository;
  auditRepo: PostgresAuditRepository;
  commerceRepo: PostgresCommerceRepository;
  notificationRepo: PostgresNotificationRepository;
  webSessionRepo: PostgresWebSessionRepository;
  webOAuthStateRepo: PostgresWebOAuthStateRepository;
  allocationsRepo: PostgresLicenseAllocationRepository;
  batchesRepo: PostgresLicenseBatchRepository;
  channelsRepo: PostgresSalesChannelRepository;
  resourceRepo: PostgresResourceRepository;
  deviceCheckIn: PostgresDeviceCheckInService;
  deviceService: PostgresDeviceService;
  licenseStart: PostgresLicenseStartService;
  licenseClaim: PostgresLicenseClaimService;
  pricingService: PostgresCommercePricingService;
  inventoryService: PostgresLicenseInventoryService;
  portalService: PostgresPortalService;
  sessionService: PostgresWebSessionService;
  googleWebAuthProvider?: GoogleWebAuthProvider;
  studioQuotaService: StudioQuotaService;
}

function callbackFailureCode(error: unknown): string {
  if (!(error instanceof AppError)) return "authentication_failed";
  const allowed = new Set([
    "OAUTH_STATE_REQUIRED",
    "OAUTH_STATE_MISMATCH",
    "OAUTH_STATE_EXPIRED",
    "OAUTH_STATE_USED",
    "OAUTH_STATE_INVALID",
    "GOOGLE_WEB_AUTH_FAILED",
    "GOOGLE_WEB_PROFILE_FAILED",
    "GOOGLE_WEB_IDENTITY_INVALID",
    "USER_SUSPENDED",
    "USER_DISABLED",
    "WEB_OAUTH_NOT_CONFIGURED",
  ]);
  return allowed.has(error.code) ? error.code.toLowerCase() : "authentication_failed";
}

function safeLicenseDto(license: LicenseEntity) {
  return safeAdminLicenseDto(license);
}

export function createPostgresApiV1Routes(deps: PostgresRouteDependencies): Router {
  const router = Router();
  const entitlementService = new EntitlementService(deps.planRepo.toSyncLookup());
  const stateService = new GoogleWebAuthStateService(deps.webOAuthStateRepo);
  const authProvider = deps.googleWebAuthProvider || new DefaultGoogleWebAuthProvider();

  // Web session authentication middleware for PostgreSQL
  const authenticateWebSession = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      req.webAuth = await deps.sessionService.authenticate(readCookie(req));
      next();
    } catch (error) {
      if (error instanceof AppError && [401, 403].includes(error.statusCode)) {
        clearWebSessionCookie(res);
      }
      next(error);
    }
  };

  const csrfProtection = (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (!req.webAuth) {
        throw new AppError(401, "WEB_SESSION_REQUIRED", "A valid web session is required.");
      }
      const value = req.get("X-CSRF-Token");
      deps.sessionService.validateCsrf(req.webAuth.session, value);
      next();
    } catch (error) {
      next(error);
    }
  };

  // Rate limiters
  const mutationLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 30,
    message: "Too many mutation requests. Please wait before trying again.",
  });
  // Phase D (R4): dedicated limiter for sensitive user mutations (promote /
  // suspend / restore / status). 30/min per admin mirrors the sqlite engine
  // and never gates GET/list/search traffic.
  const userMutationLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 30,
    message: "Too many user changes. Please wait before trying again.",
    keyGenerator: req => req.user?.id || req.ip || "unknown_admin",
  });
  const claimLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 20,
    message: "Too many license claim attempts. Please try again later.",
    keyGenerator: req => req.webAuth?.user.id || req.ip || "unknown",
  });
  const releaseLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    message: "Too many portal mutation requests. Please try again later.",
    keyGenerator: req => req.webAuth?.user.id || req.ip || "unknown",
  });
  const licenseRevealLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    message: "Too many license reveal requests. Please wait before trying again.",
    keyGenerator: req => req.user?.id || req.ip || "unknown_admin",
  });

  // ==========================================
  // 1. HEALTH
  // ==========================================
  const health = Router();
  health.get("/", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      success: true,
      data: {
        status: "healthy",
        check: "liveness",
        version: "1.0.0",
        timestamp: Date.now(),
        uptime: process.uptime(),
      },
    });
  });
  health.get("/ready", async (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const configuredTimeout = Number.parseInt(process.env.READINESS_TIMEOUT_MS || "3000", 10);
    const timeoutMs = Number.isInteger(configuredTimeout) && configuredTimeout >= 100 && configuredTimeout <= 30000
      ? configuredTimeout
      : 3000;
    try {
      await deps.postgres.ready(timeoutMs);
      res.json({
        success: true,
        data: { status: "ready", database: "ready", timestamp: Date.now() },
      });
    } catch {
      res.status(503).json({
        success: false,
        data: { status: "not_ready", database: "unavailable", timestamp: Date.now() },
      });
    }
  });
  router.use("/health", health);

  // ==========================================
  // 2. AUTH
  // ==========================================
  const auth = Router();
  auth.get("/me", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await deps.userRepo.findById(req.user!.id);
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User record does not exist.");
      if (user.status === "SUSPENDED") throw new AppError(403, "USER_SUSPENDED", "User account is suspended.");
      if (user.status === "DISABLED") throw new AppError(403, "USER_DISABLED", "User account is disabled.");
      res.json({ success: true, data: user });
    } catch (err) { next(err); }
  });

  auth.get("/google/config", (_req: Request, res: Response) => {
    const clientId = process.env.GOOGLE_CLIENT_ID || "";
    res.json({
      success: true,
      data: {
        client_id: clientId,
        auth_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        scopes: ["openid", "email", "profile"],
        is_configured: Boolean(clientId && clientId !== "your_google_client_id_here"),
        dev_login_enabled: process.env.NODE_ENV !== "production",
      },
    });
  });

  auth.post("/google/exchange", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { code, code_verifier, redirect_uri, mock_user } = req.body;
      if (mock_user) {
        const isVitestTest = process.env.VITEST === "true" || process.env.NODE_ENV === "test";
        if (process.env.NODE_ENV === "production" || !isVitestTest) {
          throw new AppError(403, "MOCK_AUTH_DISABLED", "Mock authentication is unavailable in production and only allowed in vitest automated test environments.");
        }
      }
      if (!code && !mock_user) {
        throw new AppError(400, "INVALID_AUTH_CODE", "Authorization code is required.");
      }

      let sub = "";
      let email = "";
      let displayName = "";
      let avatarUrl: string | null = null;

      if (mock_user) {
        if (!mock_user.sub || !mock_user.email) {
          throw new AppError(400, "INVALID_USER_FIXTURE", "sub and email required in mock user.");
        }
        sub = String(mock_user.sub);
        email = String(mock_user.email);
        displayName = mock_user.display_name || email.split("@")[0];
        avatarUrl = mock_user.avatar_url || null;
      } else {
        const config = getGoogleWebAuthConfig();
        if (!config) throw new AppError(503, "WEB_OAUTH_NOT_CONFIGURED", "Google web authentication is not configured.");
        const identity = await authProvider.exchangeCode({
          code: String(code),
          codeVerifier: String(code_verifier || ""),
          redirectUri: redirect_uri || "http://127.0.0.1:4000/callback",
        });
        sub = identity.sub;
        email = identity.email;
        displayName = identity.displayName;
        avatarUrl = identity.avatarUrl;
      }

      const existingUser = await deps.userRepo.findByProvider("google", sub);
      if (existingUser) {
        if (existingUser.status === "SUSPENDED") throw new AppError(403, "USER_SUSPENDED", "User account has been suspended.");
        if (existingUser.status === "DISABLED") throw new AppError(403, "USER_DISABLED", "User account has been disabled.");
      }

      const user = await deps.userRepo.upsertGoogleUser(sub, email, displayName, avatarUrl);
      const token = generateToken({
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
      });
      res.json({ success: true, data: { user, token } });
    } catch (err) { next(err); }
  });

  auth.post("/dev-session", async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (process.env.NODE_ENV === "production") {
        throw new AppError(403, "FORBIDDEN", "Endpoint unavailable in production.");
      }
      const { email, display_name, role = "USER" } = req.body;
      if (!email || typeof email !== "string") {
        throw new AppError(400, "INVALID_EMAIL", "Valid email required.");
      }

      let user = await deps.userRepo.findByEmail(email);
      if (!user) {
        user = await deps.userRepo.create({
          id: `usr_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
          provider: "system",
          provider_user_id: `sys_${uuidv4().slice(0, 8)}`,
          email: email.trim().toLowerCase(),
          display_name: display_name || email.split("@")[0],
          avatar_url: null,
          role: role === "ADMIN" ? "ADMIN" : "USER",
          status: "ACTIVE",
          last_login_at: Date.now(),
        });
      } else {
        await deps.userRepo.updateLastLogin(user.id);
      }

      const token = generateToken({
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
      });
      res.json({ success: true, data: { user, token } });
    } catch (err) { next(err); }
  });
  router.use("/auth", auth);

  // ==========================================
  // 3. WEB AUTH
  // ==========================================
  const webAuth = Router();
  webAuth.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  webAuth.get("/google/start", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const request = await stateService.createAuthorizationRequest(req.query.return_to);
      res.redirect(302, request.authorizationUrl);
    } catch (err) { next(err); }
  });

  webAuth.get("/desktop/start", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const port = parseInt(String(req.query.port || ""), 10);
      const state = typeof req.query.state === "string" ? req.query.state.trim() : "";
      const returnTo = buildDesktopBridgeReturnTo(port, state);
      const request = await stateService.createAuthorizationRequest(returnTo);
      res.redirect(302, request.authorizationUrl);
    } catch (err) { next(err); }
  });

  webAuth.get("/google/callback", async (req: Request, res: Response) => {
    let desktopBridge: { port: number; state: string } | null = null;
    try {
      const consumed = await stateService.consumeState(typeof req.query.state === "string" ? req.query.state : undefined);
      desktopBridge = parseDesktopBridgeReturnTo(consumed.returnTo);

      const code = typeof req.query.code === "string" ? req.query.code : "";
      if (!code) throw new AppError(400, "OAUTH_CODE_REQUIRED", "OAuth authorization code is required.");
      const config = getGoogleWebAuthConfig();
      if (!config) throw new AppError(503, "WEB_OAUTH_NOT_CONFIGURED", "Google web authentication is not configured.");
      const identity = await authProvider.exchangeCode({
        code,
        codeVerifier: consumed.codeVerifier,
        redirectUri: config.redirectUri,
      });

      type LoginOutcome =
        | { blockedCode: "USER_SUSPENDED" | "USER_DISABLED"; blockedUserId: string }
        | { user: UserEntity; session: { token: string }; isNewUser: boolean };
      const loginResult: LoginOutcome = await deps.postgres.transaction(async (tx): Promise<LoginOutcome> => {
        const existing = (typeof deps.userRepo.findByProvider === "function" ? await deps.userRepo.findByProvider("google", identity.sub, tx) : null)
          || (typeof deps.userRepo.findByEmail === "function" ? await deps.userRepo.findByEmail(identity.email, tx) : null);
        const isNew = !existing;

        const user = await deps.userRepo.upsertGoogleUser(identity.sub, identity.email, identity.displayName, identity.avatarUrl, tx);
        const current = (await deps.userRepo.findById(user.id, tx))!;
        if (current.status === "SUSPENDED" || current.status === "DISABLED") {
          await deps.webSessionRepo.revokeAllForUser(current.id, Date.now(), tx);
          return { blockedCode: current.status === "SUSPENDED" ? "USER_SUSPENDED" : "USER_DISABLED", blockedUserId: current.id };
        }
        const session = await deps.sessionService.issue(current.id, Date.now(), tx);
        return { user: current, session, isNewUser: isNew };
      });

      if ("blockedCode" in loginResult) {
        // Denied login with an identifiable actor (no secrets in metadata, best-effort).
        try {
          await deps.auditRepo.log({
            admin_user_id: loginResult.blockedUserId,
            action: "ADMIN_LOGIN_DENIED",
            target_type: "USER",
            target_id: loginResult.blockedUserId,
            metadata: { method: "google_oauth", reason: loginResult.blockedCode },
          });
        } catch (auditErr) {
          console.error("[web-auth] admin login audit failed (login-denied):", auditErr);
        }
        throw new AppError(403, loginResult.blockedCode, loginResult.blockedCode === "USER_SUSPENDED" ? "User account is suspended." : "User account is disabled.");
      }

      const { user: currentUser, session: issued, isNewUser } = loginResult;

      // Semantic login boundary: one OAuth callback session issuance = one login (ADMIN role only).
      if (currentUser.role === "ADMIN") {
        try {
          await deps.auditRepo.log({
            admin_user_id: currentUser.id,
            action: "ADMIN_LOGIN_SUCCESS",
            target_type: "USER",
            target_id: currentUser.id,
            metadata: { method: "google_oauth", is_new_user: isNewUser, desktop_bridge: Boolean(desktopBridge) },
          });
        } catch (auditErr) {
          console.error("[web-auth] admin login audit failed (login-success):", auditErr);
        }
      }

      setWebSessionCookie(res, issued.token);

      if (isNewUser) {
        // Asynchronous, non-blocking welcome & privacy assurance email
        emailService.sendWelcomePrivacyEmail({
          to: currentUser.email,
          name: currentUser.display_name || identity.displayName || "Pengguna",
        }).catch((emailErr) => {
          console.error("[web-auth] Failed to dispatch welcome email:", emailErr);
        });
      }

      if (desktopBridge) {
        const desktopToken = generateToken({
          id: currentUser.id,
          email: currentUser.email,
          role: currentUser.role,
          status: currentUser.status,
        });
        return res.redirect(303, `http://127.0.0.1:${desktopBridge.port}/callback?token=${encodeURIComponent(desktopToken)}&web_token=${encodeURIComponent(issued.token)}&state=${encodeURIComponent(desktopBridge.state)}`);
      }

      res.redirect(303, consumed.returnTo);
    } catch (error) {
      console.error("[web-auth] Google OAuth callback error:", error);
      if (desktopBridge) {
        return res.redirect(303, `http://127.0.0.1:${desktopBridge.port}/callback?error=${encodeURIComponent(callbackFailureCode(error))}&state=${encodeURIComponent(desktopBridge.state)}`);
      }
      res.redirect(303, `/login?auth_error=${encodeURIComponent(callbackFailureCode(error))}`);
    }
  });

  webAuth.get("/session", authenticateWebSession, async (req: Request, res: Response) => {
    const authContext = req.webAuth!;
    const csrfToken = generateOpaqueToken();
    await deps.webSessionRepo.updateCsrfHash(authContext.session.id, hashOpaqueToken(csrfToken));

    res.setHeader("Cache-Control", "no-store");
    res.json({
      authenticated: true,
      user: {
        id: authContext.user.id,
        displayName: authContext.user.display_name,
        email: authContext.user.email,
        avatarUrl: authContext.user.avatar_url,
        status: authContext.user.status,
      },
      csrfToken,
      session: {
        expiresAt: authContext.session.expires_at,
        idleTimeoutSeconds: Math.floor(WEB_SESSION_IDLE_TIMEOUT_MS / 1000),
      },
    });
  });

  webAuth.post("/desktop-sso", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user!;
      const issued = await deps.sessionService.issue(user.id, Date.now());
      setWebSessionCookie(res, issued.token);
      res.json({
        success: true,
        webToken: issued.token,
        user: {
          id: user.id,
          email: user.email,
          displayName: (user as any).displayName || (user as any).display_name,
          role: user.role,
        }
      });
    } catch (e) {
      next(e);
    }
  });

  webAuth.get("/admin-token", authenticateWebSession, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.webAuth!.user;
      if (user.role !== "ADMIN") {
        try {
          await deps.auditRepo.log({
            admin_user_id: user.id,
            action: "ADMIN_LOGIN_DENIED",
            target_type: "USER",
            target_id: user.id,
            metadata: { method: "admin_token_bootstrap", reason: "NON_ADMIN_ROLE" },
          });
        } catch (auditErr) {
          console.error("[web-auth] admin login audit failed (admin-token-denied):", auditErr);
        }
        throw new AppError(403, "FORBIDDEN", "Admin access required.");
      }
      const token = generateToken({ id: user.id, email: user.email, role: user.role, status: user.status });
      res.json({ success: true, data: { token } });
    } catch (error) {
      next(error);
    }
  });

  webAuth.post("/logout", async (req: Request, res: Response, next: NextFunction) => {
    const rawToken = readCookie(req);
    if (!rawToken) {
      clearWebSessionCookie(res);
      res.setHeader("Cache-Control", "no-store");
      return res.json({ success: true, loggedOut: true });
    }

    try {
      const authContext = await deps.sessionService.authenticate(rawToken);
      deps.sessionService.validateCsrf(authContext.session, req.get("X-CSRF-Token"));
      await deps.sessionService.revoke(rawToken);
      try {
        await deps.auditRepo.log({
          admin_user_id: authContext.user.id,
          action: "ADMIN_LOGOUT",
          target_type: "WEB_SESSION",
          target_id: authContext.session.id,
          metadata: { method: "web_session_logout", role: authContext.user.role },
        });
      } catch (auditErr) {
        console.error("[web-auth] admin logout audit failed:", auditErr);
      }
    } catch (error) {
      if (!(error instanceof AppError) || ![401, 403].includes(error.statusCode) || error.code === "CSRF_TOKEN_INVALID") {
        return next(error);
      }
    }

    clearWebSessionCookie(res);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, loggedOut: true });
  });
  router.use("/web-auth", webAuth);

  // ==========================================
  // 4. PORTAL
  // ==========================================
  const portal = Router();
  portal.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  portal.use(authenticateWebSession);
  portal.use(async (req: Request, _res: Response, next: NextFunction) => {
    const current = req.webAuth ? await deps.userRepo.findById(req.webAuth.user.id) : null;
    if (!current) return next(new AppError(401, "UNAUTHENTICATED", "Portal authentication is required."));
    if (current.status === "SUSPENDED") {
      await deps.webSessionRepo.revokeAllForUser(current.id, Date.now());
      return next(new AppError(403, "USER_SUSPENDED", "User account is suspended."));
    }
    if (current.status === "DISABLED") {
      await deps.webSessionRepo.revokeAllForUser(current.id, Date.now());
      return next(new AppError(403, "USER_DISABLED", "User account is disabled."));
    }
    req.webAuth!.user = current;
    next();
  });

  portal.get("/overview", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.portalService.getOverview(
        req.webAuth!.user,
        typeof req.query.platform === "string" ? req.query.platform : "win32",
        typeof req.query.architecture === "string" ? req.query.architecture : "x64"
      );
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  portal.get("/licenses", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.portalService.getLicenses(req.webAuth!.user);
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  portal.post("/licenses/claim", claimLimiter, csrfProtection, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: PortalLicenseClaimDto = await deps.licenseClaim.claim(req.webAuth!.user, req.body?.license_key);
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  portal.get("/devices", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.portalService.getDevices(req.webAuth!.user.id);
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  portal.post("/devices/:id/release", releaseLimiter, csrfProtection, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.deviceService.release(String(req.params.id), req.webAuth!.user.id);
      if (!result) throw new AppError(404, "DEVICE_NOT_FOUND", "Device not found.");
      const data: PortalDeviceReleaseDto = {
        released: true,
        alreadyReleased: result.alreadyReleased,
        device: deps.portalService.mapDevice(result.device),
      };
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  portal.get("/releases", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.portalService.getReleases(
        typeof req.query.platform === "string" ? req.query.platform : "win32",
        typeof req.query.architecture === "string" ? req.query.architecture : "x64"
      );
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });
  router.use("/portal", portal);

  // ==========================================
  // 5. PUBLIC
  // ==========================================
  const pub = Router();
  pub.get("/plans", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.pricingService.publicPlans();
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  pub.get("/releases/latest", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.portalService.getLatestRelease(
        typeof req.query.platform === "string" ? req.query.platform : "win32",
        typeof req.query.architecture === "string" ? req.query.architecture : "x64"
      );
      res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  pub.get("/testimonials", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const limit = typeof req.query.limit === "string" ? Math.min(20, Math.max(1, parseInt(req.query.limit, 10) || 6)) : 6;
      const { rows } = await deps.postgres.query(
        `SELECT id, rating, comment, display_name, EXTRACT(EPOCH FROM created_at) * 1000 AS created_at
         FROM feedbacks
         WHERE is_featured = TRUE AND status = 'APPROVED'
         ORDER BY created_at DESC
         LIMIT $1`,
        [limit]
      );
      const data = rows.map((r: any) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment || "Sangat puas dengan fitur Account Manager.",
        display_name: r.display_name || "Pengguna Terverifikasi",
        created_at: Math.round(Number(r.created_at)),
      }));
      res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  router.use("/public", pub);

  const fbRouter = Router();
  fbRouter.post("/", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { rating, comment, display_name } = req.body || {};
      if (typeof rating !== "number" || rating < 1 || rating > 5) {
        throw new AppError(400, "INVALID_RATING", "Rating harus berupa angka antara 1 dan 5.");
      }
      if (typeof comment === "string" && comment.length > 1000) {
        throw new AppError(400, "COMMENT_TOO_LONG", "Komentar maksimal 1000 karakter.");
      }
      const appVersion = req.header("x-app-version") || (typeof req.body?.app_version === "string" ? req.body.app_version : "1.0.0");
      const platform = typeof req.body?.platform === "string" ? req.body.platform : "win32";
      const deviceId = req.header("x-device-id") || null;
      const user = (req as any).user;
      const id = `fb_${uuidv4().replace(/-/g, "").slice(0, 16)}`;

      await deps.postgres.query(
        `INSERT INTO feedbacks (id, user_id, device_id, rating, comment, display_name, app_version, platform, is_featured, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE, 'NEW', NOW(), NOW())`,
        [id, user?.id || null, deviceId, Math.round(rating), comment?.trim() || null, display_name?.trim() || user?.display_name || null, appVersion, platform]
      );

      res.status(201).json({
        success: true,
        data: { id, message: "Terima kasih banyak atas penilaian dan masukan Anda!" },
      });
    } catch (err) { next(err); }
  });
  router.use("/feedback", fbRouter);

  // ==========================================
  // 6. USERS
  // ==========================================
  const users = Router();
  users.get("/:id", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetId = String(req.params.id);
      if (req.user!.role !== "ADMIN" && req.user!.id !== targetId) {
        throw new AppError(403, "FORBIDDEN", "Cannot view other users' profile data.");
      }
      const user = await deps.userRepo.findById(targetId);
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      res.json({ success: true, data: user });
    } catch (err) { next(err); }
  });
  router.use("/users", users);

  // ==========================================
  // 7. PLANS
  // ==========================================
  const plans = Router();
  plans.get("/", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const planList = await deps.planRepo.list();
      res.json({ success: true, data: planList });
    } catch (err) { next(err); }
  });

  plans.get("/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const plan = await deps.planRepo.findById(String(req.params.id));
      if (!plan) throw new AppError(404, "PLAN_NOT_FOUND", "Plan not found.");
      res.json({ success: true, data: plan });
    } catch (err) { next(err); }
  });
  router.use("/plans", plans);

  // ==========================================
  // 8. LICENSES
  // ==========================================
  const licenses = Router();
  licenses.get("/me", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await deps.userRepo.findById(req.user!.id);
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");

      const ownedLicenses = await deps.licenseRepo.findByUserId(user.id);
      const activeLicense = entitlementService.selectCurrentLicense(ownedLicenses);
      if (activeLicense?.plan_id) {
        await deps.planRepo.findById(activeLicense.plan_id);
      }
      const deviceId = (req.headers["x-device-id"] as string) || "device_unknown";
      const registeredDevice = deviceId === "device_unknown"
        ? null
        : await deps.deviceRepo.findByUserAndIdentifier(user.id, deviceId);

      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: activeLicense,
        deviceId,
        deviceStatus: registeredDevice?.status,
        deviceRegistered: registeredDevice?.status === "ACTIVE" && registeredDevice.license_id === (activeLicense?.id ?? null),
      });

      res.json({ success: true, data: entitlement });
    } catch (err) { next(err); }
  });

  licenses.post("/activate", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { license_key, device_identifier, device_name, platform, architecture, app_version } = req.body;
      if (!license_key || typeof license_key !== "string") {
        throw new AppError(400, "INVALID_LICENSE_KEY", "License key is required.");
      }
      if (!device_identifier || typeof device_identifier !== "string") {
        throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "Device identifier is required.");
      }

      const user = await deps.userRepo.findById(req.user!.id);
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");

      const entitlement = await deps.licenseStart.activateByRawKey(user, license_key, {
        deviceIdentifier: device_identifier,
        deviceName: device_name,
        platform,
        architecture,
        appVersion: app_version,
      });

      res.json({ success: true, data: entitlement });
    } catch (err) { next(err); }
  });

  licenses.post("/verify", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { license_key, device_identifier, device_name, platform, architecture, app_version } = req.body;
      if (!device_identifier || typeof device_identifier !== "string") {
        throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "Device identifier is required.");
      }

      const user = await deps.userRepo.findById(req.user!.id);
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");

      const entitlement = typeof license_key === "string" && license_key.trim() !== ""
        ? await deps.licenseStart.verifyByRawKey(user, license_key, {
            deviceIdentifier: device_identifier,
            deviceName: device_name,
            platform,
            architecture,
            appVersion: app_version,
          })
        : await deps.licenseStart.verifyOrAutoStart(user, {
            deviceIdentifier: device_identifier,
            deviceName: device_name,
            platform,
            architecture,
            appVersion: app_version,
          });

      res.json({ success: true, data: entitlement });
    } catch (err) { next(err); }
  });

  licenses.post("/release", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { device_identifier } = req.body;
      if (!device_identifier || typeof device_identifier !== "string") {
        throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "Device identifier is required.");
      }

      const device = await deps.deviceRepo.findByUserAndIdentifier(req.user!.id, device_identifier);
      if (!device) throw new AppError(404, "DEVICE_NOT_FOUND", "Device registration could not be found.");

      const result = await deps.deviceService.release(device.id, req.user!.id);
      if (!result) throw new AppError(404, "DEVICE_NOT_FOUND", "Device could not be released.");

      res.json({
        success: true,
        data: {
          released: true,
          device: {
            id: result.device.id,
            device_identifier: result.device.device_identifier,
            status: result.device.status,
            deactivated_at: result.device.deactivated_at,
          },
        },
      });
    } catch (err) { next(err); }
  });

  licenses.get("/", authenticateToken, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { user_id, status, plan_id, limit, offset } = req.query;
      const result = await deps.licenseRepo.listAll({
        user_id: user_id ? String(user_id) : undefined,
        status: status ? String(status) : undefined,
        plan_id: plan_id ? String(plan_id) : undefined,
        limit: limit ? parseInt(String(limit), 10) : 50,
        offset: offset ? parseInt(String(offset), 10) : 0,
      });
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  licenses.post("/", authenticateToken, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { user_id, plan_id, license_type = "SUBSCRIPTION", billing_cycle, activation_limit = 1 } = req.body;
      if (!plan_id) throw new AppError(400, "INVALID_PLAN", "plan_id is required.");

      const rawKey = PostgresLicenseRepository.generateRawKey(license_type === "LIFETIME" ? "PRO" : "PRO");
      const keyHash = PostgresLicenseRepository.hashKey(rawKey);
      const keyPrefix = PostgresLicenseRepository.makePrefix(rawKey);

      const license = await deps.licenseRepo.create({
        id: `lic_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
        keyHash,
        keyPrefix,
        rawKey,
        user_id: user_id || null,
        plan_id,
        license_type: license_type as LicenseType,
        billing_cycle: billing_cycle as BillingCycle || null,
        status: user_id ? "ACTIVE" : "INACTIVE",
        activation_limit: parseActivationLimit(activation_limit, 1),
      });

      await deps.auditRepo.log({
        admin_user_id: req.user!.id,
        action: "CREATE_LICENSE",
        target_type: "LICENSE",
        target_id: license.id,
        metadata: {
          key_prefix: license.key_prefix,
          plan_id: license.plan_id,
          license_type: license.license_type,
          activation_limit: license.activation_limit,
        },
      });

      res.status(201).json({ success: true, data: { ...safeLicenseDto(license), raw_key: rawKey } });
    } catch (err) { next(err); }
  });

  licenses.patch("/:id/status", authenticateToken, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.body;
      const validStatuses = ["INACTIVE", "ACTIVE", "EXPIRED", "SUSPENDED", "REVOKED"];
      if (!status || !validStatuses.includes(status)) {
        throw new AppError(400, "INVALID_STATUS", `Status must be one of: ${validStatuses.join(", ")}`);
      }
      await deps.licenseRepo.updateStatus(String(req.params.id), status);
      const updated = await deps.licenseRepo.findById(String(req.params.id));
      if (!updated) throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");

      await deps.auditRepo.log({
        admin_user_id: req.user!.id,
        action: `LICENSE_STATUS_${status}`,
        target_type: "LICENSE",
        target_id: updated.id,
        metadata: { new_status: status },
      });

      res.json({ success: true, data: safeLicenseDto(updated) });
    } catch (err) { next(err); }
  });
  router.use("/licenses", licenses);

  // ==========================================
  // 9. DEVICES
  // ==========================================
  const devices = Router();
  devices.get("/", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const deviceList = await deps.deviceRepo.findByUserId(req.user!.id);
      res.json({ success: true, data: deviceList });
    } catch (err) { next(err); }
  });

  devices.post("/register", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { device_identifier, device_name, platform, architecture, app_version } = req.body;
      if (!device_identifier || typeof device_identifier !== "string") {
        throw new AppError(400, "DEVICE_IDENTIFIER_REQUIRED", "Device identifier is required.");
      }

      const user = await deps.userRepo.findById(req.user!.id);
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");

      const ownedLicenses = await deps.licenseRepo.findByUserId(user.id);
      const activeLicense = entitlementService.selectCurrentLicense(ownedLicenses);
      if (activeLicense?.plan_id) {
        await deps.planRepo.findById(activeLicense.plan_id);
      }

      const checkedIn = await deps.deviceCheckIn.checkIn({
        userId: user.id,
        license: activeLicense,
        deviceIdentifier: device_identifier,
        deviceName: device_name,
        platform,
        architecture,
        appVersion: app_version,
      });

      res.json({ success: true, data: checkedIn.device });
    } catch (err) { next(err); }
  });

  devices.post("/:id/deactivate", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetId = String(req.params.id);
      const device = await deps.deviceRepo.findById(targetId);
      if (!device) throw new AppError(404, "DEVICE_NOT_FOUND", "Device not found.");
      if (req.user!.role !== "ADMIN" && device.user_id !== req.user!.id) {
        throw new AppError(403, "FORBIDDEN", "Cannot deactivate devices belonging to other users.");
      }

      const result = await deps.deviceService.release(device.id, device.user_id);
      res.json({ success: true, data: result?.device });
    } catch (err) { next(err); }
  });
  router.use("/devices", devices);

  // ==========================================
  // 10. RESOURCES
  // ==========================================
  const resources = Router();
  resources.post("/validate", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { resource, current_count } = req.body;
      const validResources = ["accounts", "groups", "presets", "devices"];
      if (!resource || !validResources.includes(resource)) {
        throw new AppError(400, "INVALID_RESOURCE", `Resource must be one of: ${validResources.join(", ")}`);
      }
      if (typeof current_count !== "number" || current_count < 0) {
        throw new AppError(400, "INVALID_COUNT", "current_count must be a non-negative number.");
      }

      const ownedLicenses = await deps.licenseRepo.findByUserId(req.user!.id);
      const activeLicense = entitlementService.selectCurrentLicense(ownedLicenses);
      entitlementService.enforceLimit(resource, current_count, activeLicense);

      const check = entitlementService.checkLimit(resource, current_count, activeLicense);
      res.json({
        success: true,
        data: {
          allowed: true,
          resource,
          current_count,
          limit: check.limit,
        },
      });
    } catch (err) { next(err); }
  });

  resources.post("/accounts", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { name } = req.body;
      const userId = req.user!.id;
      const ownedLicenses = await deps.licenseRepo.findByUserId(userId);
      const activeLicense = entitlementService.selectCurrentLicense(ownedLicenses);

      const result = await deps.postgres.transaction(async (tx) => {
        const currentCount = await deps.resourceRepo.countByUserAndType(userId, "account", tx);
        entitlementService.enforceLimit("accounts", currentCount, activeLicense);
        const newId = `acc_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
        const entity = await deps.resourceRepo.create({
          id: newId,
          userId,
          type: "account",
          name: name || `Account ${currentCount + 1}`,
          createdAt: Date.now(),
        }, tx);
        return { id: entity.id, count: currentCount + 1 };
      });

      res.status(201).json({
        success: true,
        data: { id: result.id, type: "account", current_count: result.count },
      });
    } catch (err) { next(err); }
  });

  resources.post("/groups", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { name } = req.body;
      const userId = req.user!.id;
      const ownedLicenses = await deps.licenseRepo.findByUserId(userId);
      const activeLicense = entitlementService.selectCurrentLicense(ownedLicenses);

      const result = await deps.postgres.transaction(async (tx) => {
        const currentCount = await deps.resourceRepo.countByUserAndType(userId, "group", tx);
        entitlementService.enforceLimit("groups", currentCount, activeLicense);
        const newId = `grp_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
        const entity = await deps.resourceRepo.create({
          id: newId,
          userId,
          type: "group",
          name: name || `Group ${currentCount + 1}`,
          createdAt: Date.now(),
        }, tx);
        return { id: entity.id, count: currentCount + 1 };
      });

      res.status(201).json({
        success: true,
        data: { id: result.id, type: "group", current_count: result.count },
      });
    } catch (err) { next(err); }
  });

  resources.post("/presets", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { name } = req.body;
      const userId = req.user!.id;
      const ownedLicenses = await deps.licenseRepo.findByUserId(userId);
      const activeLicense = entitlementService.selectCurrentLicense(ownedLicenses);

      const result = await deps.postgres.transaction(async (tx) => {
        const currentCount = await deps.resourceRepo.countByUserAndType(userId, "preset", tx);
        entitlementService.enforceLimit("presets", currentCount, activeLicense);
        const newId = `pst_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
        const entity = await deps.resourceRepo.create({
          id: newId,
          userId,
          type: "preset",
          name: name || `Preset ${currentCount + 1}`,
          createdAt: Date.now(),
        }, tx);
        return { id: entity.id, count: currentCount + 1 };
      });

      res.status(201).json({
        success: true,
        data: { id: result.id, type: "preset", current_count: result.count },
      });
    } catch (err) { next(err); }
  });

  resources.get("/usage", authenticateToken, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.id;
      const user = await deps.userRepo.findById(userId);
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");

      const ownedLicenses = await deps.licenseRepo.findByUserId(userId);
      const activeLicense = entitlementService.selectCurrentLicense(ownedLicenses);
      const entitlement = entitlementService.resolveEntitlement({
        user,
        license: activeLicense,
        deviceId: (req.headers["x-device-id"] as string) || "unknown",
      });

      const accountsCount = await deps.resourceRepo.countByUserAndType(userId, "account");
      const groupsCount = await deps.resourceRepo.countByUserAndType(userId, "group");
      const presetsCount = await deps.resourceRepo.countByUserAndType(userId, "preset");
      const activeDevices = await deps.deviceRepo.findByUserId(userId);
      const devicesCount = activeDevices.filter(d => d.status === "ACTIVE").length;

      res.json({
        success: true,
        data: {
          plan: entitlement.license.plan,
          usage: {
            accounts: accountsCount,
            groups: groupsCount,
            presets: presetsCount,
            devices: devicesCount,
          },
          limits: entitlement.limits,
        },
      });
    } catch (err) { next(err); }
  });
  router.use("/resources", resources);
  router.use("/studio", createStudioQuotaRoutes({ service: deps.studioQuotaService, userRepo: deps.userRepo, licenseRepo: deps.licenseRepo, planRepo: deps.planRepo, entitlementService }));

  // ==========================================
  // 11. VERSIONS & UPDATES
  // ==========================================
  const versions = Router();
  versions.get("/", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const versionList = await deps.versionRepo.listAll();
      res.json({ success: true, data: versionList });
    } catch (err) { next(err); }
  });

  versions.post("/", authenticateToken, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { version, platform, architecture, release_channel, download_url, release_notes, mandatory, signature, signing_key_id, signature_algorithm } = req.body;
      if (!version || !download_url) {
        throw new AppError(400, "MISSING_REQUIRED_FIELDS", "version and download_url are required.");
      }
      const safeDownloadUrl = safeReleaseDownloadUrl(String(download_url));
      if (!safeDownloadUrl) {
        throw new AppError(400, "INVALID_DOWNLOAD_URL", "Release download URL must use the configured HTTPS release origin.");
      }

      let package_hash = req.body.package_hash ? String(req.body.package_hash).trim().toLowerCase() : "";
      let package_size = req.body.package_size ? Number(req.body.package_size) : 0;

      if (!package_hash) {
        try {
          const fetchRes = await fetch(safeDownloadUrl);
          if (!fetchRes.ok) {
            throw new AppError(400, "REMOTE_FILE_UNAVAILABLE", `Failed to access file at download_url: HTTP ${fetchRes.status}`);
          }
          const buf = Buffer.from(await fetchRes.arrayBuffer());
          package_size = buf.length;
          package_hash = crypto.createHash("sha256").update(buf).digest("hex");
        } catch (fetchErr: any) {
          if (fetchErr instanceof AppError) throw fetchErr;
          throw new AppError(400, "FETCH_FILE_FAILED", `Could not verify remote file: ${fetchErr?.message || fetchErr}`);
        }
      }

      const entity = await deps.versionRepo.upsert({
        id: `ver_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
        version: String(version).trim(),
        platform: platform || "win32",
        architecture: architecture || "x64",
        release_channel: (release_channel || "STABLE").toUpperCase() as ReleaseChannel,
        download_url: safeDownloadUrl,
        package_hash,
        package_size,
        release_notes: release_notes || "Release updates and improvements.",
        mandatory: Boolean(mandatory),
        signature: signature || null,
        signing_key_id: signing_key_id || null,
        signature_algorithm: signature_algorithm || null,
        published_at: req.body.published_at || Date.now(),
      });

      await deps.auditRepo.log({
        admin_user_id: req.user!.id,
        action: "PUBLISH_RELEASE",
        target_type: "RELEASE",
        target_id: entity.id,
        metadata: { version: entity.version, download_url: entity.download_url, package_hash: entity.package_hash, package_size: entity.package_size },
      });

      res.status(201).json({ success: true, data: entity });
    } catch (err) { next(err); }
  });

  versions.delete("/:id", authenticateToken, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const deleted = await deps.versionRepo.delete(String(req.params.id));
      if (!deleted) throw new AppError(404, "VERSION_NOT_FOUND", "Version record not found.");

      await deps.auditRepo.log({
        admin_user_id: req.user!.id,
        action: "DELETE_RELEASE",
        target_type: "RELEASE",
        target_id: String(req.params.id),
        metadata: { id: String(req.params.id) },
      });

      res.json({ success: true, message: "Release deleted successfully." });
    } catch (err) { next(err); }
  });

  versions.get("/latest", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const platform = String(req.query.platform || "win32");
      const architecture = String(req.query.architecture || "x64");
      const channel = String(req.query.channel || "STABLE").toUpperCase() as ReleaseChannel;
      const latest = await deps.versionRepo.findLatest(platform, architecture, channel);
      if (!latest) throw new AppError(404, "VERSION_NOT_FOUND", "No released version found.");
      res.json({ success: true, data: latest });
    } catch (err) { next(err); }
  });
  router.use("/versions", versions);

  const updates = Router();
  updates.get("/check", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const currentVersion = String(req.query.version || req.query.current_version || "1.0.0");
      const platform = String(req.query.platform || "win32");
      const architecture = String(req.query.architecture || "x64");
      const channel = String(req.query.channel || "STABLE").toUpperCase() as ReleaseChannel;
      const latest = await deps.versionRepo.findLatest(platform, architecture, channel);

      if (!latest) {
        const manifest: UpdateManifest = {
          update_available: false,
          current_version: currentVersion,
          latest_version: currentVersion,
          mandatory: false,
          download_url: "",
          package_hash: "",
          release_notes: [],
          published_at: Date.now(),
        };
        const response: ApiSuccessResponse<UpdateManifest> = {
          success: true,
          data: manifest,
        };
        return res.json(response);
      }

      const safeDownloadUrl = safeReleaseDownloadUrl(latest.download_url);
      const isNewer = compareSemver(latest.version, currentVersion) > 0 && safeDownloadUrl !== null;
      const notesList = latest.release_notes
        ? latest.release_notes.split("\n").filter(line => line.trim().length > 0)
        : [];

      const manifest: UpdateManifest = {
        update_available: isNewer,
        current_version: currentVersion,
        latest_version: latest.version,
        mandatory: latest.mandatory,
        download_url: safeDownloadUrl || "",
        package_hash: latest.package_hash,
        release_notes: notesList,
        published_at: latest.published_at,
        signature: latest.signature,
        signing_key_id: latest.signing_key_id,
        signature_algorithm: latest.signature_algorithm,
      };

      const response: ApiSuccessResponse<UpdateManifest> = {
        success: true,
        data: manifest,
      };
      res.json(response);
    } catch (err) { next(err); }
  });
  router.use("/updates", updates);

  // ==========================================
  // 12. ADMIN
  // ==========================================
  const admin = Router();
  const bugs = new BugReportService(new PostgresBugReportRepository(deps.postgres, deps.auditRepo), deps.deviceRepo);
  router.use("/bugs", createBugRoutes(bugs));
  admin.use(authenticateToken);
  admin.use(requireAdmin);
  admin.use("/bugs", createAdminBugRoutes(bugs, mutationLimiter));

  admin.get("/commerce/pricing", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      const data = await deps.pricingService.adminView();
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  admin.put("/commerce/pricing", mutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.pricingService.updatePrices(req.user!.id, req.body ?? {});
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  admin.post("/commerce/founder/reconcile", mutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.pricingService.reconcile(req.user!.id, req.body ?? {});
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  admin.get("/license-inventory/batches", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.batchesRepo.list({
        channel_id: req.query.channel_id ? String(req.query.channel_id) : undefined,
        license_type: req.query.license_type ? String(req.query.license_type) as any : undefined,
        billing_cycle: req.query.billing_cycle ? String(req.query.billing_cycle) as any : undefined,
        limit: req.query.limit ? parseInt(String(req.query.limit), 10) : 50,
        offset: req.query.offset ? parseInt(String(req.query.offset), 10) : 0,
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  admin.post("/license-inventory/batches", mutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.inventoryService.generateBatch({
        adminUserId: req.user!.id,
        product: req.body?.product,
        quantity: req.body?.quantity,
        activationLimit: req.body?.activation_limit,
        salesChannelCode: req.body?.sales_channel_code,
      });
      res.status(201).json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  admin.get("/license-inventory/batches/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.inventoryService.getBatch(String(req.params.id));
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  admin.post("/license-inventory/allocations/:id/release", mutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.inventoryService.releaseAllocation({
        allocationId: String(req.params.id),
        adminUserId: req.user!.id,
        acknowledged: req.body?.acknowledged,
        note: req.body?.note,
      });
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  admin.patch("/license-inventory/channels/:id/status", mutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.inventoryService.updateChannelStatus({
        channelId: String(req.params.id),
        status: req.body?.status,
        adminUserId: req.user!.id,
      });
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  admin.get("/license-inventory/summary", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const products = await deps.allocationsRepo.summary();
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: { products } });
    } catch (err) { next(err); }
  });

  admin.get("/license-inventory/items", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.allocationsRepo.inventory({
        product: req.query.product ? String(req.query.product) : undefined,
        allocation_status: req.query.allocation_status ? String(req.query.allocation_status) : undefined,
        license_status: req.query.license_status ? String(req.query.license_status) : undefined,
        channel_id: req.query.channel_id ? String(req.query.channel_id) : undefined,
        batch_id: req.query.batch_id ? String(req.query.batch_id) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        limit: req.query.limit ? parseInt(String(req.query.limit), 10) : 50,
        offset: req.query.offset ? parseInt(String(req.query.offset), 10) : 0,
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  // Direct aliases matching SQLite admin routes
  admin.get("/license-batches", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.batchesRepo.list({
        channel_id: req.query.channel_id ? String(req.query.channel_id) : undefined,
        license_type: req.query.license_type ? String(req.query.license_type) as any : undefined,
        billing_cycle: req.query.billing_cycle ? String(req.query.billing_cycle) as any : undefined,
        limit: req.query.limit ? parseInt(String(req.query.limit), 10) : 50,
        offset: req.query.offset ? parseInt(String(req.query.offset), 10) : 0,
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  admin.post("/license-batches", mutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.inventoryService.generateBatch({
        adminUserId: req.user!.id,
        product: req.body?.product,
        quantity: req.body?.quantity,
        activationLimit: req.body?.activation_limit,
        salesChannelCode: req.body?.sales_channel_code,
      });
      res.status(201).json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  admin.get("/license-batches/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.inventoryService.getBatch(String(req.params.id));
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  admin.post("/license-allocations/:id/release", mutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.inventoryService.releaseAllocation({
        allocationId: String(req.params.id),
        adminUserId: req.user!.id,
        acknowledged: req.body?.acknowledged,
        note: req.body?.note,
      });
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  admin.get("/sales-channels", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const channels = await deps.channelsRepo.list();
      res.json({ success: true, data: { channels } });
    } catch (err) { next(err); }
  });

  admin.patch("/sales-channels/:id/status", mutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.inventoryService.updateChannelStatus({
        channelId: String(req.params.id),
        status: req.body?.status,
        adminUserId: req.user!.id,
      });
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  admin.get("/license-inventory", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.allocationsRepo.inventory({
        product: req.query.product ? String(req.query.product) : undefined,
        allocation_status: req.query.allocation_status ? String(req.query.allocation_status) : undefined,
        license_status: req.query.license_status ? String(req.query.license_status) : undefined,
        channel_id: req.query.channel_id ? String(req.query.channel_id) : undefined,
        batch_id: req.query.batch_id ? String(req.query.batch_id) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        limit: req.query.limit ? parseInt(String(req.query.limit), 10) : 50,
        offset: req.query.offset ? parseInt(String(req.query.offset), 10) : 0,
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  admin.get("/overview", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const usersCount = await deps.userRepo.count();
      const activeLicenses = (await deps.postgres.query("SELECT COUNT(*)::integer as cnt FROM licenses WHERE status = 'ACTIVE'")).rows[0]?.cnt || 0;
      const inactiveLicenses = (await deps.postgres.query("SELECT COUNT(*)::integer as cnt FROM licenses WHERE status = 'INACTIVE'")).rows[0]?.cnt || 0;
      const expiredLicenses = (await deps.postgres.query("SELECT COUNT(*)::integer as cnt FROM licenses WHERE status = 'EXPIRED'")).rows[0]?.cnt || 0;
      const revokedLicenses = (await deps.postgres.query("SELECT COUNT(*)::integer as cnt FROM licenses WHERE status = 'REVOKED'")).rows[0]?.cnt || 0;

      const proMonthly = (await deps.postgres.query("SELECT COUNT(*)::integer as cnt FROM licenses WHERE status = 'ACTIVE' AND license_type = 'SUBSCRIPTION' AND billing_cycle = 'MONTHLY'")).rows[0]?.cnt || 0;
      const proYearly = (await deps.postgres.query("SELECT COUNT(*)::integer as cnt FROM licenses WHERE status = 'ACTIVE' AND license_type = 'SUBSCRIPTION' AND billing_cycle = 'YEARLY'")).rows[0]?.cnt || 0;
      const proLifetime = (await deps.postgres.query("SELECT COUNT(*)::integer as cnt FROM licenses WHERE status = 'ACTIVE' AND license_type = 'LIFETIME'")).rows[0]?.cnt || 0;

      const proUsersCount = (await deps.postgres.query("SELECT COUNT(DISTINCT user_id)::integer as cnt FROM licenses WHERE status = 'ACTIVE' AND user_id IS NOT NULL")).rows[0]?.cnt || 0;
      const freeUsers = Math.max(0, usersCount - proUsersCount);
      const registeredDevices = (await deps.postgres.query("SELECT COUNT(*)::integer as cnt FROM devices WHERE status = 'ACTIVE'")).rows[0]?.cnt || 0;

      const stats: AdminOverviewStats = {
        total_users: usersCount,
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

      res.json({ success: true, data: stats });
    } catch (err) { next(err); }
  });

  admin.get("/diagnostics", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      const mem = process.memoryUsage();
      const start = Date.now();
      let dbReady = false;
      let dbLatencyMs = -1;
      try {
        await deps.postgres.ready(3000);
        dbReady = true;
        dbLatencyMs = Date.now() - start;
      } catch {
        dbReady = false;
      }
      const poolStats = typeof (deps.postgres as any).getPoolStats === "function"
        ? (deps.postgres as any).getPoolStats()
        : { totalCount: 0, idleCount: 0, waitingCount: 0, inUseCount: 0 };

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
            total: poolStats.totalCount,
            idle: poolStats.idleCount,
            waiting: poolStats.waitingCount,
            inUse: poolStats.inUseCount,
          },
        },
      });
    } catch (err) { next(err); }
  });

  admin.get("/users", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.userRepo.listAll({
        search: req.query.search ? String(req.query.search) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        role: req.query.role ? String(req.query.role) : undefined,
        limit: req.query.limit ? parseInt(String(req.query.limit), 10) : 50,
        offset: req.query.offset ? parseInt(String(req.query.offset), 10) : 0,
      });
      // Phase D (R3): minimized list DTO — no provider identifiers.
      res.json({ success: true, data: { users: result.users.map(safeAdminUserListDto), total: result.total } });
    } catch (err) { next(err); }
  });

  admin.get("/users/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await deps.userRepo.findById(String(req.params.id));
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      const userLicenses = await deps.licenseRepo.findByUserId(user.id);
      const userDevices = await deps.deviceRepo.findByUserId(user.id);
      res.json({ success: true, data: { user, licenses: userLicenses.map(safeLicenseDto), devices: userDevices } });
    } catch (err) { next(err); }
  });

  admin.patch("/users/:id/status", userMutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.body;
      const validStatuses = ["ACTIVE", "SUSPENDED", "DISABLED"];
      if (!status || !validStatuses.includes(status)) {
        throw new AppError(400, "INVALID_STATUS", `Status must be one of: ${validStatuses.join(", ")}`);
      }
      const target = await deps.userRepo.findById(String(req.params.id));
      if (!target) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      // Phase D (R1): HARD BLOCK — admin targets cannot be suspended/disabled.
      // ACTIVE stays available so a historical suspended admin remains recoverable.
      if (target.role === "ADMIN" && (status === "SUSPENDED" || status === "DISABLED")) {
        throw new AppError(403, "ADMIN_SUSPEND_PROTECTED", "Admin accounts cannot be suspended through User Management.");
      }
      await deps.userRepo.updateStatus(String(req.params.id), status);
      const updated = await deps.userRepo.findById(String(req.params.id));
      if (!updated) throw new AppError(404, "USER_NOT_FOUND", "User not found.");

      if (status === "SUSPENDED" || status === "DISABLED") {
        await deps.webSessionRepo.revokeAllForUser(updated.id, Date.now());
      }
      // Phase D (R2): status changes are auditable (previously missing here).
      try {
        await deps.auditRepo.log({
          admin_user_id: req.user!.id,
          action: status === "ACTIVE" ? "RESTORE_USER" : "SUSPEND_USER",
          target_type: "USER",
          target_id: updated.id,
          metadata: { user_email: updated.email, previous_status: target.status, new_status: status },
        });
      } catch (auditErr) {
        console.error("[admin] user status audit failed:", auditErr);
      }
      res.json({ success: true, data: updated });
    } catch (err) { next(err); }
  });

  admin.post("/users/:id/suspend", userMutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await deps.userRepo.findById(String(req.params.id));
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      // Phase D (R1): HARD BLOCK — no admin (self or fellow) can be suspended.
      if (user.role === "ADMIN") {
        throw new AppError(403, "ADMIN_SUSPEND_PROTECTED", "Admin accounts cannot be suspended through User Management.");
      }

      await deps.postgres.transaction(async (tx) => {
        await deps.userRepo.updateStatus(user.id, "SUSPENDED", tx);
        await deps.webSessionRepo.revokeAllForUser(user.id, Date.now(), tx);

        await deps.auditRepo.log({
          admin_user_id: req.user!.id,
          action: "SUSPEND_USER",
          target_type: "USER",
          target_id: user.id,
          metadata: {
            user_email: user.email,
            previous_status: user.status,
            new_status: "SUSPENDED",
          },
        }, tx);
      });

      const updatedUser = (await deps.userRepo.findById(user.id))!;
      res.json({
        success: true,
        data: { user: updatedUser, suspended: true },
      });
    } catch (err) { next(err); }
  });

  admin.post("/users/:id/restore", userMutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await deps.userRepo.findById(String(req.params.id));
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");

      await deps.postgres.transaction(async (tx) => {
        await deps.userRepo.updateStatus(user.id, "ACTIVE", tx);

        await deps.auditRepo.log({
          admin_user_id: req.user!.id,
          action: "RESTORE_USER",
          target_type: "USER",
          target_id: user.id,
          metadata: {
            user_email: user.email,
            previous_status: user.status,
            new_status: "ACTIVE",
          },
        }, tx);
      });

      const updatedUser = (await deps.userRepo.findById(user.id))!;
      res.json({
        success: true,
        data: { user: updatedUser, restored: true },
      });
    } catch (err) { next(err); }
  });

  admin.patch("/users/:id/role", userMutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { role } = req.body;
      const user = await deps.userRepo.findById(String(req.params.id));
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      if (role !== "ADMIN") {
        throw new AppError(403, "ADMIN_ROLE_PROTECTED", "Admin access can only be removed directly in the database.");
      }
      if (user.role !== "ADMIN") {
        await deps.userRepo.updateRole(user.id, "ADMIN");
        // Phase D (R2): promote audit (previously missing on this engine).
        try {
          await deps.auditRepo.log({
            admin_user_id: req.user!.id,
            action: "PROMOTE_USER_TO_ADMIN",
            target_type: "USER",
            target_id: user.id,
            metadata: { user_email: user.email, previous_role: user.role, new_role: "ADMIN" },
          });
        } catch (auditErr) {
          console.error("[admin] user promote audit failed:", auditErr);
        }
      }
      const updated = await deps.userRepo.findById(user.id);
      res.json({ success: true, data: updated });
    } catch (err) { next(err); }
  });

  admin.get("/licenses", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.licenseRepo.listAll({
        search: req.query.search ? String(req.query.search) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        plan_id: req.query.plan_id ? String(req.query.plan_id) : undefined,
        license_type: req.query.license_type ? String(req.query.license_type) : undefined,
        limit: req.query.limit ? parseInt(String(req.query.limit), 10) : 50,
        offset: req.query.offset ? parseInt(String(req.query.offset), 10) : 0,
      });
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  admin.post("/licenses", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { user_id, plan_id, license_type = "SUBSCRIPTION", billing_cycle, activation_limit = 1 } = req.body;
      if (!plan_id) throw new AppError(400, "INVALID_PLAN", "plan_id is required.");

      const rawKey = PostgresLicenseRepository.generateRawKey("PRO");
      const keyHash = PostgresLicenseRepository.hashKey(rawKey);
      const keyPrefix = PostgresLicenseRepository.makePrefix(rawKey);

      const license = await deps.licenseRepo.create({
        id: `lic_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
        keyHash,
        keyPrefix,
        rawKey,
        user_id: user_id || null,
        plan_id,
        license_type: license_type as LicenseType,
        billing_cycle: billing_cycle as BillingCycle || null,
        status: user_id ? "ACTIVE" : "INACTIVE",
        activation_limit: parseActivationLimit(activation_limit, 1),
      });

      res.status(201).json({ success: true, data: { ...safeLicenseDto(license), raw_key: rawKey } });
    } catch (err) { next(err); }
  });

  admin.post("/licenses/generate", mutationLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (String(req.body?.plan_code || "PRO").toUpperCase() !== "PRO") {
        throw new AppError(400, "INVALID_INVENTORY_PRODUCT", "Only PRO inventory can be generated.");
      }
      const type = String(req.body?.license_type || "").toUpperCase();
      const cycle = String(req.body?.billing_cycle || "").toUpperCase();
      const product = type === "LIFETIME" ? "PRO_LIFETIME"
        : cycle === "MONTHLY" ? "PRO_MONTHLY"
          : cycle === "YEARLY" ? "PRO_YEARLY" : "";
      const generated = await deps.inventoryService.generateBatch({
        adminUserId: req.user!.id, product, quantity: 1,
        activationLimit: req.body?.activation_limit, salesChannelCode: req.body?.sales_channel_code,
      });
      const item = generated.keys[0];
      const batch = generated.batch;
      res.setHeader("Cache-Control", "no-store");
      res.json({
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
      });
    } catch (err) { next(err); }
  });

  admin.get("/licenses/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const license = await deps.licenseRepo.findById(String(req.params.id));
      if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
      const plan = await deps.planRepo.findById(license.plan_id);
      const user = license.user_id ? await deps.userRepo.findById(license.user_id) : null;
      const devices = await deps.deviceRepo.findByLicenseId(license.id);
      res.json({
        success: true,
        data: {
          license: safeLicenseDto(license),
          plan,
          user,
          devices,
        },
      });
    } catch (err) { next(err); }
  });

  admin.post("/licenses/:id/reveal", licenseRevealLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await deps.postgres.transaction(async tx => {
        const license = await deps.licenseRepo.findByIdForUpdate(String(req.params.id), tx);
        if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
        const licenseKey = revealLicenseCredential(license);
        await deps.auditRepo.log({
          admin_user_id: req.user!.id,
          action: "LICENSE_KEY_REVEALED",
          target_type: "LICENSE",
          target_id: license.id,
          metadata: { license_id: license.id, key_prefix: license.key_prefix },
        }, tx);
        return { license_id: license.id, key_prefix: license.key_prefix, license_key: licenseKey };
      });
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Pragma", "no-cache");
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });

  admin.patch("/licenses/:id/status", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.body;
      const validStatuses = ["INACTIVE", "ACTIVE", "EXPIRED", "SUSPENDED", "REVOKED"];
      if (!status || !validStatuses.includes(status)) {
        throw new AppError(400, "INVALID_STATUS", `Status must be one of: ${validStatuses.join(", ")}`);
      }
      await deps.licenseRepo.updateStatus(String(req.params.id), status);
      const updated = await deps.licenseRepo.findById(String(req.params.id));
      if (!updated) throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
      res.json({ success: true, data: safeLicenseDto(updated) });
    } catch (err) { next(err); }
  });

  admin.post("/licenses/:id/revoke", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const license = await deps.licenseRepo.findById(String(req.params.id));
      if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
      await deps.licenseRepo.updateStatus(license.id, "REVOKED");
      const updated = (await deps.licenseRepo.findById(license.id))!;
      await deps.auditRepo.log({
        admin_user_id: req.user!.id,
        action: "REVOKE_LICENSE",
        target_type: "LICENSE",
        target_id: license.id,
        metadata: { key_prefix: license.key_prefix, previous_status: license.status },
      });
      res.json({ success: true, data: safeLicenseDto(updated) });
    } catch (err) { next(err); }
  });

  admin.post("/licenses/:id/restore", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const license = await deps.licenseRepo.findById(String(req.params.id));
      if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
      const restored = await deps.licenseRepo.restoreLicense(license.id);
      if (!restored) throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
      await deps.auditRepo.log({
        admin_user_id: req.user!.id,
        action: "RESTORE_LICENSE",
        target_type: "LICENSE",
        target_id: license.id,
        metadata: { key_prefix: license.key_prefix, new_status: restored.status },
      });
      res.json({ success: true, data: safeLicenseDto(restored) });
    } catch (err) { next(err); }
  });

  admin.get("/devices", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.deviceRepo.listAll({
        search: req.query.search ? String(req.query.search) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        limit: req.query.limit ? parseInt(String(req.query.limit), 10) : 50,
        offset: req.query.offset ? parseInt(String(req.query.offset), 10) : 0,
      });
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  admin.patch("/devices/:id/status", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.body;
      const validStatuses = ["ACTIVE", "DEACTIVATED", "BLOCKED"];
      if (!status || !validStatuses.includes(status)) {
        throw new AppError(400, "INVALID_STATUS", `Status must be one of: ${validStatuses.join(", ")}`);
      }
      await deps.deviceRepo.updateStatus(String(req.params.id), status);
      const updated = await deps.deviceRepo.findById(String(req.params.id));
      if (!updated) throw new AppError(404, "DEVICE_NOT_FOUND", "Device not found.");
      res.json({ success: true, data: updated });
    } catch (err) { next(err); }
  });

  admin.post("/devices/:id/release", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetId = String(req.params.id);
      const device = await deps.deviceRepo.findById(targetId);
      if (!device) throw new AppError(404, "DEVICE_NOT_FOUND", "Device not found.");
      const result = await deps.deviceService.release(device.id, device.user_id);
      res.json({ success: true, data: result?.device });
    } catch (err) { next(err); }
  });

  admin.get("/audit-logs", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await deps.auditRepo.list({
        action: req.query.action ? String(req.query.action) : undefined,
        admin_user_id: req.query.admin_user_id ? String(req.query.admin_user_id) : undefined,
        limit: req.query.limit ? parseInt(String(req.query.limit), 10) : 50,
        offset: req.query.offset ? parseInt(String(req.query.offset), 10) : 0,
      });
      res.json({ success: true, data: result });
    } catch (err) { next(err); }
  });

  admin.get("/settings/commerce", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = await deps.commerceRepo.getSettings();
      res.json({ success: true, data: settings });
    } catch (err) { next(err); }
  });

  admin.put("/settings/commerce", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await deps.commerceRepo.updateSettings(req.body);
      res.json({ success: true, data: updated });
    } catch (err) { next(err); }
  });

  admin.get("/settings/notifications", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = await deps.notificationRepo.getSettings();
      res.json({ success: true, data: settings });
    } catch (err) { next(err); }
  });

  admin.put("/settings/notifications", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await deps.notificationRepo.updateSettings(req.body);
      res.json({ success: true, data: updated });
    } catch (err) { next(err); }
  });

  admin.get("/promotions", async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const promos = await deps.commerceRepo.listPromotions();
      res.json({ success: true, data: promos });
    } catch (err) { next(err); }
  });

  admin.post("/promotions", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const promo = await deps.commerceRepo.createPromotion(req.body);
      res.status(201).json({ success: true, data: promo });
    } catch (err) { next(err); }
  });

  admin.put("/promotions/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await deps.commerceRepo.updatePromotion(String(req.params.id), req.body);
      if (!updated) throw new AppError(404, "PROMOTION_NOT_FOUND", "Promotion not found.");
      res.json({ success: true, data: updated });
    } catch (err) { next(err); }
  });

  admin.get("/feedbacks", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rating = req.query.rating ? parseInt(req.query.rating as string, 10) : undefined;
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const is_featured = req.query.is_featured !== undefined ? req.query.is_featured === "true" : undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 50;
      const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : 0;

      const conditions: string[] = [];
      const params: any[] = [];
      let idx = 1;

      if (rating !== undefined && rating >= 1 && rating <= 5) {
        conditions.push(`rating = $${idx++}`);
        params.push(rating);
      }
      if (status) {
        conditions.push(`status = $${idx++}`);
        params.push(status);
      }
      if (is_featured !== undefined) {
        conditions.push(`is_featured = $${idx++}`);
        params.push(is_featured);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const countRes = await deps.postgres.query(
        `SELECT COUNT(*) as total, AVG(rating) as avg_rating FROM feedbacks ${whereClause}`,
        params
      );

      const itemsRes = await deps.postgres.query(
        `SELECT id, user_id, device_id, rating, comment, display_name, app_version, platform,
                is_featured, status, admin_notes,
                EXTRACT(EPOCH FROM created_at) * 1000 AS created_at,
                EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_at
         FROM feedbacks
         ${whereClause}
         ORDER BY created_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...params, limit, offset]
      );

      const total = parseInt(countRes.rows[0]?.total || "0", 10);
      const avgRating = countRes.rows[0]?.avg_rating ? Math.round(Number(countRes.rows[0].avg_rating) * 10) / 10 : 5.0;

      const items = itemsRes.rows.map((r: any) => ({
        id: r.id,
        user_id: r.user_id,
        device_id: r.device_id,
        rating: r.rating,
        comment: r.comment,
        display_name: r.display_name,
        app_version: r.app_version,
        platform: r.platform,
        is_featured: Boolean(r.is_featured),
        status: r.status,
        admin_notes: r.admin_notes,
        created_at: Math.round(Number(r.created_at)),
        updated_at: Math.round(Number(r.updated_at)),
      }));

      res.json({ success: true, data: { items, total, averageRating: avgRating } });
    } catch (err) { next(err); }
  });

  admin.patch("/feedbacks/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const { is_featured, status, admin_notes } = req.body || {};

      const updates: string[] = ["updated_at = NOW()"];
      const params: any[] = [id];
      let idx = 2;

      if (typeof is_featured === "boolean") {
        updates.push(`is_featured = $${idx++}`);
        params.push(is_featured);
      }
      if (typeof status === "string") {
        updates.push(`status = $${idx++}`);
        params.push(status);
      }
      if (typeof admin_notes === "string") {
        updates.push(`admin_notes = $${idx++}`);
        params.push(admin_notes);
      }

      const query = `
        UPDATE feedbacks
        SET ${updates.join(", ")}
        WHERE id = $1
        RETURNING id, user_id, device_id, rating, comment, display_name, app_version, platform,
                  is_featured, status, admin_notes,
                  EXTRACT(EPOCH FROM created_at) * 1000 AS created_at,
                  EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_at
      `;

      const { rows } = await deps.postgres.query(query, params);
      if (rows.length === 0) {
        throw new AppError(404, "FEEDBACK_NOT_FOUND", "Ulasan tidak ditemukan.");
      }

      const r = rows[0];
      const updated = {
        id: r.id,
        user_id: r.user_id,
        device_id: r.device_id,
        rating: r.rating,
        comment: r.comment,
        display_name: r.display_name,
        app_version: r.app_version,
        platform: r.platform,
        is_featured: Boolean(r.is_featured),
        status: r.status,
        admin_notes: r.admin_notes,
        created_at: Math.round(Number(r.created_at)),
        updated_at: Math.round(Number(r.updated_at)),
      };

      await deps.auditRepo.log({
        admin_user_id: req.user!.id,
        action: "UPDATE_FEEDBACK",
        target_type: "feedback",
        target_id: id,
        metadata: { is_featured, status, admin_notes },
      });

      res.json({ success: true, data: updated });
    } catch (err) { next(err); }
  });

  router.use("/admin", admin);

  return router;
}
