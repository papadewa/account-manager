import { Router, Request, Response, NextFunction } from "express";
import { UserRepository } from "../repositories/userRepository.js";
import { authenticateToken, generateToken } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { ApiSuccessResponse, UserEntity } from "../../../../shared/api-types.js";
import { v4 as uuidv4 } from "uuid";

export function createAuthRoutes(userRepo: UserRepository): Router {
  const router = Router();

  /**
   * GET /api/v1/auth/me
   * Returns the authenticated user entity and role
   */
  router.get("/me", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = userRepo.findById(req.user!.id);
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User record does not exist.");
      }

      if (user.status === "SUSPENDED") {
        throw new AppError(403, "USER_SUSPENDED", "User account is suspended.");
      }
      if (user.status === "DISABLED") {
        throw new AppError(403, "USER_DISABLED", "User account is disabled.");
      }

      const response: ApiSuccessResponse<UserEntity> = {
        success: true,
        data: user,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/v1/auth/google/config
   * Returns public OAuth configuration for client initiation
   */
  router.get("/google/config", (req: Request, res: Response) => {
    const clientId = process.env.GOOGLE_CLIENT_ID || "";
    const response: ApiSuccessResponse<{
      client_id: string;
      auth_endpoint: string;
      scopes: string[];
      is_configured: boolean;
      dev_login_enabled: boolean;
    }> = {
      success: true,
      data: {
        client_id: clientId,
        auth_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        scopes: ["openid", "email", "profile"],
        is_configured: Boolean(clientId && clientId !== "your_google_client_id_here"),
        dev_login_enabled: process.env.NODE_ENV !== "production",
      },
    };
    res.json(response);
  });

  /**
   * POST /api/v1/auth/google/exchange
   * Exchanges authorization code & PKCE verifier or processes verified Google profile
   */
  router.post("/google/exchange", async (req: Request, res: Response, next: NextFunction) => {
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
        // Development / automated test fixture support
        if (!mock_user.sub || !mock_user.email) {
          throw new AppError(400, "INVALID_USER_FIXTURE", "sub and email required in mock user.");
        }
        sub = String(mock_user.sub);
        email = String(mock_user.email);
        displayName = mock_user.display_name || email.split("@")[0];
        avatarUrl = mock_user.avatar_url || null;
      } else {
        // Live Google OAuth token exchange
        const clientId = process.env.GOOGLE_CLIENT_ID;
        const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

        const tokenParams = new URLSearchParams({
          code: String(code),
          client_id: clientId || "",
          redirect_uri: redirect_uri || "http://127.0.0.1:4000/callback",
          grant_type: "authorization_code",
        });

        if (code_verifier) {
          tokenParams.append("code_verifier", String(code_verifier));
        }
        if (clientSecret) {
          tokenParams.append("client_secret", clientSecret);
        }

        try {
          const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: tokenParams.toString(),
          });

          if (!tokenRes.ok) {
            console.error(`[auth] Google token exchange failed with status ${tokenRes.status}.`);
            throw new AppError(401, "GOOGLE_AUTH_FAILED", "Failed to authenticate with Google.");
          }

          const tokenData = await tokenRes.json() as any;
          const accessToken = tokenData.access_token;

          // Fetch verified userinfo using access token
          const userinfoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
            headers: { Authorization: `Bearer ${accessToken}` },
          });

          if (!userinfoRes.ok) {
            throw new AppError(401, "GOOGLE_USERINFO_FAILED", "Failed to retrieve Google profile.");
          }

          const profile = await userinfoRes.json() as any;
          sub = profile.sub;
          email = profile.email;
          displayName = profile.name || profile.email.split("@")[0];
          avatarUrl = profile.picture || null;
        } catch (fetchErr: any) {
          if (fetchErr instanceof AppError) throw fetchErr;
          throw new AppError(503, "GOOGLE_SERVICE_UNAVAILABLE", "Google authentication service is currently unavailable.");
        }
      }

      if (!sub || !email) {
        throw new AppError(400, "MISSING_IDENTITY", "Unable to extract identity from Google OAuth.");
      }

      // Check if existing user is suspended or disabled
      const existingUser = userRepo.findByProvider("google", sub);
      if (existingUser) {
        if (existingUser.status === "SUSPENDED") {
          throw new AppError(403, "USER_SUSPENDED", "User account has been suspended.");
        }
        if (existingUser.status === "DISABLED") {
          throw new AppError(403, "USER_DISABLED", "User account has been disabled.");
        }
      }

      // Upsert user into database
      const user = userRepo.upsertGoogleUser(sub, email, displayName, avatarUrl);

      // Generate secure Account Manager application session JWT
      const token = generateToken({
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
      });

      const response: ApiSuccessResponse<{ user: UserEntity; token: string }> = {
        success: true,
        data: { user, token },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/auth/dev-session (Development / Testing Helper)
   * Safely mints a session for local testing
   */
  router.post("/dev-session", (req: Request, res: Response, next: NextFunction) => {
    try {
      if (process.env.NODE_ENV === "production") {
        throw new AppError(403, "FORBIDDEN", "Endpoint unavailable in production.");
      }

      const { email, display_name, role = "USER" } = req.body;
      if (!email || typeof email !== "string") {
        throw new AppError(400, "INVALID_EMAIL", "Valid email required.");
      }

      let user = userRepo.findByEmail(email);
      if (!user) {
        user = userRepo.create({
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
        userRepo.updateLastLogin(user.id);
      }

      const token = generateToken({
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
      });

      const response: ApiSuccessResponse<{ user: UserEntity; token: string }> = {
        success: true,
        data: { user, token },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
