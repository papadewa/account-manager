import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { UserEntity } from "../../../../../shared/api-types.js";
import { AppError } from "../../middleware/errorHandler.js";
import { PostgresUserRepository } from "../repositories/userRepository.js";
import { WebSessionRecord, PostgresWebSessionRepository } from "../repositories/webSessionRepository.js";
import {
  WEB_SESSION_ABSOLUTE_LIFETIME_MS,
  WEB_SESSION_IDLE_TIMEOUT_MS,
  generateOpaqueToken,
  hashOpaqueToken,
  AuthenticatedWebSession,
} from "../../services/webSessionService.js";
import type { SqlClient } from "../postgres.js";

function matchesHash(rawValue: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashOpaqueToken(rawValue), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export class PostgresWebSessionService {
  constructor(
    private sessions: PostgresWebSessionRepository,
    private users: PostgresUserRepository
  ) {}

  async issue(userId: string, now = Date.now(), client?: SqlClient): Promise<{ token: string; csrfToken: string; session: WebSessionRecord; user: UserEntity }> {
    const user = await this.users.findById(userId, client);
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "User record does not exist.");
    if (user.status === "SUSPENDED") throw new AppError(403, "USER_SUSPENDED", "User account is suspended.");
    if (user.status === "DISABLED") throw new AppError(403, "USER_DISABLED", "User account is disabled.");

    await this.sessions.cleanup(now, client);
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
    await this.sessions.create(session, client);
    return { token, csrfToken, session, user };
  }

  async authenticate(token: string | undefined, now = Date.now()): Promise<AuthenticatedWebSession> {
    if (!token) throw new AppError(401, "WEB_SESSION_REQUIRED", "A valid web session is required.");
    const session = await this.sessions.findByTokenHash(hashOpaqueToken(token));
    if (!session) throw new AppError(401, "WEB_SESSION_INVALID", "Web session is invalid or expired.");
    if (session.revoked_at !== null) throw new AppError(401, "WEB_SESSION_REVOKED", "Web session has been signed out.");
    if (now >= session.expires_at) throw new AppError(401, "WEB_SESSION_EXPIRED", "Web session has expired.");
    if (now - session.last_used_at > WEB_SESSION_IDLE_TIMEOUT_MS) {
      await this.sessions.revoke(session.id, now);
      throw new AppError(401, "WEB_SESSION_IDLE_TIMEOUT", "Web session timed out from inactivity.");
    }

    const user = await this.users.findById(session.user_id);
    if (!user) throw new AppError(401, "USER_NOT_FOUND", "User associated with this session no longer exists.");
    if (user.status === "SUSPENDED") throw new AppError(403, "USER_SUSPENDED", "User account is suspended.");
    if (user.status === "DISABLED") throw new AppError(403, "USER_DISABLED", "User account is disabled.");

    await this.sessions.touch(session.id, now);
    return {
      session: { ...session, last_used_at: now },
      user,
    };
  }

  validateCsrf(session: WebSessionRecord, token: string | undefined): void {
    if (!token || !matchesHash(token, session.csrf_secret_hash)) {
      throw new AppError(403, "CSRF_TOKEN_INVALID", "Invalid or missing CSRF token.");
    }
  }

  async revoke(token: string | undefined, now = Date.now()): Promise<void> {
    if (!token) return;
    const session = await this.sessions.findByTokenHash(hashOpaqueToken(token));
    if (session && session.revoked_at === null) {
      await this.sessions.revoke(session.id, now);
    }
  }

  async revokeAllForUser(userId: string, now = Date.now()): Promise<void> {
    await this.sessions.revokeAllForUser(userId, now);
  }
}
