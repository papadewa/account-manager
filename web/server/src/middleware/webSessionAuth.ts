import { CookieOptions, NextFunction, Request, Response } from "express";
import { UserEntity } from "../../../../shared/api-types.js";
import { AppError } from "./errorHandler.js";
import { WebSessionRecord } from "../repositories/webSessionRepository.js";
import { WEB_SESSION_ABSOLUTE_LIFETIME_MS, WebSessionService } from "../services/webSessionService.js";

export const WEB_SESSION_COOKIE_NAME = "__Host-am_session";

export interface WebAuthContext {
  session: WebSessionRecord;
  user: UserEntity;
}

declare global {
  namespace Express {
    interface Request {
      webAuth?: WebAuthContext;
    }
  }
}

export function webSessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  };
}

export function readCookie(req: Request, name = WEB_SESSION_COOKIE_NAME): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    if (key !== name) continue;
    const value = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function setWebSessionCookie(res: Response, token: string): void {
  res.cookie(WEB_SESSION_COOKIE_NAME, token, {
    ...webSessionCookieOptions(),
    maxAge: WEB_SESSION_ABSOLUTE_LIFETIME_MS,
  });
}

export function clearWebSessionCookie(res: Response): void {
  res.clearCookie(WEB_SESSION_COOKIE_NAME, webSessionCookieOptions());
}

export function createWebSessionAuthentication(service: WebSessionService) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      req.webAuth = service.authenticate(readCookie(req));
      next();
    } catch (error) {
      if (error instanceof AppError && [401, 403].includes(error.statusCode)) {
        clearWebSessionCookie(res);
      }
      next(error);
    }
  };
}

export function createCsrfProtection(service: WebSessionService) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (!req.webAuth) {
        throw new AppError(401, "WEB_SESSION_REQUIRED", "A valid web session is required.");
      }
      const value = req.get("X-CSRF-Token");
      service.validateCsrf(req.webAuth.session, value);
      next();
    } catch (error) {
      next(error);
    }
  };
}
