import Database from "better-sqlite3";
import { PlanEntity, PlanCode } from "../../../../shared/api-types.js";

export class PlanRepository {
  constructor(private db: Database.Database) {}

  create(plan: Omit<PlanEntity, "created_at" | "updated_at">): PlanEntity {
    const now = Date.now();
    const entity: PlanEntity = {
      ...plan,
      max_presets: plan.max_presets ?? 1,
      created_at: now,
      updated_at: now,
    };

    const stmt = this.db.prepare(`
      INSERT INTO plans (id, name, code, description, max_devices, max_groups, max_accounts, max_presets, status, created_at, updated_at)
      VALUES (@id, @name, @code, @description, @max_devices, @max_groups, @max_accounts, @max_presets, @status, @created_at, @updated_at)
    `);

    stmt.run(entity);
    return entity;
  }

  findById(id: string): PlanEntity | null {
    const stmt = this.db.prepare("SELECT * FROM plans WHERE id = ?");
    const row = stmt.get(id) as PlanEntity | undefined;
    return row || null;
  }

  findByCode(code: PlanCode): PlanEntity | null {
    const stmt = this.db.prepare("SELECT * FROM plans WHERE code = ? COLLATE NOCASE");
    const row = stmt.get(code.toUpperCase()) as PlanEntity | undefined;
    return row || null;
  }

  listActive(): PlanEntity[] {
    const stmt = this.db.prepare("SELECT * FROM plans WHERE status = 'ACTIVE' ORDER BY max_devices ASC");
    return stmt.all() as PlanEntity[];
  }
}
