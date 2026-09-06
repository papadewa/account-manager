import { Request, Response, Router } from "express";
import { FeedbackRepository } from "../repositories/feedbackRepository.js";
import { ApiSuccessResponse, ApiErrorResponse } from "../../../../shared/api-types.js";

// Lightweight in-memory rate limiter (per IP or device, max 5 requests per hour)
const submissionTracker = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const record = submissionTracker.get(key);
  if (!record || now > record.resetAt) {
    submissionTracker.set(key, { count: 1, resetAt: now + 3600_000 });
    return false;
  }
  if (record.count >= 5) {
    return true;
  }
  record.count += 1;
  return false;
}

export function createFeedbackRoutes(feedbackRepo: FeedbackRepository): Router {
  const router = Router();

  router.post("/", (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    const deviceIdHeader = req.header("x-device-id");
    const rateLimitKey = deviceIdHeader ? `dev_${deviceIdHeader}` : `ip_${clientIp}`;

    if (isRateLimited(rateLimitKey)) {
      const errRes: ApiErrorResponse = {
        success: false,
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Anda telah mengirim beberapa masukan baru-baru ini. Silakan coba lagi nanti.",
        },
      };
      res.status(429).json(errRes);
      return;
    }

    const { rating, comment, display_name } = req.body || {};

    if (typeof rating !== "number" || rating < 1 || rating > 5) {
      const errRes: ApiErrorResponse = {
        success: false,
        error: {
          code: "INVALID_RATING",
          message: "Rating harus berupa angka antara 1 dan 5.",
        },
      };
      res.status(400).json(errRes);
      return;
    }

    if (comment !== undefined && typeof comment !== "string") {
      const errRes: ApiErrorResponse = {
        success: false,
        error: {
          code: "INVALID_COMMENT",
          message: "Komentar harus berupa teks.",
        },
      };
      res.status(400).json(errRes);
      return;
    }

    if (typeof comment === "string" && comment.length > 1000) {
      const errRes: ApiErrorResponse = {
        success: false,
        error: {
          code: "COMMENT_TOO_LONG",
          message: "Komentar maksimal 1000 karakter.",
        },
      };
      res.status(400).json(errRes);
      return;
    }

    const appVersion = req.header("x-app-version") || (typeof req.body?.app_version === "string" ? req.body.app_version : "1.0.0");
    const platform = typeof req.body?.platform === "string" ? req.body.platform : "win32";
    const user = (req as any).user;

    const created = feedbackRepo.create({
      user_id: user?.id || null,
      device_id: deviceIdHeader || null,
      rating,
      comment: typeof comment === "string" ? comment.trim() : null,
      display_name: typeof display_name === "string" ? display_name.trim() : user?.display_name || null,
      app_version: appVersion,
      platform,
    });

    const response: ApiSuccessResponse<{ id: string; message: string }> = {
      success: true,
      data: {
        id: created.id,
        message: "Terima kasih banyak atas penilaian dan masukan Anda!",
      },
    };
    res.status(201).json(response);
  });

  return router;
}
