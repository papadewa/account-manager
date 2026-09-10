import { PostgresDatabase, fromTimestamp, toTimestamp } from "../postgres.js";
import { PostgresAuditRepository } from "./auditRepository.js";
import { BUG_LIST_COLUMNS, bugAuditChanges, type BugReport, type BugReportStore, type BugListQuery, type BugListItem, type BugPatch } from "../../services/bugReportService.js";

const timestamps = (row: Record<string, any>) => ({ ...row, created_at: fromTimestamp(row.created_at), updated_at: fromTimestamp(row.updated_at) });
export class PostgresBugReportRepository implements BugReportStore {
  constructor(private db: PostgresDatabase, private audit = new PostgresAuditRepository(db)) {}
  async create(report: BugReport): Promise<BugReport> {
    const result = await this.db.query(`INSERT INTO bug_reports (id,user_id,device_id,category,title,description,contact_email,app_version,platform,os_info,diagnostic_data,status,admin_notes,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'NEW',NULL,$12,$13) RETURNING *`,
    [report.id,report.user_id,report.device_id,report.category,report.title,report.description,report.contact_email,report.app_version,report.platform,report.os_info,report.diagnostic_data,toTimestamp(report.created_at),toTimestamp(report.updated_at)]);
    return timestamps(result.rows[0]) as BugReport;
  }
  async findById(id: string): Promise<BugReport | null> {
    const result = await this.db.query("SELECT * FROM bug_reports WHERE id = $1", [id]);
    return result.rows[0] ? timestamps(result.rows[0]) as BugReport : null;
  }
  async list({ status, limit, offset }: BugListQuery) {
    const args: unknown[] = status ? [status] : [];
    const where = status ? "WHERE status = $1" : "";
    const reports = await this.db.query(`SELECT ${BUG_LIST_COLUMNS} FROM bug_reports ${where} ORDER BY created_at DESC, id DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`, [...args, limit, offset]);
    const count = await this.db.query(`SELECT COUNT(*) AS total FROM bug_reports ${where}`, args);
    return { reports: reports.rows.map(row => timestamps(row) as BugListItem), total: Number(count.rows[0].total) };
  }
  async adminUpdate(id: string, patch: BugPatch, actorId: string): Promise<BugReport | null> {
    return this.db.transaction(async tx => {
      const result = await tx.query("SELECT * FROM bug_reports WHERE id = $1 FOR UPDATE", [id]);
      if (!result.rows[0]) return null;
      const before = timestamps(result.rows[0]) as BugReport;
      const events = bugAuditChanges(before, patch, actorId);
      if (!events.length) return before;
      const updated = await tx.query("UPDATE bug_reports SET status = $1, admin_notes = $2, updated_at = $3 WHERE id = $4 RETURNING *", [patch.status ?? before.status, patch.admin_notes === undefined ? before.admin_notes : patch.admin_notes, toTimestamp(Date.now()), id]);
      for (const event of events) await this.audit.log(event, tx);
      return timestamps(updated.rows[0]) as BugReport;
    });
  }
}
