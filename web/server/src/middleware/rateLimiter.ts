import { Request, Response, NextFunction } from "express";
import { AppError } from "./errorHandler.js";

interface RateLimitBucket {
  count: number;
  resetTime: number;
}

export function createRateLimiter(options: {
  windowMs?: number;
  maxRequests?: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
}) {
  const windowMs = options.windowMs || 15 * 60 * 1000; // 15 minutes
  const maxRequests = options.maxRequests || 100;
  const message = options.message || "Too many requests. Please try again later.";
  const keyGenerator = options.keyGenerator || ((req: Request) => req.ip || "unknown_ip");

  const hits = new Map<string, RateLimitBucket>();

  // Cleanup interval every 5 minutes
  setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of hits.entries()) {
      if (now > bucket.resetTime) {
        hits.delete(key);
      }
    }
  }, 5 * 60 * 1000).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyGenerator(req);
    const now = Date.now();
    const bucket = hits.get(key);

    if (!bucket || now > bucket.resetTime) {
      hits.set(key, { count: 1, resetTime: now + windowMs });
      return next();
    }

    bucket.count++;
    if (bucket.count > maxRequests) {
      const retryAfterSeconds = Math.ceil((bucket.resetTime - now) / 1000);
      res.setHeader("Retry-After", retryAfterSeconds);
      return next(new AppError(429, "RATE_LIMIT_EXCEEDED", message));
    }

    next();
  };
}
