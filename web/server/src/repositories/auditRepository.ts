import Database from "better-sqlite3";
import { v4 as uuidv4 } from "uuid";
import { AuditLogEntity } from "../../../../shared/api-types.js";
import { redactSensitiveMetadata } from "../security/redact.js";

export class AuditRepository {
  constructor(private db: Database.Database) {}

  /**
   * Sanitizes metadata to strictly strip any secrets, raw keys, tokens, or credentials.
   */
  static sanitizeMetadata(meta: Record<string, any> | null | undefined): Record<string, any> | null {
    if (!meta || typeof meta !== "object") return null;
    return redactSensitiveMetadata(meta) as Record<string, any>;
  }

  /**
   * Logs an immutable, append-only admin audit action.
   */
  log(entry: {
    admin_user_id: string;
    action: string;
    target_type: string;
    target_id?: string | null;
    metadata?: Record<string, any> | null;
  }): AuditLogEntity {
    const now = Date.now();
    const id = `aud_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
    const sanitizedMeta = AuditRepository.sanitizeMetadata(entry.metadata);
    const metaJson = sanitizedMeta ? JSON.stringify(sanitizedMeta) : null;

    const entity: AuditLogEntity = {
      id,
      admin_user_id: entry.admin_user_id,
      action: entry.action,
      target_type: entry.target_type,
      target_id: entry.target_id || null,
      metadata: sanitizedMeta,
      created_at: now,
    };

    const stmt = this.db.prepare(`
      INSERT INTO audit_logs (id, admin_user_id, action, target_type, target_id, metadata, created_at)
      VALUES (@id, @admin_user_id, @action, @target_type, @target_id, @metadata, @created_at)
    `);

    stmt.run({
      id: entity.id,
      admin_user_id: entity.admin_user_id,
      action: entity.action,
      target_type: entity.target_type,
      target_id: entity.target_id,
      metadata: metaJson,
      created_at: entity.created_at,
    });

    return entity;
  }

  list(filters: {
    action?: string;
    admin_user_id?: string;
    limit?: number;
    offset?: number;
  } = {}): { logs: AuditLogEntity[]; total: number } {
    let whereClauses: string[] = [];
    let params: any[] = [];

    if (filters.action) {
      whereClauses.push("a.action = ?");
      params.push(filters.action);
    }
    if (filters.admin_user_id) {
      whereClauses.push("a.admin_user_id = ?");
      params.push(filters.admin_user_id);
    }

    const whereSql = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

    const countStmt = this.db.prepare(`SELECT COUNT(*) as total FROM audit_logs a ${whereSql}`);
    const countResult = countStmt.get(...params) as { total: number };
    const total = countResult ? countResult.total : 0;

    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    const listStmt = this.db.prepare(`
      SELECT a.*, u.email as admin_email
      FROM audit_logs a
      LEFT JOIN users u ON a.admin_user_id = u.id
      ${whereSql}
      ORDER BY a.created_at DESC
      LIMIT ? OFFSET ?
    `);

    const rows = listStmt.all(...params, limit, offset) as any[];
    const logs: AuditLogEntity[] = rows.map(r => ({
      id: r.id,
      admin_user_id: r.admin_user_id,
      admin_email: r.admin_email || undefined,
      action: r.action,
      target_type: r.target_type,
      target_id: r.target_id,
      metadata: r.metadata ? JSON.parse(r.metadata) : null,
      created_at: r.created_at,
    }));

    return { logs, total };
  }
}
