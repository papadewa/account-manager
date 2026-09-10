import type { UserEntity, UserRole, UserStatus } from "../../../../../shared/api-types.js";
import { type SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";

// Phase D (R5): shared bounds for user list pagination (mirrors the
// SQLite repository so both engines behave identically).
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

function toUserEntity(row: Record<string, any>): UserEntity {
  return {
    id: row.id,
    provider: row.provider,
    provider_user_id: row.provider_user_id,
    email: row.email,
    display_name: row.display_name,
    avatar_url: row.avatar_url,
    role: row.role as UserRole,
    status: row.status as UserStatus,
    created_at: fromTimestamp(row.created_at)!,
    updated_at: fromTimestamp(row.updated_at)!,
    last_login_at: fromTimestamp(row.last_login_at) ?? null,
  };
}

export class PostgresUserRepository {
  constructor(private readonly db: SqlClient) {}

  async create(user: Omit<UserEntity, "created_at" | "updated_at">, client: SqlClient = this.db): Promise<UserEntity> {
    const now = Date.now();
    const entity: UserEntity = {
      ...user,
      created_at: now,
      updated_at: now,
      last_login_at: user.last_login_at || now,
    };

    const sql = `
      INSERT INTO users (id, provider, provider_user_id, email, display_name, avatar_url, role, status, created_at, updated_at, last_login_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING *
    `;
    const res = await client.query(sql, [
      entity.id,
      entity.provider,
      entity.provider_user_id,
      entity.email.trim().toLowerCase(),
      entity.display_name,
      entity.avatar_url || null,
      entity.role,
      entity.status,
      toTimestamp(entity.created_at),
      toTimestamp(entity.updated_at),
      toTimestamp(entity.last_login_at || null),
    ]);

    return toUserEntity(res.rows[0]);
  }

  async findById(id: string, client: SqlClient = this.db): Promise<UserEntity | null> {
    const res = await client.query("SELECT * FROM users WHERE id = $1", [id]);
    return res.rows[0] ? toUserEntity(res.rows[0]) : null;
  }

  async findByIdForUpdate(id: string, client: SqlClient): Promise<UserEntity | null> {
    const res = await client.query("SELECT * FROM users WHERE id = $1 FOR UPDATE", [id]);
    return res.rows[0] ? toUserEntity(res.rows[0]) : null;
  }

  async findByEmail(email: string, client: SqlClient = this.db): Promise<UserEntity | null> {
    const res = await client.query("SELECT * FROM users WHERE LOWER(email) = LOWER($1)", [email.trim()]);
    return res.rows[0] ? toUserEntity(res.rows[0]) : null;
  }

  async findByProvider(provider: string, providerUserId: string, client: SqlClient = this.db): Promise<UserEntity | null> {
    const res = await client.query("SELECT * FROM users WHERE provider = $1 AND provider_user_id = $2", [provider, providerUserId]);
    return res.rows[0] ? toUserEntity(res.rows[0]) : null;
  }

  async updateLastLogin(id: string, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query("UPDATE users SET last_login_at = $1, updated_at = $1 WHERE id = $2", [toTimestamp(now), id]);
  }

  async updateStatus(id: string, status: UserStatus, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query("UPDATE users SET status = $1, updated_at = $2 WHERE id = $3", [status, toTimestamp(now), id]);
  }

  async updateRole(id: string, role: UserRole, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query("UPDATE users SET role = $1, updated_at = $2 WHERE id = $3", [role, toTimestamp(now), id]);
  }

  async upsertGoogleUser(sub: string, email: string, displayName: string, avatarUrl: string | null, client: SqlClient = this.db): Promise<UserEntity> {
    const existing = await this.findByProvider("google", sub, client);
    const now = Date.now();

    if (existing) {
      const res = await client.query(`
        UPDATE users
        SET email = $1,
            display_name = $2,
            avatar_url = COALESCE($3, avatar_url),
            last_login_at = $4,
            updated_at = $4
        WHERE id = $5
        RETURNING *
      `, [email.trim().toLowerCase(), displayName, avatarUrl || null, toTimestamp(now), existing.id]);
      return toUserEntity(res.rows[0]);
    }

    const existingByEmail = await this.findByEmail(email, client);
    if (existingByEmail) {
      const res = await client.query(`
        UPDATE users
        SET provider = 'google',
            provider_user_id = $1,
            display_name = $2,
            avatar_url = COALESCE($3, avatar_url),
            last_login_at = $4,
            updated_at = $4
        WHERE id = $5
        RETURNING *
      `, [sub, displayName, avatarUrl || null, toTimestamp(now), existingByEmail.id]);
      return toUserEntity(res.rows[0]);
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
    }, client);
  }

  async listAll(filters: {
    search?: string;
    status?: string;
    role?: string;
    limit?: number;
    offset?: number;
  } = {}, client: SqlClient = this.db): Promise<{ users: UserEntity[]; total: number }> {
    const whereClauses: string[] = [];
    const params: any[] = [];
    let paramIndex = 1;

    if (filters.status) {
      whereClauses.push(`status = $${paramIndex++}`);
      params.push(filters.status);
    }
    if (filters.role) {
      whereClauses.push(`role = $${paramIndex++}`);
      params.push(filters.role);
    }
    if (filters.search) {
      // Phase D (R5): literal search — cap length, escape LIKE wildcards.
      // Mirrors the SQLite repository so both engines behave identically.
      const raw = filters.search.trim().slice(0, 200).replace(/[\\%_]/g, ch => `\\${ch}`);
      whereClauses.push(`(email ILIKE $${paramIndex} ESCAPE '\\' OR display_name ILIKE $${paramIndex} ESCAPE '\\' OR id ILIKE $${paramIndex} ESCAPE '\\')`);
      paramIndex++;
      params.push(`%${raw}%`);
    }

    const whereSql = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

    const countRes = await client.query(`SELECT COUNT(*)::integer as total FROM users ${whereSql}`, params);
    const total = countRes.rows[0]?.total || 0;

    const limit = clampUserListLimit(filters.limit);
    const offset = clampUserListOffset(filters.offset);

    const listParams = [...params, limit, offset];
    const limitOffsetSql = `LIMIT $${paramIndex++} OFFSET $${paramIndex++}`;

    const listRes = await client.query(`
      SELECT * FROM users
      ${whereSql}
      ORDER BY created_at DESC, id DESC
      ${limitOffsetSql}
    `, listParams);

    return { users: listRes.rows.map(toUserEntity), total };
  }

  async count(client: SqlClient = this.db): Promise<number> {
    const res = await client.query("SELECT COUNT(*)::integer as total FROM users");
    return res.rows[0]?.total || 0;
  }
}
