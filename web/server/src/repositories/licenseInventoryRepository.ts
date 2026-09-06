import Database from "better-sqlite3";

export type SalesChannelStatus = "ACTIVE" | "DISABLED";
export type AllocationStatus = "ALLOCATED" | "ACTIVATED" | "RELEASED";

export interface SalesChannelRow {
  id: string;
  code: string;
  display_name: string;
  status: SalesChannelStatus;
  created_at: number;
  updated_at: number;
}

export interface LicenseBatchRow {
  id: string;
  plan_id: string;
  plan_code?: string;
  license_type: "SUBSCRIPTION" | "LIFETIME";
  billing_cycle: "MONTHLY" | "YEARLY" | null;
  quantity: number;
  activation_limit: number;
  sales_channel_id: string;
  channel_code?: string;
  channel_name?: string;
  created_by_admin_user_id: string;
  admin_email?: string;
  created_at: number;
  completed_at: number | null;
}

export interface LicenseAllocationRow {
  id: string;
  license_id: string;
  sales_channel_id: string;
  batch_id: string;
  status: AllocationStatus;
  allocated_by_admin_user_id: string;
  allocated_at: number;
  released_by_admin_user_id: string | null;
  released_at: number | null;
  release_note: string | null;
  created_at: number;
  updated_at: number;
}

export class SalesChannelRepository {
  constructor(private db: Database.Database) {}

  findById(id: string): SalesChannelRow | null {
    return (this.db.prepare("SELECT * FROM sales_channels WHERE id = ?").get(id) as SalesChannelRow | undefined) || null;
  }

  findByCode(code: string): SalesChannelRow | null {
    return (this.db.prepare("SELECT * FROM sales_channels WHERE code = ? COLLATE NOCASE").get(code) as SalesChannelRow | undefined) || null;
  }

  list(): SalesChannelRow[] {
    return this.db.prepare("SELECT * FROM sales_channels ORDER BY display_name ASC").all() as SalesChannelRow[];
  }

  updateStatus(id: string, status: SalesChannelStatus): SalesChannelRow | null {
    const changed = this.db.prepare("UPDATE sales_channels SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, Date.now(), id).changes;
    return changed === 1 ? this.findById(id) : null;
  }
}

export class LicenseBatchRepository {
  constructor(private db: Database.Database) {}

  create(row: Omit<LicenseBatchRow, "plan_code" | "channel_code" | "channel_name" | "admin_email">): void {
    this.db.prepare(`
      INSERT INTO license_batches
        (id, plan_id, license_type, billing_cycle, quantity, activation_limit, sales_channel_id,
         created_by_admin_user_id, created_at, completed_at)
      VALUES
        (@id, @plan_id, @license_type, @billing_cycle, @quantity, @activation_limit, @sales_channel_id,
         @created_by_admin_user_id, @created_at, @completed_at)
    `).run(row);
  }

  complete(id: string, completedAt = Date.now()): void {
    this.db.prepare("UPDATE license_batches SET completed_at = ? WHERE id = ? AND completed_at IS NULL").run(completedAt, id);
  }

  findById(id: string): LicenseBatchRow | null {
    return (this.db.prepare(`
      SELECT b.*, p.code AS plan_code, c.code AS channel_code, c.display_name AS channel_name,
             u.email AS admin_email
      FROM license_batches b
      JOIN plans p ON p.id = b.plan_id
      JOIN sales_channels c ON c.id = b.sales_channel_id
      JOIN users u ON u.id = b.created_by_admin_user_id
      WHERE b.id = ?
    `).get(id) as LicenseBatchRow | undefined) || null;
  }

  list(filters: { channel_id?: string; license_type?: string; billing_cycle?: string; limit?: number; offset?: number } = {}) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filters.channel_id) { where.push("b.sales_channel_id = ?"); params.push(filters.channel_id); }
    if (filters.license_type) { where.push("b.license_type = ?"); params.push(filters.license_type); }
    if (filters.billing_cycle) { where.push("b.billing_cycle = ?"); params.push(filters.billing_cycle); }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = (this.db.prepare(`SELECT COUNT(*) AS total FROM license_batches b ${whereSql}`).get(...params) as { total: number }).total;
    const rows = this.db.prepare(`
      SELECT b.*, p.code AS plan_code, c.code AS channel_code, c.display_name AS channel_name,
             u.email AS admin_email
      FROM license_batches b
      JOIN plans p ON p.id = b.plan_id
      JOIN sales_channels c ON c.id = b.sales_channel_id
      JOIN users u ON u.id = b.created_by_admin_user_id
      ${whereSql}
      ORDER BY b.created_at DESC
      LIMIT ? OFFSET ?
    `).all(...params, filters.limit ?? 50, filters.offset ?? 0) as LicenseBatchRow[];
    return { batches: rows, total };
  }
}

export class LicenseAllocationRepository {
  constructor(private db: Database.Database) {}

  create(row: LicenseAllocationRow): void {
    this.db.prepare(`
      INSERT INTO license_allocations
        (id, license_id, sales_channel_id, batch_id, status, allocated_by_admin_user_id, allocated_at,
         released_by_admin_user_id, released_at, release_note, created_at, updated_at)
      VALUES
        (@id, @license_id, @sales_channel_id, @batch_id, @status, @allocated_by_admin_user_id, @allocated_at,
         @released_by_admin_user_id, @released_at, @release_note, @created_at, @updated_at)
    `).run(row);
  }

  findById(id: string): LicenseAllocationRow | null {
    return (this.db.prepare("SELECT * FROM license_allocations WHERE id = ?").get(id) as LicenseAllocationRow | undefined) || null;
  }

  findByLicenseId(licenseId: string): LicenseAllocationRow | null {
    return (this.db.prepare("SELECT * FROM license_allocations WHERE license_id = ?").get(licenseId) as LicenseAllocationRow | undefined) || null;
  }

  listByBatch(batchId: string): Record<string, unknown>[] {
    return this.db.prepare(`
      SELECT a.id AS allocation_id, a.status AS allocation_status, a.allocated_at, a.released_at, a.release_note,
             l.id AS license_id, l.key_prefix, l.status AS license_status, l.activation_limit,
             l.activated_at, l.expires_at
      FROM license_allocations a
      JOIN licenses l ON l.id = a.license_id
      WHERE a.batch_id = ?
      ORDER BY a.created_at ASC
    `).all(batchId) as Record<string, unknown>[];
  }

  markActivated(licenseId: string, updatedAt = Date.now()): boolean {
    return this.db.prepare(`
      UPDATE license_allocations SET status = 'ACTIVATED', updated_at = ?
      WHERE license_id = ? AND status = 'ALLOCATED'
    `).run(updatedAt, licenseId).changes === 1;
  }

  release(id: string, adminUserId: string, note: string | null, releasedAt = Date.now()): boolean {
    return this.db.prepare(`
      UPDATE license_allocations
      SET status = 'RELEASED', released_by_admin_user_id = ?, released_at = ?, release_note = ?, updated_at = ?
      WHERE id = ? AND status = 'ALLOCATED'
    `).run(adminUserId, releasedAt, note, releasedAt, id).changes === 1;
  }

  summary(): Record<string, number | string>[] {
    const rows = this.db.prepare(`
      SELECT
        CASE
          WHEN b.license_type = 'SUBSCRIPTION' AND b.billing_cycle = 'MONTHLY' THEN 'PRO_MONTHLY'
          WHEN b.license_type = 'SUBSCRIPTION' AND b.billing_cycle = 'YEARLY' THEN 'PRO_YEARLY'
          ELSE 'PRO_LIFETIME'
        END AS product,
        COUNT(DISTINCT l.id) AS generated,
        COUNT(DISTINCT a.id) AS allocated_total,
        SUM(CASE WHEN a.status = 'ACTIVATED' THEN 1 ELSE 0 END) AS activated,
        SUM(CASE WHEN a.status = 'ALLOCATED' AND l.status = 'INACTIVE' THEN 1 ELSE 0 END) AS remaining_reserved,
        SUM(CASE WHEN a.status = 'RELEASED' THEN 1 ELSE 0 END) AS released,
        SUM(CASE WHEN l.status = 'REVOKED' THEN 1 ELSE 0 END) AS revoked
      FROM license_batches b
      JOIN licenses l ON l.generation_batch_id = b.id
      LEFT JOIN license_allocations a ON a.license_id = l.id
      GROUP BY product
    `).all() as Record<string, number | string>[];
    const byProduct = new Map(rows.map(row => [String(row.product), row]));
    return ["PRO_MONTHLY", "PRO_YEARLY", "PRO_LIFETIME"].map(product => byProduct.get(product) || {
      product, generated: 0, allocated_total: 0, activated: 0, remaining_reserved: 0, released: 0, revoked: 0,
    });
  }

  inventory(filters: {
    product?: string; allocation_status?: string; license_status?: string; channel_id?: string;
    batch_id?: string; search?: string; limit?: number; offset?: number;
  } = {}) {
    const where: string[] = ["l.generation_batch_id IS NOT NULL"];
    const params: unknown[] = [];
    if (filters.product === "PRO_MONTHLY") where.push("b.license_type = 'SUBSCRIPTION' AND b.billing_cycle = 'MONTHLY'");
    if (filters.product === "PRO_YEARLY") where.push("b.license_type = 'SUBSCRIPTION' AND b.billing_cycle = 'YEARLY'");
    if (filters.product === "PRO_LIFETIME") where.push("b.license_type = 'LIFETIME'");
    if (filters.allocation_status) { where.push("a.status = ?"); params.push(filters.allocation_status); }
    if (filters.license_status) { where.push("l.status = ?"); params.push(filters.license_status); }
    if (filters.channel_id) { where.push("a.sales_channel_id = ?"); params.push(filters.channel_id); }
    if (filters.batch_id) { where.push("b.id = ?"); params.push(filters.batch_id); }
    if (filters.search) {
      where.push("(l.id LIKE ? OR l.key_prefix LIKE ? OR l.license_key LIKE ? OR b.id LIKE ?)");
      const term = `%${filters.search.trim()}%`;
      params.push(term, term, term, term);
    }
    const whereSql = `WHERE ${where.join(" AND ")}`;
    const total = (this.db.prepare(`
      SELECT COUNT(*) AS total FROM licenses l
      JOIN license_batches b ON b.id = l.generation_batch_id
      LEFT JOIN license_allocations a ON a.license_id = l.id
      ${whereSql}
    `).get(...params) as { total: number }).total;
    const licenses = this.db.prepare(`
      SELECT l.id AS license_id, l.key_prefix, l.license_key, l.license_type, l.billing_cycle, l.status AS license_status,
             l.activation_limit, l.activated_devices, l.activated_at, l.expires_at, l.created_at,
             b.id AS batch_id, a.id AS allocation_id, a.status AS allocation_status, a.allocated_at,
             a.released_at, a.release_note, c.id AS channel_id, c.code AS channel_code, c.display_name AS channel_name
      FROM licenses l
      JOIN license_batches b ON b.id = l.generation_batch_id
      LEFT JOIN license_allocations a ON a.license_id = l.id
      LEFT JOIN sales_channels c ON c.id = a.sales_channel_id
      ${whereSql}
      ORDER BY l.created_at DESC
      LIMIT ? OFFSET ?
    `).all(...params, filters.limit ?? 50, filters.offset ?? 0) as Record<string, unknown>[];
    return { licenses, total };
  }
}
