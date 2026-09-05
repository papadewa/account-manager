import Database from "better-sqlite3";
import { v4 as uuidv4 } from "uuid";
import { CommerceSettingsEntity, PromotionEntity, OrderMode, DiscountType, PromotionStatus, FounderSettingsDto } from "../../../../shared/api-types.js";

export class CommerceRepository {
  constructor(private db: Database.Database) {}

  getFounderSettings(): FounderSettingsDto {
    this.getSettings();
    const row = this.db.prepare("SELECT founder_enabled, founder_purchase_limit, founder_purchase_count, founder_started_at, founder_closed_at, founder_last_reconciled_at, founder_revision FROM commerce_settings WHERE id = 'default_settings'").get() as any;
    const open = Boolean(row.founder_enabled) && row.founder_purchase_count < row.founder_purchase_limit && row.founder_closed_at === null;
    return {
      founder_enabled: open,
      founder_purchase_limit: row.founder_purchase_limit,
      founder_purchase_count: row.founder_purchase_count,
      founder_started_at: row.founder_started_at,
      founder_closed_at: row.founder_closed_at,
      last_reconciled_at: row.founder_last_reconciled_at,
      revision: row.founder_revision,
      count_source: "MANUAL_RECONCILIATION",
      status: open ? "OPEN" : "CLOSED",
    };
  }

  getSettings(): CommerceSettingsEntity {
    const row = this.db.prepare("SELECT * FROM commerce_settings WHERE id = 'default_settings'").get() as any;
    if (!row) {
      const now = Date.now();
      const defaultSettings: CommerceSettingsEntity = {
        id: "default_settings",
        order_mode: "MANUAL",
        is_ordering_open: true,
        scheduled_open_time: "09:00",
        scheduled_close_time: "21:00",
        timezone: "Asia/Jakarta",
        closed_message: "Pemesanan ditutup sementara.",
        updated_at: now,
      };
      this.db.prepare(`
        INSERT OR REPLACE INTO commerce_settings (id, order_mode, is_ordering_open, scheduled_open_time, scheduled_close_time, timezone, closed_message, updated_at)
        VALUES (@id, @order_mode, @is_ordering_open, @scheduled_open_time, @scheduled_close_time, @timezone, @closed_message, @updated_at)
      `).run({
        ...defaultSettings,
        is_ordering_open: defaultSettings.is_ordering_open ? 1 : 0,
      });
      return defaultSettings;
    }

    return {
      id: row.id,
      order_mode: row.order_mode as OrderMode,
      is_ordering_open: Boolean(row.is_ordering_open),
      scheduled_open_time: row.scheduled_open_time,
      scheduled_close_time: row.scheduled_close_time,
      timezone: row.timezone,
      closed_message: row.closed_message,
      updated_at: row.updated_at,
    };
  }

  updateSettings(data: Partial<CommerceSettingsEntity>): CommerceSettingsEntity {
    const current = this.getSettings();
    const updated: CommerceSettingsEntity = {
      ...current,
      ...data,
      updated_at: Date.now(),
    };

    this.db.prepare(`
      UPDATE commerce_settings
      SET order_mode = @order_mode,
          is_ordering_open = @is_ordering_open,
          scheduled_open_time = @scheduled_open_time,
          scheduled_close_time = @scheduled_close_time,
          timezone = @timezone,
          closed_message = @closed_message,
          updated_at = @updated_at
      WHERE id = 'default_settings'
    `).run({
      order_mode: updated.order_mode,
      is_ordering_open: updated.is_ordering_open ? 1 : 0,
      scheduled_open_time: updated.scheduled_open_time,
      scheduled_close_time: updated.scheduled_close_time,
      timezone: updated.timezone,
      closed_message: updated.closed_message,
      updated_at: updated.updated_at,
    });

    return updated;
  }

  listPromotions(filters: { status?: string } = {}): PromotionEntity[] {
    let whereClause = "";
    let params: any[] = [];
    if (filters.status) {
      whereClause = "WHERE status = ?";
      params.push(filters.status);
    }
    const rows = this.db.prepare(`SELECT * FROM promotions ${whereClause} ORDER BY created_at DESC`).all(...params) as any[];
    return rows.map(r => ({
      id: r.id,
      code: r.code,
      description: r.description,
      discount_type: r.discount_type as DiscountType,
      discount_value: r.discount_value,
      applicable_plans: r.applicable_plans,
      status: r.status as PromotionStatus,
      start_at: r.start_at,
      end_at: r.end_at,
      usage_limit: r.usage_limit,
      per_user_limit: r.per_user_limit,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
  }

  findPromotionById(id: string): PromotionEntity | null {
    const row = this.db.prepare("SELECT * FROM promotions WHERE id = ?").get(id) as any;
    if (!row) return null;
    return {
      id: row.id,
      code: row.code,
      description: row.description,
      discount_type: row.discount_type as DiscountType,
      discount_value: row.discount_value,
      applicable_plans: row.applicable_plans,
      status: row.status as PromotionStatus,
      start_at: row.start_at,
      end_at: row.end_at,
      usage_limit: row.usage_limit,
      per_user_limit: row.per_user_limit,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  findPromotionByCode(code: string): PromotionEntity | null {
    const row = this.db.prepare("SELECT * FROM promotions WHERE code = ? COLLATE NOCASE").get(code.trim().toUpperCase()) as any;
    if (!row) return null;
    return {
      id: row.id,
      code: row.code,
      description: row.description,
      discount_type: row.discount_type as DiscountType,
      discount_value: row.discount_value,
      applicable_plans: row.applicable_plans,
      status: row.status as PromotionStatus,
      start_at: row.start_at,
      end_at: row.end_at,
      usage_limit: row.usage_limit,
      per_user_limit: row.per_user_limit,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  createPromotion(data: {
    code: string;
    description?: string | null;
    discount_type: DiscountType;
    discount_value: number;
    applicable_plans?: string;
    status?: PromotionStatus;
    start_at?: number | null;
    end_at?: number | null;
    usage_limit?: number | null;
    per_user_limit?: number | null;
  }): PromotionEntity {
    const now = Date.now();
    const id = `prm_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
    const entity: PromotionEntity = {
      id,
      code: data.code.trim().toUpperCase(),
      description: data.description || null,
      discount_type: data.discount_type,
      discount_value: data.discount_value,
      applicable_plans: data.applicable_plans || "ALL",
      status: data.status || "ACTIVE",
      start_at: data.start_at ?? null,
      end_at: data.end_at ?? null,
      usage_limit: data.usage_limit ?? null,
      per_user_limit: data.per_user_limit ?? null,
      created_at: now,
      updated_at: now,
    };

    this.db.prepare(`
      INSERT INTO promotions (id, code, description, discount_type, discount_value, applicable_plans, status, start_at, end_at, usage_limit, per_user_limit, created_at, updated_at)
      VALUES (@id, @code, @description, @discount_type, @discount_value, @applicable_plans, @status, @start_at, @end_at, @usage_limit, @per_user_limit, @created_at, @updated_at)
    `).run(entity);

    return entity;
  }

  updatePromotion(id: string, data: Partial<PromotionEntity>): PromotionEntity | null {
    const current = this.findPromotionById(id);
    if (!current) return null;

    const updated: PromotionEntity = {
      ...current,
      ...data,
      code: data.code ? data.code.trim().toUpperCase() : current.code,
      updated_at: Date.now(),
    };

    this.db.prepare(`
      UPDATE promotions
      SET code = @code,
          description = @description,
          discount_type = @discount_type,
          discount_value = @discount_value,
          applicable_plans = @applicable_plans,
          status = @status,
          start_at = @start_at,
          end_at = @end_at,
          usage_limit = @usage_limit,
          per_user_limit = @per_user_limit,
          updated_at = @updated_at
      WHERE id = @id
    `).run(updated);

    return updated;
  }

  togglePromotionStatus(id: string, status: PromotionStatus): PromotionEntity | null {
    return this.updatePromotion(id, { status });
  }
}
