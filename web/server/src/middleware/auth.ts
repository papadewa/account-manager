import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { UserRole } from "../../../../shared/api-types.js";
import { AppError } from "./errorHandler.js";
import { getJwtExpiresIn, getJwtSecret } from "../config/security.js";

export interface AuthUserPayload {
  id: string;
  email: string;
  role: UserRole;
  status: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserPayload;
    }
  }
}

export { getJwtSecret } from "../config/security.js";

export function generateToken(payload: AuthUserPayload, expiresIn: string = getJwtExpiresIn()): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn, algorithm: "HS256" } as any);
}

export async function authenticateToken(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next(new AppError(401, "UNAUTHORIZED", "Authorization token required."));
  }

  const token = authHeader.split(" ")[1];
  try {
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] }) as AuthUserPayload;
    const userRepo = req.app.locals.userRepo;
    const currentUser = await userRepo?.findById?.(decoded.id);
    if (userRepo && !currentUser) {
      return next(new AppError(401, "USER_NOT_FOUND", "User record does not exist."));
    }
    const currentStatus = currentUser?.status || decoded.status;
    if (currentStatus === "SUSPENDED") {
      return next(new AppError(403, "USER_SUSPENDED", "User account is suspended."));
    }
    if (currentStatus === "DISABLED") {
      return next(new AppError(403, "USER_DISABLED", "User account is disabled."));
    }
    req.user = {
      ...decoded,
      email: currentUser?.email || decoded.email,
      role: currentUser?.role || decoded.role,
      status: currentStatus,
    };
    next();
  } catch (err: any) {
    if (err.name === "TokenExpiredError") {
      return next(new AppError(401, "TOKEN_EXPIRED", "Authentication token has expired."));
    }
    return next(new AppError(401, "INVALID_TOKEN", "Authentication token is invalid."));
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError(401, "UNAUTHORIZED", "Authentication required."));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, "FORBIDDEN", "Insufficient permissions for this resource."));
    }
    next();
  };
}

/**
 * Convenience middleware: requires ADMIN role.
 * Used to protect admin-only endpoints such as license generation.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    return next(new AppError(401, "UNAUTHORIZED", "Authentication required."));
  }
  if (req.user.role !== "ADMIN") {
    return next(new AppError(403, "FORBIDDEN", "Admin access required."));
  }
  next();
}
