export type {
  SalesChannelStatus,
  AllocationStatus,
  SalesChannelRow,
  LicenseBatchRow,
  LicenseAllocationRow,
} from "../../repositories/licenseInventoryRepository.js";
import type {
  SalesChannelStatus,
  AllocationStatus,
  SalesChannelRow,
  LicenseBatchRow,
  LicenseAllocationRow,
} from "../../repositories/licenseInventoryRepository.js";
import { type SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";

function toSalesChannelRow(row: Record<string, any>): SalesChannelRow {
  return {
    id: row.id,
    code: row.code,
    display_name: row.display_name,
    status: row.status as SalesChannelStatus,
    created_at: fromTimestamp(row.created_at)!,
    updated_at: fromTimestamp(row.updated_at)!,
  };
}

function toLicenseBatchRow(row: Record<string, any>): LicenseBatchRow {
  return {
    id: row.id,
    plan_id: row.plan_id,
    plan_code: row.plan_code || undefined,
    license_type: row.license_type,
    billing_cycle: row.billing_cycle || null,
    quantity: row.quantity,
    activation_limit: row.activation_limit,
    sales_channel_id: row.sales_channel_id,
    channel_code: row.channel_code || undefined,
    channel_name: row.channel_name || undefined,
    created_by_admin_user_id: row.created_by_admin_user_id,
    admin_email: row.admin_email || undefined,
    created_at: fromTimestamp(row.created_at)!,
    completed_at: fromTimestamp(row.completed_at),
  };
}

function toLicenseAllocationRow(row: Record<string, any>): LicenseAllocationRow {
  return {
    id: row.id,
    license_id: row.license_id,
    sales_channel_id: row.sales_channel_id,
    batch_id: row.batch_id,
    status: row.status as AllocationStatus,
    allocated_by_admin_user_id: row.allocated_by_admin_user_id,
    allocated_at: fromTimestamp(row.allocated_at)!,
    released_by_admin_user_id: row.released_by_admin_user_id || null,
    released_at: fromTimestamp(row.released_at),
    release_note: row.release_note || null,
    created_at: fromTimestamp(row.created_at)!,
    updated_at: fromTimestamp(row.updated_at)!,
  };
}

export class PostgresSalesChannelRepository {
  constructor(private readonly db: SqlClient) {}

  async findById(id: string, client: SqlClient = this.db): Promise<SalesChannelRow | null> {
    const res = await client.query("SELECT * FROM sales_channels WHERE id = $1", [id]);
    return res.rows[0] ? toSalesChannelRow(res.rows[0]) : null;
  }

  async findByCode(code: string, client: SqlClient = this.db): Promise<SalesChannelRow | null> {
    const res = await client.query("SELECT * FROM sales_channels WHERE UPPER(code) = UPPER($1)", [code.trim()]);
    return res.rows[0] ? toSalesChannelRow(res.rows[0]) : null;
  }

  async list(client: SqlClient = this.db): Promise<SalesChannelRow[]> {
    const res = await client.query("SELECT * FROM sales_channels ORDER BY display_name ASC, id ASC");
    return res.rows.map(toSalesChannelRow);
  }

  async updateStatus(id: string, status: SalesChannelStatus, client: SqlClient = this.db): Promise<SalesChannelRow | null> {
    const now = Date.now();
    const res = await client.query(
      "UPDATE sales_channels SET status = $1, updated_at = $2 WHERE id = $3 RETURNING *",
      [status, toTimestamp(now), id]
    );
    return res.rows[0] ? toSalesChannelRow(res.rows[0]) : null;
  }
}

export class PostgresLicenseBatchRepository {
  constructor(private readonly db: SqlClient) {}

  async create(row: Omit<LicenseBatchRow, "plan_code" | "channel_code" | "channel_name" | "admin_email">, client: SqlClient = this.db): Promise<void> {
    await client.query(`
      INSERT INTO license_batches
        (id, plan_id, license_type, billing_cycle, quantity, activation_limit, sales_channel_id,
         created_by_admin_user_id, created_at, completed_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    `, [
      row.id,
      row.plan_id,
      row.license_type,
      row.billing_cycle,
      row.quantity,
      row.activation_limit,
      row.sales_channel_id,
      row.created_by_admin_user_id,
      toTimestamp(row.created_at),
      toTimestamp(row.completed_at),
    ]);
  }

  async complete(id: string, completedAt = Date.now(), client: SqlClient = this.db): Promise<void> {
    await client.query(
      "UPDATE license_batches SET completed_at = $1 WHERE id = $2 AND completed_at IS NULL",
      [toTimestamp(completedAt), id]
    );
  }

  async findById(id: string, client: SqlClient = this.db): Promise<LicenseBatchRow | null> {
    const res = await client.query(`
      SELECT b.*, p.code AS plan_code, c.code AS channel_code, c.display_name AS channel_name,
             u.email AS admin_email
      FROM license_batches b
      JOIN plans p ON p.id = b.plan_id
      JOIN sales_channels c ON c.id = b.sales_channel_id
      JOIN users u ON u.id = b.created_by_admin_user_id
      WHERE b.id = $1
    `, [id]);
    return res.rows[0] ? toLicenseBatchRow(res.rows[0]) : null;
  }

  async list(filters: { channel_id?: string; license_type?: string; billing_cycle?: string; limit?: number; offset?: number } = {}, client: SqlClient = this.db) {
    const where: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (filters.channel_id) { where.push(`b.sales_channel_id = $${paramIndex++}`); params.push(filters.channel_id); }
    if (filters.license_type) { where.push(`b.license_type = $${paramIndex++}`); params.push(filters.license_type); }
    if (filters.billing_cycle) { where.push(`b.billing_cycle = $${paramIndex++}`); params.push(filters.billing_cycle); }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const countRes = await client.query(`SELECT COUNT(*)::integer AS total FROM license_batches b ${whereSql}`, params);
    const total = countRes.rows[0]?.total || 0;

    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    const listParams = [...params, limit, offset];
    const limitOffsetSql = `LIMIT $${paramIndex++} OFFSET $${paramIndex++}`;

    const res = await client.query(`
      SELECT b.*, p.code AS plan_code, c.code AS channel_code, c.display_name AS channel_name,
             u.email AS admin_email
      FROM license_batches b
      JOIN plans p ON p.id = b.plan_id
      JOIN sales_channels c ON c.id = b.sales_channel_id
      JOIN users u ON u.id = b.created_by_admin_user_id
      ${whereSql}
      ORDER BY b.created_at DESC, b.id DESC
      ${limitOffsetSql}
    `, listParams);

    return { batches: res.rows.map(toLicenseBatchRow), total };
  }
}

export class PostgresLicenseAllocationRepository {
  constructor(private readonly db: SqlClient) {}

  async create(row: LicenseAllocationRow, client: SqlClient = this.db): Promise<void> {
    await client.query(`
      INSERT INTO license_allocations
        (id, license_id, sales_channel_id, batch_id, status, allocated_by_admin_user_id, allocated_at,
         released_by_admin_user_id, released_at, release_note, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    `, [
      row.id,
      row.license_id,
      row.sales_channel_id,
      row.batch_id,
      row.status,
      row.allocated_by_admin_user_id,
      toTimestamp(row.allocated_at),
      row.released_by_admin_user_id || null,
      toTimestamp(row.released_at),
      row.release_note || null,
      toTimestamp(row.created_at),
      toTimestamp(row.updated_at),
    ]);
  }

  async findById(id: string, client: SqlClient = this.db): Promise<LicenseAllocationRow | null> {
    const res = await client.query("SELECT * FROM license_allocations WHERE id = $1", [id]);
    return res.rows[0] ? toLicenseAllocationRow(res.rows[0]) : null;
  }

  async findByLicenseId(licenseId: string, client: SqlClient = this.db): Promise<LicenseAllocationRow | null> {
    const res = await client.query("SELECT * FROM license_allocations WHERE license_id = $1", [licenseId]);
    return res.rows[0] ? toLicenseAllocationRow(res.rows[0]) : null;
  }

  async findByLicenseIdForUpdate(licenseId: string, client: SqlClient): Promise<LicenseAllocationRow | null> {
    const res = await client.query("SELECT * FROM license_allocations WHERE license_id = $1 FOR UPDATE", [licenseId]);
    return res.rows[0] ? toLicenseAllocationRow(res.rows[0]) : null;
  }

  async listByBatch(batchId: string, client: SqlClient = this.db): Promise<Record<string, unknown>[]> {
    const res = await client.query(`
      SELECT a.id AS allocation_id, a.status AS allocation_status, a.allocated_at, a.released_at, a.release_note,
             l.id AS license_id, l.key_prefix, l.status AS license_status, l.activation_limit,
             l.activated_at, l.expires_at
      FROM license_allocations a
      JOIN licenses l ON l.id = a.license_id
      WHERE a.batch_id = $1
      ORDER BY a.created_at ASC, a.id ASC
    `, [batchId]);
    return res.rows.map(r => ({
      allocation_id: r.allocation_id,
      allocation_status: r.allocation_status,
      allocated_at: fromTimestamp(r.allocated_at)!,
      released_at: fromTimestamp(r.released_at),
      release_note: r.release_note || null,
      license_id: r.license_id,
      key_prefix: r.key_prefix,
      license_status: r.license_status,
      activation_limit: r.activation_limit,
      activated_at: fromTimestamp(r.activated_at),
      expires_at: fromTimestamp(r.expires_at),
    }));
  }

  async markActivated(licenseId: string, updatedAtOrClient: number | SqlClient = Date.now(), client?: SqlClient): Promise<boolean> {
    const updatedAt = typeof updatedAtOrClient === "number" ? updatedAtOrClient : Date.now();
    const dbClient = typeof updatedAtOrClient === "object" ? updatedAtOrClient : (client || this.db);
    const res = await dbClient.query(`
      UPDATE license_allocations SET status = 'ACTIVATED', updated_at = $1
      WHERE license_id = $2 AND status = 'ALLOCATED'
    `, [toTimestamp(updatedAt), licenseId]);
    return (res.rowCount ?? 0) === 1;
  }

  async release(id: string, adminUserId: string, note: string | null, releasedAtOrClient: number | SqlClient = Date.now(), client?: SqlClient): Promise<boolean> {
    const releasedAt = typeof releasedAtOrClient === "number" ? releasedAtOrClient : Date.now();
    const dbClient = typeof releasedAtOrClient === "object" ? releasedAtOrClient : (client || this.db);
    const res = await dbClient.query(`
      UPDATE license_allocations
      SET status = 'RELEASED', released_by_admin_user_id = $1, released_at = $2, release_note = $3, updated_at = $2
      WHERE id = $4 AND status = 'ALLOCATED'
    `, [adminUserId, toTimestamp(releasedAt), note, id]);
    return (res.rowCount ?? 0) === 1;
  }

  async summary(client: SqlClient = this.db): Promise<Record<string, number | string>[]> {
    const res = await client.query(`
      SELECT
        CASE
          WHEN b.license_type = 'SUBSCRIPTION' AND b.billing_cycle = 'MONTHLY' THEN 'PRO_MONTHLY'
          WHEN b.license_type = 'SUBSCRIPTION' AND b.billing_cycle = 'YEARLY' THEN 'PRO_YEARLY'
          ELSE 'PRO_LIFETIME'
        END AS product,
        COUNT(DISTINCT l.id)::integer AS generated,
        COUNT(DISTINCT a.id)::integer AS allocated_total,
        SUM(CASE WHEN a.status = 'ACTIVATED' THEN 1 ELSE 0 END)::integer AS activated,
        SUM(CASE WHEN a.status = 'ALLOCATED' AND l.status = 'INACTIVE' THEN 1 ELSE 0 END)::integer AS remaining_reserved,
        SUM(CASE WHEN a.status = 'RELEASED' THEN 1 ELSE 0 END)::integer AS released,
        SUM(CASE WHEN l.status = 'REVOKED' THEN 1 ELSE 0 END)::integer AS revoked
      FROM license_batches b
      JOIN licenses l ON l.generation_batch_id = b.id
      LEFT JOIN license_allocations a ON a.license_id = l.id
      GROUP BY product
    `);
    const rows = res.rows as Record<string, number | string>[];
    const byProduct = new Map(rows.map(row => [String(row.product), row]));
    return ["PRO_MONTHLY", "PRO_YEARLY", "PRO_LIFETIME"].map(product => byProduct.get(product) || {
      product, generated: 0, allocated_total: 0, activated: 0, remaining_reserved: 0, released: 0, revoked: 0,
    });
  }

  async inventory(filters: {
    product?: string; allocation_status?: string; license_status?: string; channel_id?: string;
    batch_id?: string; search?: string; limit?: number; offset?: number;
  } = {}, client: SqlClient = this.db) {
    const where: string[] = ["l.generation_batch_id IS NOT NULL"];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (filters.product === "PRO_MONTHLY") where.push("b.license_type = 'SUBSCRIPTION' AND b.billing_cycle = 'MONTHLY'");
    if (filters.product === "PRO_YEARLY") where.push("b.license_type = 'SUBSCRIPTION' AND b.billing_cycle = 'YEARLY'");
    if (filters.product === "PRO_LIFETIME") where.push("b.license_type = 'LIFETIME'");
    if (filters.allocation_status) { where.push(`a.status = $${paramIndex++}`); params.push(filters.allocation_status); }
    if (filters.license_status) { where.push(`l.status = $${paramIndex++}`); params.push(filters.license_status); }
    if (filters.channel_id) { where.push(`a.sales_channel_id = $${paramIndex++}`); params.push(filters.channel_id); }
    if (filters.batch_id) { where.push(`b.id = $${paramIndex++}`); params.push(filters.batch_id); }
    if (filters.search) {
      where.push(`(l.id ILIKE $${paramIndex} OR l.key_prefix ILIKE $${paramIndex} OR l.license_key ILIKE $${paramIndex} OR b.id ILIKE $${paramIndex})`);
      paramIndex++;
      params.push(`%${filters.search.trim()}%`);
    }
    const whereSql = `WHERE ${where.join(" AND ")}`;

    const countRes = await client.query(`
      SELECT COUNT(*)::integer AS total FROM licenses l
      JOIN license_batches b ON b.id = l.generation_batch_id
      LEFT JOIN license_allocations a ON a.license_id = l.id
      ${whereSql}
    `, params);
    const total = countRes.rows[0]?.total || 0;

    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    const listParams = [...params, limit, offset];
    const limitOffsetSql = `LIMIT $${paramIndex++} OFFSET $${paramIndex++}`;

    const res = await client.query(`
      SELECT l.id AS license_id, l.key_prefix, l.license_key, l.license_type, l.billing_cycle, l.status AS license_status,
             l.activation_limit, l.activated_devices, l.activated_at, l.expires_at, l.created_at,
             b.id AS batch_id, a.id AS allocation_id, a.status AS allocation_status, a.allocated_at,
             a.released_at, a.release_note, c.id AS channel_id, c.code AS channel_code, c.display_name AS channel_name
      FROM licenses l
      JOIN license_batches b ON b.id = l.generation_batch_id
      LEFT JOIN license_allocations a ON a.license_id = l.id
      LEFT JOIN sales_channels c ON c.id = a.sales_channel_id
      ${whereSql}
      ORDER BY l.created_at DESC, l.id DESC
      ${limitOffsetSql}
    `, listParams);

    const licenses = res.rows.map(r => ({
      license_id: r.license_id,
      key_prefix: r.key_prefix,
      license_key: r.license_key || null,
      license_type: r.license_type,
      billing_cycle: r.billing_cycle || null,
      license_status: r.license_status,
      activation_limit: r.activation_limit,
      activated_devices: r.activated_devices,
      activated_at: fromTimestamp(r.activated_at),
      expires_at: fromTimestamp(r.expires_at),
      created_at: fromTimestamp(r.created_at)!,
      batch_id: r.batch_id,
      allocation_id: r.allocation_id,
      allocation_status: r.allocation_status,
      allocated_at: fromTimestamp(r.allocated_at),
      released_at: fromTimestamp(r.released_at),
      release_note: r.release_note || null,
      channel_id: r.channel_id,
      channel_code: r.channel_code,
      channel_name: r.channel_name,
    }));

    return { licenses, total };
  }
}
