import { v4 as uuidv4 } from "uuid";
import { AppError } from "../middleware/errorHandler.js";
import { validateBugCreate, validateBugList, validateBugPatch, type BugStatus } from "./bugReportValidation.js";

export type BugReport = ReturnType<typeof validateBugCreate> & { id: string; user_id: string | null; device_id: string | null; status: BugStatus; admin_notes: string | null; created_at: number; updated_at: number };
export type BugListItem = Pick<BugReport, "id" | "category" | "title" | "status" | "app_version" | "platform" | "created_at" | "updated_at">;
export type BugListQuery = ReturnType<typeof validateBugList>;
export type BugPatch = ReturnType<typeof validateBugPatch>;
type Awaitable<T> = T | Promise<T>;
export interface BugReportStore {
  create(report: BugReport): Awaitable<BugReport>;
  list(query: BugListQuery): Awaitable<{ reports: BugListItem[]; total: number }>;
  findById(id: string): Awaitable<BugReport | null>;
  adminUpdate(id: string, patch: BugPatch, actorId: string): Awaitable<BugReport | null>;
}
export const BUG_LIST_COLUMNS = "id, category, title, status, app_version, platform, created_at, updated_at";
export function bugAuditChanges(before: BugReport, patch: BugPatch, actorId: string) {
  const base = { admin_user_id: actorId, target_type: "BUG_REPORT", target_id: before.id };
  const events = [];
  if (patch.status !== undefined && patch.status !== before.status) events.push({ ...base, action: "BUG_REPORT_STATUS_CHANGED", metadata: { old_status: before.status, new_status: patch.status } });
  if (patch.admin_notes !== undefined && patch.admin_notes !== before.admin_notes) events.push({ ...base, action: "BUG_REPORT_ADMIN_NOTES_UPDATED", metadata: { changed: true } });
  return events;
}
export class BugReportService {
  constructor(private store: BugReportStore, private devices: {
    findByUserAndIdentifier(userId: string, identifier: string): Awaitable<{ id: string; user_id: string; status: string } | null>;
  }) {}
  async create(body: unknown, userId: string | null, deviceHint?: string, version?: string) {
    const fields = validateBugCreate(body, userId !== null, version);
    // An owned active registration proves association only, not physical device attestation.
    let device_id: string | null = null;
    if (userId && deviceHint && /^[A-Za-z0-9_-]{1,128}$/.test(deviceHint)) {
      const device = await this.devices.findByUserAndIdentifier(userId, deviceHint);
      if (device?.user_id === userId && device.status === "ACTIVE") device_id = device.id;
    }
    const now = Date.now();
    const report = await this.store.create({ ...fields, id: `bug_${uuidv4().replace(/-/g, "").slice(0, 16)}`, user_id: userId, device_id, status: "NEW", admin_notes: null, created_at: now, updated_at: now });
    return { id: report.id, status: report.status, created_at: report.created_at };
  }
  async list(query: unknown) { return this.store.list(validateBugList(query)); }
  private id(value: string) {
    if (!/^bug_[a-f0-9]{16}$/.test(value)) throw new AppError(404, "BUG_REPORT_NOT_FOUND", "Bug report not found.");
    return value;
  }
  private detailDto(report: BugReport | null) {
    if (!report) throw new AppError(404, "BUG_REPORT_NOT_FOUND", "Bug report not found.");
    const { diagnostic_data, ...fields } = report;
    return { ...fields, diagnostics: diagnostic_data === null ? null : JSON.parse(diagnostic_data) };
  }
  async detail(id: string) { return this.detailDto(await this.store.findById(this.id(id))); }
  async update(id: string, value: unknown, actorId: string) { return this.detailDto(await this.store.adminUpdate(this.id(id), validateBugPatch(value), actorId)); }
}
