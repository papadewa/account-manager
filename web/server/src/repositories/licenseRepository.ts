import Database from "better-sqlite3";
import crypto from "crypto";
import { AdminLicenseDto, LicenseEntity, LicenseStatus, LicenseType, BillingCycle } from "../../../../shared/api-types.js";
import { encryptLicenseCredential } from "../security/licenseCredentialCrypto.js";

export class LicenseRepository {
  constructor(private db: Database.Database) {}

  static hashKey(rawKey: string): string {
    const normalized = LicenseRepository.normalizeRawKey(rawKey);
    return crypto.createHash("sha256").update(normalized).digest("hex");
  }

  static normalizeRawKey(rawKey: string): string {
    return rawKey.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  /** Accepts both the legacy 64-bit and current 128-bit issued key layouts. */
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

  /**
   * Generates a random 128-bit license key in AM-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX format.
   * The raw key is returned ONCE for the caller to present. It is never stored in plaintext.
   */
  static generateRawKey(plan: string): string {
    const segment = () => crypto.randomBytes(4).toString("hex").toUpperCase();
    return `AM-${plan.slice(0, 3).toUpperCase()}-${segment()}-${segment()}-${segment()}-${segment()}`;
  }

  create(license: {
    id: string;
    rawKey: string;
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
  }): LicenseEntity {
    const now = Date.now();
    const hash = LicenseRepository.hashKey(license.rawKey);
    const prefix = LicenseRepository.makePrefix(license.rawKey);
    const encrypted = encryptLicenseCredential(license.rawKey, { licenseId: license.id, licenseKeyHash: hash });

    const entity: LicenseEntity = {
      id: license.id,
      license_key_hash: hash,
      key_prefix: prefix,
      license_key: null,
      license_key_ciphertext: encrypted.ciphertext,
      license_key_iv: encrypted.iv,
      license_key_auth_tag: encrypted.authTag,
      license_key_encryption_version: encrypted.version,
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

    const stmt = this.db.prepare(`
      INSERT INTO licenses (
        id, license_key_hash, key_prefix, license_key,
        license_key_ciphertext, license_key_iv, license_key_auth_tag, license_key_encryption_version,
        user_id, plan_id, license_type, billing_cycle, status, activation_limit, activated_devices,
        activated_at, starts_at, expires_at, created_at, updated_at, generation_batch_id
      ) VALUES (
        @id, @license_key_hash, @key_prefix, @license_key,
        @license_key_ciphertext, @license_key_iv, @license_key_auth_tag, @license_key_encryption_version,
        @user_id, @plan_id, @license_type, @billing_cycle, @status, @activation_limit, @activated_devices,
        @activated_at, @starts_at, @expires_at, @created_at, @updated_at, @generation_batch_id
      )
    `);

    stmt.run({ ...entity, generation_batch_id: license.generation_batch_id ?? null });
    return entity;
  }

  findById(id: string): LicenseEntity | null {
    const stmt = this.db.prepare("SELECT * FROM licenses WHERE id = ?");
    const row = stmt.get(id) as LicenseEntity | undefined;
    return row || null;
  }

  findByKeyHash(hash: string): LicenseEntity | null {
    const stmt = this.db.prepare("SELECT * FROM licenses WHERE license_key_hash = ?");
    const row = stmt.get(hash) as LicenseEntity | undefined;
    return row || null;
  }

  findByRawKey(rawKey: string): LicenseEntity | null {
    const hash = LicenseRepository.hashKey(rawKey);
    return this.findByKeyHash(hash);
  }

  findByUserId(userId: string): LicenseEntity[] {
    const stmt = this.db.prepare("SELECT * FROM licenses WHERE user_id = ? ORDER BY created_at DESC");
    return stmt.all(userId) as LicenseEntity[];
  }

  updateStatus(id: string, status: LicenseStatus): void {
    const now = Date.now();
    this.db.prepare("UPDATE licenses SET status = ?, updated_at = ? WHERE id = ?").run(status, now, id);
  }

  bindUser(id: string, userId: string): void {
    const now = Date.now();
    this.db.prepare("UPDATE licenses SET user_id = ?, updated_at = ? WHERE id = ?").run(userId, now, id);
  }

  bindUserIfUnbound(id: string, userId: string): boolean {
    const now = Date.now();
    return this.db.prepare(
      "UPDATE licenses SET user_id = ?, updated_at = ? WHERE id = ? AND user_id IS NULL"
    ).run(userId, now, id).changes === 1;
  }

  findClaimedUnstartedByUser(userId: string): LicenseEntity[] {
    return this.db.prepare(`
      SELECT * FROM licenses
      WHERE user_id = ? AND status = 'INACTIVE' AND activated_at IS NULL
      ORDER BY created_at ASC, id ASC
    `).all(userId) as LicenseEntity[];
  }

  /**
   * Restores a revoked/suspended license:
   * - If not activated yet -> INACTIVE
   * - If LIFETIME -> ACTIVE
   * - If SUBSCRIPTION:
   *   - if expires_at in future -> ACTIVE
   *   - if expires_at in past -> EXPIRED
   * Note: Expiration dates are NEVER extended.
   */
  restoreLicense(id: string): LicenseEntity | null {
    const license = this.findById(id);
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

    this.updateStatus(id, targetStatus);
    return this.findById(id);
  }

  /**
   * Sets the first-activation timestamp (server time) and optionally the expiry.
   * Called once: when a SUBSCRIPTION license is activated for the first time.
   * Idempotent if activated_at is already set.
   */
  setActivatedAt(id: string, activatedAt: number, expiresAt: number | null): void {
    const now = Date.now();
    this.db.prepare(
      "UPDATE licenses SET activated_at = ?, expires_at = ?, status = 'ACTIVE', updated_at = ? WHERE id = ? AND activated_at IS NULL"
    ).run(activatedAt, expiresAt, now, id);
  }

  incrementActivatedDevices(id: string): void {
    const now = Date.now();
    this.db.prepare("UPDATE licenses SET activated_devices = activated_devices + 1, updated_at = ? WHERE id = ?").run(now, id);
  }

  decrementActivatedDevices(id: string): void {
    const now = Date.now();
    this.db.prepare("UPDATE licenses SET activated_devices = MAX(0, activated_devices - 1), updated_at = ? WHERE id = ?").run(now, id);
  }

  setActivatedDevices(id: string, count: number): void {
    const now = Date.now();
    this.db.prepare("UPDATE licenses SET activated_devices = ?, updated_at = ? WHERE id = ?")
      .run(Math.max(0, Math.trunc(count)), now, id);
  }

  listAll(filters: {
    status?: string;
    license_type?: string;
    search?: string;
    limit?: number;
    offset?: number;
  } = {}): { licenses: (AdminLicenseDto & {
    user_email?: string; plan_code?: string; generation_batch_id?: string | null;
    allocation_id?: string | null; allocation_status?: string | null; batch_id?: string | null;
    channel_id?: string | null; channel_code?: string | null; channel_name?: string | null;
  })[]; total: number } {
    let whereClauses: string[] = [];
    let params: any[] = [];

    if (filters.status) {
      whereClauses.push("l.status = ?");
      params.push(filters.status);
    }
    if (filters.license_type) {
      whereClauses.push("l.license_type = ?");
      params.push(filters.license_type);
    }
    if (filters.search) {
      whereClauses.push("(l.key_prefix LIKE ? OR u.email LIKE ? OR l.id LIKE ?)");
      const term = `%${filters.search.trim()}%`;
      params.push(term, term, term);
    }

    const whereSql = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

    const countStmt = this.db.prepare(`
      SELECT COUNT(*) as total
      FROM licenses l
      LEFT JOIN users u ON l.user_id = u.id
      ${whereSql}
    `);
    const countResult = countStmt.get(...params) as { total: number };
    const total = countResult ? countResult.total : 0;

    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    const listStmt = this.db.prepare(`
      SELECT l.id, l.key_prefix, l.user_id, l.plan_id, l.license_type, l.billing_cycle, l.status,
             l.activation_limit, l.activated_devices, l.activated_at, l.starts_at, l.expires_at,
             l.created_at, l.updated_at, l.generation_batch_id,
             CASE WHEN l.license_key_ciphertext IS NOT NULL
                        AND l.license_key_iv IS NOT NULL
                        AND l.license_key_auth_tag IS NOT NULL
                        AND l.license_key_encryption_version = 1 THEN 1 ELSE 0 END AS recoverable,
             u.email as user_email, p.code as plan_code,
             a.id as allocation_id, a.status as allocation_status, a.batch_id,
             c.id as channel_id, c.code as channel_code, c.display_name as channel_name
      FROM licenses l
      LEFT JOIN users u ON l.user_id = u.id
      LEFT JOIN plans p ON l.plan_id = p.id
      LEFT JOIN license_allocations a ON a.license_id = l.id
      LEFT JOIN sales_channels c ON c.id = a.sales_channel_id
      ${whereSql}
      ORDER BY l.created_at DESC
      LIMIT ? OFFSET ?
    `);

    const rows = listStmt.all(...params, limit, offset) as any[];
    for (const row of rows) row.recoverable = Boolean(row.recoverable);
    return { licenses: rows, total };
  }
}
