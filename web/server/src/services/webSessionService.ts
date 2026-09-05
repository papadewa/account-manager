import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { UserEntity } from "../../../../shared/api-types.js";
import { AppError } from "../middleware/errorHandler.js";
import { UserRepository } from "../repositories/userRepository.js";
import { WebSessionRecord, WebSessionRepository } from "../repositories/webSessionRepository.js";

export const WEB_SESSION_ABSOLUTE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const WEB_SESSION_IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function matchesHash(rawValue: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashOpaqueToken(rawValue), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export interface AuthenticatedWebSession {
  session: WebSessionRecord;
  user: UserEntity;
}

export class WebSessionService {
  constructor(
    private sessions: WebSessionRepository,
    private users: UserRepository,
  ) {}

  issue(userId: string, now = Date.now()): { token: string; csrfToken: string; session: WebSessionRecord; user: UserEntity } {
    const user = this.users.findById(userId);
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "User record does not exist.");
    if (user.status === "SUSPENDED") throw new AppError(403, "USER_SUSPENDED", "User account is suspended.");
    if (user.status === "DISABLED") throw new AppError(403, "USER_DISABLED", "User account is disabled.");

    this.sessions.cleanup(now);
    const token = generateOpaqueToken();
    const csrfToken = generateOpaqueToken();
    const session: WebSessionRecord = {
      id: `ws_${uuidv4().replace(/-/g, "").slice(0, 20)}`,
      user_id: user.id,
      token_hash: hashOpaqueToken(token),
      csrf_secret_hash: hashOpaqueToken(csrfToken),
      created_at: now,
      last_used_at: now,
      expires_at: now + WEB_SESSION_ABSOLUTE_LIFETIME_MS,
      revoked_at: null,
    };
    this.sessions.create(session);
    return { token, csrfToken, session, user };
  }

  authenticate(token: string | undefined, now = Date.now()): AuthenticatedWebSession {
    if (!token) throw new AppError(401, "WEB_SESSION_REQUIRED", "A valid web session is required.");
    const tokenHash = hashOpaqueToken(token);
    const session = this.sessions.findByTokenHash(tokenHash);
    if (!session || session.revoked_at !== null) {
      throw new AppError(401, "WEB_SESSION_INVALID", "Web session is invalid or revoked.");
    }
    if (now >= session.expires_at) {
      this.sessions.revoke(session.id, now);
      throw new AppError(401, "WEB_SESSION_EXPIRED", "Web session has expired.");
    }
    if (now - session.last_used_at >= WEB_SESSION_IDLE_TIMEOUT_MS) {
      this.sessions.revoke(session.id, now);
      throw new AppError(401, "WEB_SESSION_IDLE_EXPIRED", "Web session expired due to inactivity.");
    }

    const user = this.users.findById(session.user_id);
    if (!user) {
      this.sessions.revoke(session.id, now);
      throw new AppError(401, "USER_NOT_FOUND", "User record does not exist.");
    }
    if (user.status === "SUSPENDED") {
      this.sessions.revokeAllForUser(user.id, now);
      throw new AppError(403, "USER_SUSPENDED", "User account is suspended.");
    }
    if (user.status === "DISABLED") {
      this.sessions.revokeAllForUser(user.id, now);
      throw new AppError(403, "USER_DISABLED", "User account is disabled.");
    }

    this.sessions.updateLastUsed(session.id, now);
    return { session: { ...session, last_used_at: now }, user };
  }

  rotateCsrf(sessionId: string): string {
    const csrfToken = generateOpaqueToken();
    this.sessions.updateCsrfHash(sessionId, hashOpaqueToken(csrfToken));
    return csrfToken;
  }

  validateCsrf(session: WebSessionRecord, csrfToken: string | undefined): void {
    if (!csrfToken || !matchesHash(csrfToken, session.csrf_secret_hash)) {
      throw new AppError(403, "CSRF_VALIDATION_FAILED", "CSRF token is missing or invalid.");
    }
  }

  revokeCurrent(sessionId: string, now = Date.now()): void {
    this.sessions.revoke(sessionId, now);
  }
}
