import type { DeviceEntity, DeviceStatus } from "../../../../../shared/api-types.js";
import { type SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";

function toDeviceEntity(row: Record<string, any>): DeviceEntity {
  return {
    id: row.id,
    user_id: row.user_id,
    license_id: row.license_id,
    device_identifier: row.device_identifier,
    device_name: row.device_name,
    platform: row.platform,
    architecture: row.architecture,
    application_version: row.application_version,
    first_seen_at: fromTimestamp(row.first_seen_at)!,
    last_seen_at: fromTimestamp(row.last_seen_at)!,
    status: row.status as DeviceStatus,
    deactivated_at: fromTimestamp(row.deactivated_at),
  };
}

export class PostgresDeviceRepository {
  constructor(private readonly db: SqlClient) {}

  async upsert(device: {
    id: string;
    user_id: string;
    license_id?: string | null;
    device_identifier: string;
    device_name: string;
    platform: string;
    architecture: string;
    application_version: string;
  }, client: SqlClient = this.db): Promise<DeviceEntity> {
    const now = Date.now();
    const existing = await this.findByUserAndIdentifier(device.user_id, device.device_identifier, client);

    if (existing) {
      const res = await client.query(`
        UPDATE devices 
        SET device_name = $1,
            platform = $2,
            architecture = $3,
            application_version = $4,
            license_id = COALESCE($5, license_id),
            last_seen_at = $6,
            status = CASE WHEN status = 'DEACTIVATED' THEN 'ACTIVE' ELSE status END,
            deactivated_at = CASE WHEN status = 'DEACTIVATED' THEN NULL ELSE deactivated_at END
        WHERE id = $7
        RETURNING *
      `, [
        device.device_name,
        device.platform,
        device.architecture,
        device.application_version,
        device.license_id || null,
        toTimestamp(now),
        existing.id,
      ]);
      return toDeviceEntity(res.rows[0]);
    }

    const res = await client.query(`
      INSERT INTO devices (
        id, user_id, license_id, device_identifier, device_name,
        platform, architecture, application_version, first_seen_at, last_seen_at,
        status, deactivated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *
    `, [
      device.id,
      device.user_id,
      device.license_id || null,
      device.device_identifier,
      device.device_name,
      device.platform,
      device.architecture,
      device.application_version,
      toTimestamp(now),
      toTimestamp(now),
      "ACTIVE",
      null,
    ]);

    return toDeviceEntity(res.rows[0]);
  }

  async upsertAuthorized(device: {
    id: string;
    user_id: string;
    license_id: string | null;
    device_identifier: string;
    device_name: string;
    platform: string;
    architecture: string;
    application_version: string;
  }, client: SqlClient = this.db): Promise<DeviceEntity> {
    const now = Date.now();
    const existing = await this.findByUserAndIdentifier(device.user_id, device.device_identifier, client);

    if (existing) {
      const res = await client.query(`
        UPDATE devices
        SET device_name = $1,
            platform = $2,
            architecture = $3,
            application_version = $4,
            license_id = $5,
            last_seen_at = $6,
            status = 'ACTIVE',
            deactivated_at = NULL
        WHERE id = $7 AND user_id = $8
        RETURNING *
      `, [
        device.device_name,
        device.platform,
        device.architecture,
        device.application_version,
        device.license_id,
        toTimestamp(now),
        existing.id,
        device.user_id,
      ]);
      return toDeviceEntity(res.rows[0]);
    }

    const res = await client.query(`
      INSERT INTO devices (
        id, user_id, license_id, device_identifier, device_name,
        platform, architecture, application_version, first_seen_at, last_seen_at,
        status, deactivated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *
    `, [
      device.id,
      device.user_id,
      device.license_id,
      device.device_identifier,
      device.device_name,
      device.platform,
      device.architecture,
      device.application_version,
      toTimestamp(now),
      toTimestamp(now),
      "ACTIVE",
      null,
    ]);

    return toDeviceEntity(res.rows[0]);
  }

  async findById(id: string, client: SqlClient = this.db): Promise<DeviceEntity | null> {
    const res = await client.query("SELECT * FROM devices WHERE id = $1", [id]);
    return res.rows[0] ? toDeviceEntity(res.rows[0]) : null;
  }

  async findByIdForUser(id: string, userId: string, client: SqlClient = this.db): Promise<DeviceEntity | null> {
    const res = await client.query("SELECT * FROM devices WHERE id = $1 AND user_id = $2", [id, userId]);
    return res.rows[0] ? toDeviceEntity(res.rows[0]) : null;
  }

  async findByUserAndIdentifier(userId: string, identifier: string, client: SqlClient = this.db): Promise<DeviceEntity | null> {
    const res = await client.query("SELECT * FROM devices WHERE user_id = $1 AND device_identifier = $2", [userId, identifier]);
    return res.rows[0] ? toDeviceEntity(res.rows[0]) : null;
  }

  async findByUserAndIdentifierForUpdate(userId: string, identifier: string, client: SqlClient): Promise<DeviceEntity | null> {
    const res = await client.query("SELECT * FROM devices WHERE user_id = $1 AND device_identifier = $2 FOR UPDATE", [userId, identifier]);
    return res.rows[0] ? toDeviceEntity(res.rows[0]) : null;
  }

  async findByLicenseId(licenseId: string, client: SqlClient = this.db): Promise<DeviceEntity[]> {
    const res = await client.query("SELECT * FROM devices WHERE license_id = $1 AND status = 'ACTIVE' ORDER BY last_seen_at DESC, id DESC", [licenseId]);
    return res.rows.map(toDeviceEntity);
  }

  async countActiveByLicense(licenseId: string, client: SqlClient = this.db): Promise<number> {
    const res = await client.query(
      "SELECT COUNT(*)::integer AS count FROM devices WHERE license_id = $1 AND status = 'ACTIVE'",
      [licenseId]
    );
    return res.rows[0]?.count || 0;
  }

  async countActiveUnlicensedByUser(userId: string, client: SqlClient = this.db): Promise<number> {
    const res = await client.query(
      "SELECT COUNT(*)::integer AS count FROM devices WHERE user_id = $1 AND license_id IS NULL AND status = 'ACTIVE'",
      [userId]
    );
    return res.rows[0]?.count || 0;
  }

  async findByUserId(userId: string, client: SqlClient = this.db): Promise<DeviceEntity[]> {
    const res = await client.query("SELECT * FROM devices WHERE user_id = $1 ORDER BY last_seen_at DESC, id DESC", [userId]);
    return res.rows.map(toDeviceEntity);
  }

  async updateStatus(id: string, status: DeviceStatus, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query("UPDATE devices SET status = $1, last_seen_at = $2 WHERE id = $3", [status, toTimestamp(now), id]);
  }

  async unbindLicense(id: string, client: SqlClient = this.db): Promise<void> {
    const now = Date.now();
    await client.query("UPDATE devices SET license_id = NULL, last_seen_at = $1 WHERE id = $2", [toTimestamp(now), id]);
  }

  async markReleased(id: string, deactivatedAt: number, client: SqlClient = this.db): Promise<void> {
    await client.query(`
      UPDATE devices
      SET status = 'DEACTIVATED', license_id = NULL, deactivated_at = $1
      WHERE id = $2
    `, [toTimestamp(deactivatedAt), id]);
  }

  async deactivate(id: string, client: SqlClient = this.db): Promise<DeviceEntity | null> {
    const now = Date.now();
    const res = await client.query(`
      UPDATE devices
      SET status = 'DEACTIVATED', license_id = NULL, deactivated_at = $1, last_seen_at = $1
      WHERE id = $2
      RETURNING *
    `, [toTimestamp(now), id]);
    return res.rows[0] ? toDeviceEntity(res.rows[0]) : null;
  }

  async listAll(filters: {
    search?: string;
    status?: string;
    limit?: number;
    offset?: number;
  } = {}, client: SqlClient = this.db): Promise<{ devices: (DeviceEntity & { user_email?: string; user_name?: string; plan_code?: string })[]; total: number }> {
    const whereClauses: string[] = [];
    const params: any[] = [];
    let paramIndex = 1;

    if (filters.status) {
      whereClauses.push(`d.status = $${paramIndex++}`);
      params.push(filters.status);
    }
    if (filters.search) {
      whereClauses.push(`(d.device_name ILIKE $${paramIndex} OR d.device_identifier ILIKE $${paramIndex} OR u.email ILIKE $${paramIndex})`);
      paramIndex++;
      params.push(`%${filters.search.trim()}%`);
    }

    const whereSql = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

    const countRes = await client.query(`
      SELECT COUNT(*)::integer as total
      FROM devices d
      LEFT JOIN users u ON d.user_id = u.id
      ${whereSql}
    `, params);
    const total = countRes.rows[0]?.total || 0;

    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    const listParams = [...params, limit, offset];
    const limitOffsetSql = `LIMIT $${paramIndex++} OFFSET $${paramIndex++}`;

    const listRes = await client.query(`
      SELECT d.*, u.email as user_email, u.display_name as user_name, p.code as plan_code
      FROM devices d
      LEFT JOIN users u ON d.user_id = u.id
      LEFT JOIN licenses l ON d.license_id = l.id
      LEFT JOIN plans p ON l.plan_id = p.id
      ${whereSql}
      ORDER BY d.last_seen_at DESC, d.id DESC
      ${limitOffsetSql}
    `, listParams);

    const devices = listRes.rows.map(r => ({
      ...toDeviceEntity(r),
      user_email: r.user_email || undefined,
      user_name: r.user_name || undefined,
      plan_code: r.plan_code || undefined,
    }));

    return { devices, total };
  }
}
