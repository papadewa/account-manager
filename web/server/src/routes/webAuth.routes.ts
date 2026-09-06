import { NextFunction, Request, Response, Router } from "express";
import Database from "better-sqlite3";
import { AppError } from "../middleware/errorHandler.js";
import { createRateLimiter } from "../middleware/rateLimiter.js";
import {
  clearWebSessionCookie,
  createWebSessionAuthentication,
  readCookie,
  setWebSessionCookie,
} from "../middleware/webSessionAuth.js";
import { UserRepository } from "../repositories/userRepository.js";
import { WebOAuthStateRepository } from "../repositories/webOAuthStateRepository.js";
import { WebSessionRepository } from "../repositories/webSessionRepository.js";
import { generateToken } from "../middleware/auth.js";
import {
  DefaultGoogleWebAuthProvider,
  getGoogleWebAuthConfig,
  GoogleWebAuthProvider,
  GoogleWebAuthStateService,
  buildDesktopBridgeReturnTo,
  parseDesktopBridgeReturnTo,
} from "../services/googleWebAuthService.js";
import { WEB_SESSION_IDLE_TIMEOUT_MS, WebSessionService } from "../services/webSessionService.js";
import { emailService } from "../services/emailService.js";

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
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

export function createWebAuthRoutes(
  db: Database.Database,
  users: UserRepository,
  sessions: WebSessionRepository,
  states: WebOAuthStateRepository,
  provider: GoogleWebAuthProvider = new DefaultGoogleWebAuthProvider(),
): Router {
  const router = Router();
  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  const sessionService = new WebSessionService(sessions, users);
  const stateService = new GoogleWebAuthStateService(states);
  const authRateLimit = createRateLimiter({
    windowMs: positiveInteger(process.env.WEB_AUTH_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    maxRequests: positiveInteger(process.env.WEB_AUTH_RATE_LIMIT_MAX_REQUESTS, 30),
    message: "Too many authentication attempts. Please try again later.",
  });

  router.get("/google/start", authRateLimit, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const request = await stateService.createAuthorizationRequest(req.query.return_to);
      res.redirect(302, request.authorizationUrl);
    } catch (error) {
      next(error);
    }
  });

  router.get("/desktop/start", authRateLimit, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const port = parseInt(String(req.query.port || ""), 10);
      const state = typeof req.query.state === "string" ? req.query.state.trim() : "";
      const returnTo = buildDesktopBridgeReturnTo(port, state);
      const request = await stateService.createAuthorizationRequest(returnTo);
      res.redirect(302, request.authorizationUrl);
    } catch (error) {
      next(error);
    }
  });

  router.get("/google/callback", authRateLimit, async (req: Request, res: Response) => {
    let desktopBridge: { port: number; state: string } | null = null;
    try {
      const consumed = await stateService.consumeState(typeof req.query.state === "string" ? req.query.state : undefined);
      desktopBridge = parseDesktopBridgeReturnTo(consumed.returnTo);

      const code = typeof req.query.code === "string" ? req.query.code : "";
      if (!code) throw new AppError(400, "OAUTH_CODE_REQUIRED", "OAuth authorization code is required.");
      const config = getGoogleWebAuthConfig();
      if (!config) throw new AppError(503, "WEB_OAUTH_NOT_CONFIGURED", "Google web authentication is not configured.");
      const identity = await provider.exchangeCode({
        code,
        codeVerifier: consumed.codeVerifier,
        redirectUri: config.redirectUri,
      });

      const result = db.transaction((): { user: ReturnType<UserRepository["findById"]>; issued: ReturnType<WebSessionService["issue"]>; isNewUser: boolean; blockedCode?: never } | { user?: never; issued?: never; isNewUser?: never; blockedCode: "USER_SUSPENDED" | "USER_DISABLED" } => {
        const existing = users.findByProvider("google", identity.sub) || users.findByEmail(identity.email);
        const isNew = !existing;

        const user = users.upsertGoogleUser(identity.sub, identity.email, identity.displayName, identity.avatarUrl);
        const currentUser = users.findById(user.id)!;
        if (currentUser.status === "SUSPENDED") {
          sessions.revokeAllForUser(currentUser.id, Date.now());
          return { blockedCode: "USER_SUSPENDED" };
        }
        if (currentUser.status === "DISABLED") {
          sessions.revokeAllForUser(currentUser.id, Date.now());
          return { blockedCode: "USER_DISABLED" };
        }
        return { user: currentUser, issued: sessionService.issue(currentUser.id), isNewUser: isNew };
      })();

      if (result.blockedCode === "USER_SUSPENDED") {
        throw new AppError(403, result.blockedCode, "User account is suspended.");
      }
      if (result.blockedCode === "USER_DISABLED") {
        throw new AppError(403, result.blockedCode, "User account is disabled.");
      }
      if (!result.issued || !result.user) {
        throw new AppError(500, "WEB_SESSION_ISSUE_FAILED", "Web session could not be created.");
      }

      setWebSessionCookie(res, result.issued.token);

      if (result.isNewUser) {
        // Asynchronous, non-blocking welcome & privacy assurance email
        emailService.sendWelcomePrivacyEmail({
          to: result.user.email,
          name: result.user.display_name || identity.displayName || "Pengguna",
        }).catch((emailErr) => {
          console.error("[web-auth:sqlite] Failed to dispatch welcome email:", emailErr);
        });
      }

      if (desktopBridge) {
        const desktopToken = generateToken({
          id: result.user.id,
          email: result.user.email,
          role: result.user.role,
          status: result.user.status,
        });
        return res.redirect(303, `http://127.0.0.1:${desktopBridge.port}/callback?token=${encodeURIComponent(desktopToken)}&state=${encodeURIComponent(desktopBridge.state)}`);
      }

      res.redirect(303, consumed.returnTo);
    } catch (error) {
      console.error("[web-auth] Google OAuth callback error (sqlite):", error);
      if (desktopBridge) {
        return res.redirect(303, `http://127.0.0.1:${desktopBridge.port}/callback?error=${encodeURIComponent(callbackFailureCode(error))}&state=${encodeURIComponent(desktopBridge.state)}`);
      }
      res.redirect(303, `/login?auth_error=${encodeURIComponent(callbackFailureCode(error))}`);
    }
  });

  router.get("/session", createWebSessionAuthentication(sessionService), (req: Request, res: Response) => {
    const auth = req.webAuth!;
    const csrfToken = sessionService.rotateCsrf(auth.session.id);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      authenticated: true,
      user: {
        id: auth.user.id,
        displayName: auth.user.display_name,
        email: auth.user.email,
        avatarUrl: auth.user.avatar_url,
        status: auth.user.status,
      },
      csrfToken,
      session: {
        expiresAt: auth.session.expires_at,
        idleTimeoutSeconds: Math.floor(WEB_SESSION_IDLE_TIMEOUT_MS / 1000),
      },
    });
  });

  // Exchange an authenticated, server-owned web session for the existing
  // short-lived admin bearer used by the legacy admin console. The role is
  // always re-read from the database by session authentication; callers can
  // never request or promote their own role.
  router.get("/admin-token", createWebSessionAuthentication(sessionService), (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.webAuth!.user;
      if (user.role !== "ADMIN") {
        throw new AppError(403, "FORBIDDEN", "Admin access required.");
      }
      const token = generateToken({ id: user.id, email: user.email, role: user.role, status: user.status });
      res.json({ success: true, data: { token } });
    } catch (error) {
      next(error);
    }
  });

  router.post("/logout", authRateLimit, (req: Request, res: Response, next: NextFunction) => {
    const rawToken = readCookie(req);
    if (!rawToken) {
      clearWebSessionCookie(res);
      res.setHeader("Cache-Control", "no-store");
      return res.json({ success: true, loggedOut: true });
    }

    try {
      const auth = sessionService.authenticate(rawToken);
      sessionService.validateCsrf(auth.session, req.get("X-CSRF-Token"));
      sessionService.revokeCurrent(auth.session.id);
    } catch (error) {
      if (!(error instanceof AppError) || ![401, 403].includes(error.statusCode) || error.code === "CSRF_VALIDATION_FAILED") {
        return next(error);
      }
    }

    clearWebSessionCookie(res);
    res.setHeader("Cache-Control", "no-store");
    return res.json({ success: true, loggedOut: true });
  });

  return router;
}
