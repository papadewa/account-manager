import crypto from "crypto";
import type { AdminLicenseDto, LicenseEntity, LicenseStatus, LicenseType, BillingCycle } from "../../../../../shared/api-types.js";
import { type SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";
import { encryptLicenseCredential } from "../../security/licenseCredentialCrypto.js";

function toLicenseEntity(row: Record<string, any>): LicenseEntity {
  return {
    id: row.id,
    license_key_hash: row.license_key_hash,
    key_prefix: row.key_prefix,
    license_key: row.license_key || null,
    license_key_ciphertext: row.license_key_ciphertext || null,
    license_key_iv: row.license_key_iv || null,
    license_key_auth_tag: row.license_key_auth_tag || null,
    license_key_encryption_version: row.license_key_encryption_version == null ? null : Number(row.license_key_encryption_version),
    user_id: row.user_id,
    plan_id: row.plan_id,
    license_type: row.license_type as LicenseType,
    billing_cycle: (row.billing_cycle as BillingCycle) || null,
    status: row.status as LicenseStatus,
    activation_limit: row.activation_limit,
    activated_devices: row.activated_devices,
    activated_at: fromTimestamp(row.activated_at),
    starts_at: fromTimestamp(row.starts_at),
    expires_at: fromTimestamp(row.expires_at),
    created_at: fromTimestamp(row.created_at)!,
    updated_at: fromTimestamp(row.updated_at)!,
  };
}

export class PostgresLicenseRepository {
  constructor(private readonly db: SqlClient) {}

  static hashKey(rawKey: string): string {
    const normalized = PostgresLicenseRepository.normalizeRawKey(rawKey);
    return crypto.createHash("sha256").update(normalized).digest("hex");
  }

  static normalizeRawKey(rawKey: string): string {
    return rawKey.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  static isPlausibleRawKey(rawKey: unknown): rawKey is string {
    if (typeof rawKey !== "string" || rawKey.length > 80) return false;
    const value = rawKey.trim().toUpperCase();
    return /^AM-[A-Z0-9]{3}-(?:[A-F0-9]{4}-){3}[A-F0-9]{4}$/.test(value)
      || /^AM-[A-Z0-9]{3}-(?:[A-F0-9]{8}-){3}[A-F0-9]{8}$/.test(value);
  }

  static makePrefix(rawKey: string): string {
    const clean = rawKey.trim().toUpperCase();
    if (clean.length <= 8) return clean;
    return clean.slice(0, 6) + "-****-" + clean.slice(-4);
  }

  static generateRawKey(plan: string): string {
    const segment = () => crypto.randomBytes(4).toString("hex").toUpperCase();
    return `AM-${plan.slice(0, 3).toUpperCase()}-${segment()}-${segment()}-${segment()}-${segment()}`;
  }

  async create(license: {
    id: string;
    keyHash: string;
    keyPrefix: string;
    rawKey?: string | null;
    user_id?: string | null;
    plan_id: string;
    license_type: LicenseType;
    billing_cycle?: BillingCycle | null;
    activation_limit: number;
    starts_at?: number | null;
    expires_at?: number | null;
    activated_at?: number | null;
    status?: LicenseStatus;
    generation_batch_id?: string | null;
  }, client: SqlClient = this.db): Promise<LicenseEntity> {
    const now = Date.now();
    if (license.rawKey && PostgresLicenseRepository.hashKey(license.rawKey) !== license.keyHash) {
      throw new Error("License key hash does not match the supplied credential.");
    }
    const encrypted = license.rawKey
      ? encryptLicenseCredential(license.rawKey, { licenseId: license.id, licenseKeyHash: license.keyHash })
      : null;
    const entity: LicenseEntity = {
      id: license.id,
      license_key_hash: license.keyHash,
      key_prefix: license.keyPrefix,
      license_key: null,
      license_key_ciphertext: encrypted?.ciphertext ?? null,
      license_key_iv: encrypted?.iv ?? null,
      license_key_auth_tag: encrypted?.authTag ?? null,
      license_key_encryption_version: encrypted?.version ?? null,
      user_id: license.user_id ?? null,
      plan_id: license.plan_id,
      license_type: license.license_type,
      billing_cycle: license.billing_cycle ?? null,
      status: license.status || "INACTIVE",
      activation_limit: license.activation_limit ?? (license.license_type === "FREE" ? 1 : 999999),
      activated_devices: 0,
      activated_at: license.activated_at || null,
      starts_at: license.starts_at || null,
      expires_at: license.expires_at || null,
      created_at: now,
      updated_at: now,
    };

    const sql = `
      INSERT INTO licenses (
        id, license_key_hash, key_prefix, license_key,
        license_key_ciphertext, license_key_iv, license_key_auth_tag, license_key_encryption_version,
        user_id, plan_id, license_type, billing_cycle, status, activation_limit, activated_devices,
        activated_at, starts_at, expires_at, created_at, updated_at, generation_batch_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
      RETURNING *
    `;
    const res = await client.query(sql, [
      entity.id,
      entity.license_key_hash,
      entity.key_prefix,
      entity.license_key,
      entity.license_key_ciphertext,
      entity.license_key_iv,
      entity.license_key_auth_tag,
      entity.license_key_encryption_version,
      entity.user_id,
      entity.plan_id,
      entity.license_type,
      entity.billing_cycle,
      entity.status,
      entity.activation_limit,
      entity.activated_devices,
      toTimestamp(entity.activated_at),
      toTimestamp(entity.starts_at),
      toTimestamp(entity.expires_at),
      toTimestamp(entity.created_at),
      toTimestamp(entity.updated_at),
      license.generation_batch_id ?? null,
    ]);

    return toLicenseEntity(res.rows[0]);
  }

  async findById(id: string, client: SqlClient = this.db): Promise<LicenseEntity | null> {
    const res = await client.query("SELECT * FROM licenses WHERE id = $1", [id]);
    return res.rows[0] ? toLicenseEntity(res.rows[0]) : null;
  }

  async findByIdForUpdate(id: string, client: SqlClient): Promise<LicenseEntity | null> {
    const res = await client.query("SELECT * FROM licenses WHERE id = $1 FOR UPDATE", [id]);
    return res.rows[0] ? toLicenseEntity(res.rows[0]) : null;
  }

  async findByKeyHash(hash: string, client: SqlClient = this.db): Promise<LicenseEntity | null> {
    const res = await client.query("SELECT * FROM licenses WHERE license_key_hash = $1", [hash]);
    return res.rows[0] ? toLicenseEntity(res.rows[0]) : null;
  }

  async findByKeyHashForUpdate(hash: string, client: SqlClient): Promise<LicenseEntity | null> {
    const res = await client.query("SELECT * FROM licenses WHERE license_key_hash = $1 FOR UPDATE", [hash]);
    return res.rows[0] ? toLicenseEntity(res.rows[0]) : null;
  }

  async findByUserId(userId: string, client: SqlClient = this.db): Promise<LicenseEntity[]> {
    const res = await client.query("SELECT * FROM licenses WHERE user_id = $1 ORDER BY created_at DESC, id DESC", [userId]);
    return res.rows.map(toLicenseEntity);
  }

  async updateStatus(id: string, status: LicenseStatus, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query("UPDATE licenses SET status = $1, updated_at = $2 WHERE id = $3", [status, toTimestamp(now), id]);
  }

  async bindUser(id: string, userId: string, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query("UPDATE licenses SET user_id = $1, updated_at = $2 WHERE id = $3", [userId, toTimestamp(now), id]);
  }

  async bindUserIfUnbound(id: string, userId: string, client: SqlClient = this.db): Promise<boolean> {
    const now = Date.now();
    const res = await client.query(
      "UPDATE licenses SET user_id = $1, updated_at = $2 WHERE id = $3 AND user_id IS NULL",
      [userId, toTimestamp(now), id]
    );
    return (res.rowCount ?? 0) === 1;
  }

  async findClaimedUnstartedByUser(userId: string, client: SqlClient = this.db): Promise<LicenseEntity[]> {
    const res = await client.query(`
      SELECT * FROM licenses
      WHERE user_id = $1 AND status = 'INACTIVE' AND activated_at IS NULL
      ORDER BY created_at ASC, id ASC
    `, [userId]);
    return res.rows.map(toLicenseEntity);
  }

  async restoreLicense(id: string, client: SqlClient = this.db): Promise<LicenseEntity | null> {
    const license = await this.findById(id, client);
    if (!license) return null;

    let targetStatus: LicenseStatus = "ACTIVE";
    if (license.activated_at === null) {
      targetStatus = "INACTIVE";
    } else if (license.license_type === "SUBSCRIPTION") {
      if (license.expires_at !== null && Date.now() >= license.expires_at) {
        targetStatus = "EXPIRED";
      } else {
        targetStatus = "ACTIVE";
      }
    } else if (license.license_type === "LIFETIME") {
      targetStatus = "ACTIVE";
    }

    await this.updateStatus(id, targetStatus, client);
    return this.findById(id, client);
  }

  async setActivatedAt(id: string, activatedAt: number, expiresAt: number | null, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query(
      "UPDATE licenses SET activated_at = $1, expires_at = $2, status = 'ACTIVE', updated_at = $3 WHERE id = $4 AND activated_at IS NULL",
      [toTimestamp(activatedAt), toTimestamp(expiresAt), toTimestamp(now), id]
    );
  }

  async incrementActivatedDevices(id: string, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query("UPDATE licenses SET activated_devices = activated_devices + 1, updated_at = $1 WHERE id = $2", [toTimestamp(now), id]);
  }

  async decrementActivatedDevices(id: string, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query("UPDATE licenses SET activated_devices = GREATEST(0, activated_devices - 1), updated_at = $1 WHERE id = $2", [toTimestamp(now), id]);
  }

  async setActivatedDevices(id: string, count: number, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query(
      "UPDATE licenses SET activated_devices = $1, updated_at = $2 WHERE id = $3",
      [Math.max(0, Math.trunc(count)), toTimestamp(now), id]
    );
  }

  async listAll(filters: {
    status?: string;
    license_type?: string;
    user_id?: string;
    plan_id?: string;
    search?: string;
    limit?: number;
    offset?: number;
  } = {}, client: SqlClient = this.db): Promise<{ licenses: (AdminLicenseDto & {
    user_email?: string; plan_code?: string; generation_batch_id?: string | null;
    allocation_id?: string | null; allocation_status?: string | null; batch_id?: string | null;
    channel_id?: string | null; channel_code?: string | null; channel_name?: string | null;
  })[]; total: number }> {
    const whereClauses: string[] = [];
    const params: any[] = [];
    let paramIndex = 1;

    if (filters.status) {
      whereClauses.push(`l.status = $${paramIndex++}`);
      params.push(filters.status);
    }
    if (filters.license_type) {
      whereClauses.push(`l.license_type = $${paramIndex++}`);
      params.push(filters.license_type);
    }
    if (filters.user_id) {
      whereClauses.push(`l.user_id = $${paramIndex++}`);
      params.push(filters.user_id);
    }
    if (filters.plan_id) {
      whereClauses.push(`l.plan_id = $${paramIndex++}`);
      params.push(filters.plan_id);
    }
    if (filters.search) {
      whereClauses.push(`(l.key_prefix ILIKE $${paramIndex} OR u.email ILIKE $${paramIndex} OR l.id ILIKE $${paramIndex})`);
      paramIndex++;
      params.push(`%${filters.search.trim()}%`);
    }

    const whereSql = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

    const countRes = await client.query(`
      SELECT COUNT(*)::integer as total
      FROM licenses l
      LEFT JOIN users u ON l.user_id = u.id
      ${whereSql}
    `, params);
    const total = countRes.rows[0]?.total || 0;

    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    const listParams = [...params, limit, offset];
    const limitOffsetSql = `LIMIT $${paramIndex++} OFFSET $${paramIndex++}`;

    // Strictly excludes license_key_hash from SELECT
    const listRes = await client.query(`
      SELECT l.id, l.key_prefix, l.user_id, l.plan_id, l.license_type, l.billing_cycle, l.status,
             l.activation_limit, l.activated_devices, l.activated_at, l.starts_at, l.expires_at,
             l.created_at, l.updated_at, l.generation_batch_id,
             (l.license_key_ciphertext IS NOT NULL AND l.license_key_iv IS NOT NULL
              AND l.license_key_auth_tag IS NOT NULL AND l.license_key_encryption_version = 1) AS recoverable,
             u.email as user_email, p.code as plan_code,
             a.id as allocation_id, a.status as allocation_status, a.batch_id,
             c.id as channel_id, c.code as channel_code, c.display_name as channel_name
      FROM licenses l
      LEFT JOIN users u ON l.user_id = u.id
      LEFT JOIN plans p ON l.plan_id = p.id
      LEFT JOIN license_allocations a ON a.license_id = l.id
      LEFT JOIN sales_channels c ON c.id = a.sales_channel_id
      ${whereSql}
      ORDER BY l.created_at DESC, l.id DESC
      ${limitOffsetSql}
    `, listParams);

    const rows = listRes.rows.map(r => ({
      id: r.id,
      key_prefix: r.key_prefix,
      recoverable: Boolean(r.recoverable),
      user_id: r.user_id,
      plan_id: r.plan_id,
      license_type: r.license_type,
      billing_cycle: r.billing_cycle || null,
      status: r.status,
      activation_limit: r.activation_limit,
      activated_devices: r.activated_devices,
      activated_at: fromTimestamp(r.activated_at),
      starts_at: fromTimestamp(r.starts_at),
      expires_at: fromTimestamp(r.expires_at),
      created_at: fromTimestamp(r.created_at)!,
      updated_at: fromTimestamp(r.updated_at)!,
      generation_batch_id: r.generation_batch_id,
      user_email: r.user_email || undefined,
      plan_code: r.plan_code || undefined,
      allocation_id: r.allocation_id || null,
      allocation_status: r.allocation_status || null,
      batch_id: r.batch_id || null,
      channel_id: r.channel_id || null,
      channel_code: r.channel_code || null,
      channel_name: r.channel_name || null,
    }));

    return { licenses: rows, total };
  }
}
