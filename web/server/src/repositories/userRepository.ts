import Database from "better-sqlite3";
import { UserEntity, UserRole, UserStatus } from "../../../../shared/api-types.js";

// Phase D (R5): shared bounds for user list pagination (mirrored in the
// PostgreSQL repository so both engines behave identically).
export const USER_LIST_DEFAULT_LIMIT = 50;
export const USER_LIST_MAX_LIMIT = 100;

export function clampUserListLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return USER_LIST_DEFAULT_LIMIT;
  return Math.min(Math.floor(parsed), USER_LIST_MAX_LIMIT);
}

export function clampUserListOffset(value: unknown): number {
  const parsed = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

export class UserRepository {
  constructor(private db: Database.Database) {}

  create(user: Omit<UserEntity, "created_at" | "updated_at">): UserEntity {
    const now = Date.now();
    const entity: UserEntity = {
      ...user,
      created_at: now,
      updated_at: now,
      last_login_at: user.last_login_at || now,
    };

    const stmt = this.db.prepare(`
      INSERT INTO users (id, provider, provider_user_id, email, display_name, avatar_url, role, status, created_at, updated_at, last_login_at)
      VALUES (@id, @provider, @provider_user_id, @email, @display_name, @avatar_url, @role, @status, @created_at, @updated_at, @last_login_at)
    `);

    stmt.run(entity);
    return entity;
  }

  findById(id: string): UserEntity | null {
    const stmt = this.db.prepare("SELECT * FROM users WHERE id = ?");
    const row = stmt.get(id) as UserEntity | undefined;
    return row || null;
  }

  findByEmail(email: string): UserEntity | null {
    const stmt = this.db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE");
    const row = stmt.get(email.trim().toLowerCase()) as UserEntity | undefined;
    return row || null;
  }

  findByProvider(provider: string, providerUserId: string): UserEntity | null {
    const stmt = this.db.prepare("SELECT * FROM users WHERE provider = ? AND provider_user_id = ?");
    const row = stmt.get(provider, providerUserId) as UserEntity | undefined;
    return row || null;
  }

  updateLastLogin(id: string): void {
    const now = Date.now();
    this.db.prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
  }

  updateStatus(id: string, status: UserStatus): void {
    const now = Date.now();
    this.db.prepare("UPDATE users SET status = ?, updated_at = ? WHERE id = ?").run(status, now, id);
  }

  updateRole(id: string, role: UserRole): void {
    const now = Date.now();
    this.db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").run(role, now, id);
  }

  upsertGoogleUser(sub: string, email: string, displayName: string, avatarUrl: string | null): UserEntity {
    const existing = this.findByProvider("google", sub);
    const now = Date.now();

    if (existing) {
      this.db.prepare(`
        UPDATE users
        SET email = @email,
            display_name = @display_name,
            avatar_url = COALESCE(@avatar_url, avatar_url),
            last_login_at = @last_login_at,
            updated_at = @updated_at
        WHERE id = @id
      `).run({
        id: existing.id,
        email: email.trim().toLowerCase(),
        display_name: displayName,
        avatar_url: avatarUrl || null,
        last_login_at: now,
        updated_at: now,
      });

      return {
        ...existing,
        email: email.trim().toLowerCase(),
        display_name: displayName,
        avatar_url: avatarUrl || existing.avatar_url,
        last_login_at: now,
        updated_at: now,
      };
    }

    const existingByEmail = this.findByEmail(email);
    if (existingByEmail) {
      this.db.prepare(`
        UPDATE users
        SET provider = 'google',
            provider_user_id = @provider_user_id,
            display_name = @display_name,
            avatar_url = COALESCE(@avatar_url, avatar_url),
            last_login_at = @last_login_at,
            updated_at = @updated_at
        WHERE id = @id
      `).run({
        id: existingByEmail.id,
        provider_user_id: sub,
        display_name: displayName,
        avatar_url: avatarUrl || null,
        last_login_at: now,
        updated_at: now,
      });

      return {
        ...existingByEmail,
        provider: "google",
        provider_user_id: sub,
        display_name: displayName,
        avatar_url: avatarUrl || existingByEmail.avatar_url,
        last_login_at: now,
        updated_at: now,
      };
    }

    const newId = `usr_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(2, 6)}`;
    return this.create({
      id: newId,
      provider: "google",
      provider_user_id: sub,
      email: email.trim().toLowerCase(),
      display_name: displayName,
      avatar_url: avatarUrl || null,
      role: "USER",
      status: "ACTIVE",
      last_login_at: now,
    });
  }

  listAll(filters: {
    search?: string;
    status?: string;
    role?: string;
    limit?: number;
    offset?: number;
  } = {}): { users: UserEntity[]; total: number } {
    let whereClauses: string[] = [];
    let params: any[] = [];

    if (filters.status) {
      whereClauses.push("status = ?");
      params.push(filters.status);
    }
    if (filters.role) {
      whereClauses.push("role = ?");
      params.push(filters.role);
    }
    if (filters.search) {
      // Phase D (R5): literal search — cap length, escape LIKE wildcards.
      const raw = filters.search.trim().slice(0, 200).replace(/[\\%_]/g, ch => `\\${ch}`);
      whereClauses.push("(email LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR id LIKE ? ESCAPE '\\')");
      const term = `%${raw}%`;
      params.push(term, term, term);
    }

    const whereSql = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

    const countStmt = this.db.prepare(`SELECT COUNT(*) as total FROM users ${whereSql}`);
    const countResult = countStmt.get(...params) as { total: number };
    const total = countResult ? countResult.total : 0;

    const limit = clampUserListLimit(filters.limit);
    const offset = clampUserListOffset(filters.offset);

    const listStmt = this.db.prepare(`
      SELECT * FROM users
      ${whereSql}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `);

    const users = listStmt.all(...params, limit, offset) as UserEntity[];
    return { users, total };
  }
}

