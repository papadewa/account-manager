import { SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";
import { AuditLogEntity } from "../../../../../shared/api-types.js";
import { v4 as uuidv4 } from "uuid";
import { redactSensitiveMetadata } from "../../security/redact.js";

export class PostgresAuditRepository {
  constructor(private db: SqlClient) {}

  static sanitizeMetadata(meta: Record<string, any> | null | undefined): Record<string, any> | null {
    if (!meta || typeof meta !== "object") return null;
    return redactSensitiveMetadata(meta) as Record<string, any>;
  }

  async log(
    entry: {
      admin_user_id: string;
      action: string;
      target_type: string;
      target_id?: string | null;
      metadata?: Record<string, any> | null;
    },
    client?: SqlClient
  ): Promise<AuditLogEntity> {
    const dbClient = client || this.db;
    const now = Date.now();
    const id = `aud_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
    const sanitizedMeta = PostgresAuditRepository.sanitizeMetadata(entry.metadata);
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

    await dbClient.query(
      `INSERT INTO audit_logs (id, admin_user_id, action, target_type, target_id, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        entity.id,
        entity.admin_user_id,
        entity.action,
        entity.target_type,
        entity.target_id,
        metaJson,
        toTimestamp(entity.created_at)
      ]
    );

    return entity;
  }

  async list(filters: {
    action?: string;
    admin_user_id?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ logs: AuditLogEntity[]; total: number }> {
    const whereClauses: string[] = [];
    const params: any[] = [];
    let idx = 1;

    if (filters.action) {
      whereClauses.push(`a.action = $${idx++}`);
      params.push(filters.action);
    }
    if (filters.admin_user_id) {
      whereClauses.push(`a.admin_user_id = $${idx++}`);
      params.push(filters.admin_user_id);
    }

    const whereSql = whereClauses.length > 0 ? "WHERE " + whereClauses.join(" AND ") : "";

    const countRes = await this.db.query(
      `SELECT COUNT(*) as total FROM audit_logs a ${whereSql}`,
      params
    );
    const total = countRes.rows[0] ? parseInt(countRes.rows[0].total as string, 10) : 0;

    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    const listParams = [...params, limit, offset];
    const listRes = await this.db.query(
      `SELECT a.*, u.email as admin_email
       FROM audit_logs a
       LEFT JOIN users u ON a.admin_user_id = u.id
       ${whereSql}
       ORDER BY a.created_at DESC
       LIMIT $${idx++} OFFSET $${idx++}`,
      listParams
    );

    const logs: AuditLogEntity[] = listRes.rows.map(r => ({
      id: r.id as string,
      admin_user_id: r.admin_user_id as string,
      admin_email: (r.admin_email as string) || undefined,
      action: r.action as string,
      target_type: r.target_type as string,
      target_id: (r.target_id as string) || null,
      metadata: r.metadata ? JSON.parse(r.metadata as string) : null,
      created_at: fromTimestamp(r.created_at as Date) || Date.now(),
    }));

    return { logs, total };
  }
}
