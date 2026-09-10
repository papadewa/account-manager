import type Database from "better-sqlite3";
import { AuditRepository } from "./auditRepository.js";
import { BUG_LIST_COLUMNS, bugAuditChanges, type BugReport, type BugReportStore, type BugListQuery, type BugListItem, type BugPatch } from "../services/bugReportService.js";

export class BugReportRepository implements BugReportStore {
  constructor(private db: Database.Database, private audit = new AuditRepository(db)) {}
  create(report: BugReport): BugReport {
    this.db.prepare(`INSERT INTO bug_reports (id,user_id,device_id,category,title,description,contact_email,app_version,platform,os_info,diagnostic_data,status,admin_notes,created_at,updated_at)
      VALUES (@id,@user_id,@device_id,@category,@title,@description,@contact_email,@app_version,@platform,@os_info,@diagnostic_data,'NEW',NULL,@created_at,@updated_at)`).run(report);
    return this.findById(report.id)!;
  }
  findById(id: string): BugReport | null { return this.db.prepare("SELECT * FROM bug_reports WHERE id = ?").get(id) as BugReport ?? null; }
  list({ status, limit, offset }: BugListQuery) {
    const where = status ? "WHERE status = ?" : "";
    const args = status ? [status] : [];
    const reports = this.db.prepare(`SELECT ${BUG_LIST_COLUMNS} FROM bug_reports ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as BugListItem[];
    const { total } = this.db.prepare(`SELECT COUNT(*) AS total FROM bug_reports ${where}`).get(...args) as { total: number };
    return { reports, total };
  }
  adminUpdate(id: string, patch: BugPatch, actorId: string): BugReport | null {
    return this.db.transaction(() => {
      const before = this.findById(id);
      if (!before) return null;
      const events = bugAuditChanges(before, patch, actorId);
      if (!events.length) return before;
      this.db.prepare("UPDATE bug_reports SET status = ?, admin_notes = ?, updated_at = ? WHERE id = ?").run(patch.status ?? before.status, patch.admin_notes === undefined ? before.admin_notes : patch.admin_notes, Date.now(), id);
      for (const event of events) this.audit.log(event);
      return this.findById(id);
    }).immediate();
  }
}
