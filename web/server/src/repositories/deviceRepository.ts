import Database from "better-sqlite3";
import { DeviceEntity, DeviceStatus } from "../../../../shared/api-types.js";

export class DeviceRepository {
  constructor(private db: Database.Database) {}

  upsert(device: {
    id: string;
    user_id: string;
    license_id?: string | null;
    device_identifier: string;
    device_name: string;
    platform: string;
    architecture: string;
    application_version: string;
  }): DeviceEntity {
    const now = Date.now();
    const existing = this.findByUserAndIdentifier(device.user_id, device.device_identifier);

    if (existing) {
      this.db.prepare(`
        UPDATE devices 
        SET device_name = @device_name,
            platform = @platform,
            architecture = @architecture,
            application_version = @application_version,
            license_id = COALESCE(@license_id, license_id),
            last_seen_at = @last_seen_at,
            status = CASE WHEN status = 'DEACTIVATED' THEN 'ACTIVE' ELSE status END,
            deactivated_at = CASE WHEN status = 'DEACTIVATED' THEN NULL ELSE deactivated_at END
        WHERE id = @id
      `).run({
        id: existing.id,
        device_name: device.device_name,
        platform: device.platform,
        architecture: device.architecture,
        application_version: device.application_version,
        license_id: device.license_id || null,
        last_seen_at: now,
      });

      return {
        ...existing,
        device_name: device.device_name,
        platform: device.platform,
        architecture: device.architecture,
        application_version: device.application_version,
        license_id: device.license_id || existing.license_id,
        last_seen_at: now,
        status: existing.status === "DEACTIVATED" ? "ACTIVE" : existing.status,
        deactivated_at: existing.status === "DEACTIVATED" ? null : existing.deactivated_at,
      };
    }

    const entity: DeviceEntity = {
      id: device.id,
      user_id: device.user_id,
      license_id: device.license_id || null,
      device_identifier: device.device_identifier,
      device_name: device.device_name,
      platform: device.platform,
      architecture: device.architecture,
      application_version: device.application_version,
      first_seen_at: now,
      last_seen_at: now,
      status: "ACTIVE",
      deactivated_at: null,
    };

    this.db.prepare(`
      INSERT INTO devices (id, user_id, license_id, device_identifier, device_name, platform, architecture, application_version, first_seen_at, last_seen_at, status, deactivated_at)
      VALUES (@id, @user_id, @license_id, @device_identifier, @device_name, @platform, @architecture, @application_version, @first_seen_at, @last_seen_at, @status, @deactivated_at)
    `).run(entity);

    return entity;
  }

  /**
   * Authoritative device check-in. Unlike the legacy upsert, license_id is
   * assigned exactly (including NULL) so a released device cannot retain an
   * old license binding when it is checked in again.
   */
  upsertAuthorized(device: {
    id: string;
    user_id: string;
    license_id: string | null;
    device_identifier: string;
    device_name: string;
    platform: string;
    architecture: string;
    application_version: string;
  }): DeviceEntity {
    const now = Date.now();
    const existing = this.findByUserAndIdentifier(device.user_id, device.device_identifier);

    if (existing) {
      this.db.prepare(`
        UPDATE devices
        SET device_name = @device_name,
            platform = @platform,
            architecture = @architecture,
            application_version = @application_version,
            license_id = @license_id,
            last_seen_at = @last_seen_at,
            status = 'ACTIVE',
            deactivated_at = NULL
        WHERE id = @id AND user_id = @user_id
      `).run({
        ...device,
        id: existing.id,
        last_seen_at: now,
      });
      return this.findById(existing.id)!;
    }

    const entity: DeviceEntity = {
      ...device,
      first_seen_at: now,
      last_seen_at: now,
      status: "ACTIVE",
      deactivated_at: null,
    };
    this.db.prepare(`
      INSERT INTO devices (id, user_id, license_id, device_identifier, device_name, platform, architecture, application_version, first_seen_at, last_seen_at, status, deactivated_at)
      VALUES (@id, @user_id, @license_id, @device_identifier, @device_name, @platform, @architecture, @application_version, @first_seen_at, @last_seen_at, @status, @deactivated_at)
    `).run(entity);
    return entity;
  }

  findById(id: string): DeviceEntity | null {
    const stmt = this.db.prepare("SELECT * FROM devices WHERE id = ?");
    const row = stmt.get(id) as DeviceEntity | undefined;
    return row || null;
  }

  findByIdForUser(id: string, userId: string): DeviceEntity | null {
    const row = this.db.prepare("SELECT * FROM devices WHERE id = ? AND user_id = ?").get(id, userId) as DeviceEntity | undefined;
    return row || null;
  }

  findByUserAndIdentifier(userId: string, identifier: string): DeviceEntity | null {
    const stmt = this.db.prepare("SELECT * FROM devices WHERE user_id = ? AND device_identifier = ?");
    const row = stmt.get(userId, identifier) as DeviceEntity | undefined;
    return row || null;
  }

  findByLicenseId(licenseId: string): DeviceEntity[] {
    const stmt = this.db.prepare("SELECT * FROM devices WHERE license_id = ? AND status = 'ACTIVE'");
    return stmt.all(licenseId) as DeviceEntity[];
  }

  countActiveByLicense(licenseId: string): number {
    const row = this.db.prepare(
      "SELECT COUNT(*) AS count FROM devices WHERE license_id = ? AND status = 'ACTIVE'"
    ).get(licenseId) as { count: number };
    return row.count;
  }

  countActiveUnlicensedByUser(userId: string): number {
    const row = this.db.prepare(
      "SELECT COUNT(*) AS count FROM devices WHERE user_id = ? AND license_id IS NULL AND status = 'ACTIVE'"
    ).get(userId) as { count: number };
    return row.count;
  }

  findByUserId(userId: string): DeviceEntity[] {
    const stmt = this.db.prepare("SELECT * FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC");
    return stmt.all(userId) as DeviceEntity[];
  }

  updateStatus(id: string, status: DeviceStatus): void {
    const now = Date.now();
    this.db.prepare("UPDATE devices SET status = ?, last_seen_at = ? WHERE id = ?").run(status, now, id);
  }

  unbindLicense(id: string): void {
    const now = Date.now();
    this.db.prepare("UPDATE devices SET license_id = NULL, last_seen_at = ? WHERE id = ?").run(now, id);
  }

  markReleased(id: string, deactivatedAt: number): void {
    this.db.prepare(`
      UPDATE devices
      SET status = 'DEACTIVATED', license_id = NULL, deactivated_at = ?
      WHERE id = ?
    `).run(deactivatedAt, id);
  }

  listAll(filters: {
    search?: string;
    status?: string;
    limit?: number;
    offset?: number;
  } = {}): { devices: (DeviceEntity & { user_email?: string; user_name?: string; plan_code?: string })[]; total: number } {
    let whereClauses: string[] = [];
    let params: any[] = [];

    if (filters.status) {
      whereClauses.push("d.status = ?");
      params.push(filters.status);
    }
    if (filters.search) {
      whereClauses.push("(d.device_name LIKE ? OR d.device_identifier LIKE ? OR u.email LIKE ?)");
      const term = `%${filters.search.trim()}%`;
      params.push(term, term, term);
    }

    const whereSql = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

    const countStmt = this.db.prepare(`
      SELECT COUNT(*) as total
      FROM devices d
      LEFT JOIN users u ON d.user_id = u.id
      ${whereSql}
    `);
    const countResult = countStmt.get(...params) as { total: number };
    const total = countResult ? countResult.total : 0;

    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    const listStmt = this.db.prepare(`
      SELECT d.*, u.email as user_email, u.display_name as user_name, p.code as plan_code
      FROM devices d
      LEFT JOIN users u ON d.user_id = u.id
      LEFT JOIN licenses l ON d.license_id = l.id
      LEFT JOIN plans p ON l.plan_id = p.id
      ${whereSql}
      ORDER BY d.last_seen_at DESC
      LIMIT ? OFFSET ?
    `);

    const rows = listStmt.all(...params, limit, offset) as any[];
    return { devices: rows, total };
  }
}
