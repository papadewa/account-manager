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
import { generateToken, authenticateToken } from "../middleware/auth.js";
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
import { AuditRepository } from "../repositories/auditRepository.js";

/**
 * Best-effort admin-auth audit logging.
 *
 * Authentication must never fail (or fail open) merely because audit
 * persistence fails, so all auth-event logs below are wrapped in try/catch.
 * This mirrors the existing license-revoke convention (mutate first, log
 * after, outside the critical transaction).
 */
function logAdminAuthEvent(
  auditRepo: AuditRepository | undefined,
  entry: { admin_user_id: string; action: string; target_type: string; target_id?: string | null; metadata?: Record<string, any> | null },
  scope: string,
): void {
  if (!auditRepo) return;
  try {
    auditRepo.log(entry);
  } catch (error) {
    console.error(`[web-auth:sqlite] admin auth audit failed (${scope}):`, error);
  }
}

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
  auditRepo?: AuditRepository,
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

      const result = db.transaction((): { user: ReturnType<UserRepository["findById"]>; issued: ReturnType<WebSessionService["issue"]>; isNewUser: boolean; blockedCode?: never; blockedUserId?: never } | { user?: never; issued?: never; isNewUser?: never; blockedCode: "USER_SUSPENDED" | "USER_DISABLED"; blockedUserId: string } => {
        const existing = users.findByProvider("google", identity.sub) || users.findByEmail(identity.email);
        const isNew = !existing;

        const user = users.upsertGoogleUser(identity.sub, identity.email, identity.displayName, identity.avatarUrl);
        const currentUser = users.findById(user.id)!;
        if (currentUser.status === "SUSPENDED") {
          sessions.revokeAllForUser(currentUser.id, Date.now());
          return { blockedCode: "USER_SUSPENDED", blockedUserId: currentUser.id };
        }
        if (currentUser.status === "DISABLED") {
          sessions.revokeAllForUser(currentUser.id, Date.now());
          return { blockedCode: "USER_DISABLED", blockedUserId: currentUser.id };
        }
        return { user: currentUser, issued: sessionService.issue(currentUser.id), isNewUser: isNew };
      })();

      if (result.blockedCode === "USER_SUSPENDED" || result.blockedCode === "USER_DISABLED") {
        // Denied login with an identifiable actor: record it (no secrets in metadata).
        logAdminAuthEvent(auditRepo, {
          admin_user_id: result.blockedUserId,
          action: "ADMIN_LOGIN_DENIED",
          target_type: "USER",
          target_id: result.blockedUserId,
          metadata: { method: "google_oauth", reason: result.blockedCode },
        }, "login-denied");
        throw new AppError(403, result.blockedCode, result.blockedCode === "USER_SUSPENDED" ? "User account is suspended." : "User account is disabled.");
      }
      if (!result.issued || !result.user) {
        throw new AppError(500, "WEB_SESSION_ISSUE_FAILED", "Web session could not be created.");
      }

      // Semantic login boundary: one OAuth callback session issuance = one login.
      // Only ADMIN role logins are recorded (portal/user logins stay quiet and
      // satisfy the NOT NULL actor constraint without anonymous spam).
      if (result.user.role === "ADMIN") {
        logAdminAuthEvent(auditRepo, {
          admin_user_id: result.user.id,
          action: "ADMIN_LOGIN_SUCCESS",
          target_type: "USER",
          target_id: result.user.id,
          metadata: { method: "google_oauth", is_new_user: result.isNewUser, desktop_bridge: Boolean(desktopBridge) },
        }, "login-success");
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
        return res.redirect(303, `http://127.0.0.1:${desktopBridge.port}/callback?token=${encodeURIComponent(desktopToken)}&web_token=${encodeURIComponent(result.issued.token)}&state=${encodeURIComponent(desktopBridge.state)}`);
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

  // Desktop SSO bridge: exchanges authenticated desktop bearer token for a web session
  router.post("/desktop-sso", authenticateToken, (req: Request, res: Response) => {
    const user = req.user!;
    const issued = sessionService.issue(user.id);
    setWebSessionCookie(res, issued.token);
    res.json({
      success: true,
      webToken: issued.token,
      user: {
        id: user.id,
        email: user.email,
        displayName: (user as any).displayName || (user as any).display_name,
        role: user.role,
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
        // Authenticated non-admin attempting admin-console access: identifiable actor, safe to record.
        logAdminAuthEvent(auditRepo, {
          admin_user_id: user.id,
          action: "ADMIN_LOGIN_DENIED",
          target_type: "USER",
          target_id: user.id,
          metadata: { method: "admin_token_bootstrap", reason: "NON_ADMIN_ROLE" },
        }, "admin-token-denied");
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
      // Authoritative logout boundary: session revoked above; record it best-effort.
      // Anonymous/no-token calls are skipped to avoid turning probes into audit spam.
      logAdminAuthEvent(auditRepo, {
        admin_user_id: auth.user.id,
        action: "ADMIN_LOGOUT",
        target_type: "WEB_SESSION",
        target_id: auth.session.id,
        metadata: { method: "web_session_logout", role: auth.user.role },
      }, "logout");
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
