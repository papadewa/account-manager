import { v4 as uuidv4 } from "uuid";
import type {
  CommerceSettingsEntity,
  PromotionEntity,
  OrderMode,
  DiscountType,
  PromotionStatus,
  FounderSettingsDto,
} from "../../../../../shared/api-types.js";
import { type SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";

function toCommerceSettingsEntity(row: Record<string, any>): CommerceSettingsEntity {
  return {
    id: row.id,
    order_mode: row.order_mode as OrderMode,
    is_ordering_open: Boolean(row.is_ordering_open),
    scheduled_open_time: row.scheduled_open_time,
    scheduled_close_time: row.scheduled_close_time,
    timezone: row.timezone,
    closed_message: row.closed_message,
    updated_at: fromTimestamp(row.updated_at)!,
  };
}

function toFounderSettingsDto(row: Record<string, any>): FounderSettingsDto {
  const open = Boolean(row.founder_enabled) && row.founder_purchase_count < row.founder_purchase_limit && row.founder_closed_at === null;
  return {
    founder_enabled: open,
    founder_purchase_limit: row.founder_purchase_limit,
    founder_purchase_count: row.founder_purchase_count,
    founder_started_at: fromTimestamp(row.founder_started_at),
    founder_closed_at: fromTimestamp(row.founder_closed_at),
    last_reconciled_at: fromTimestamp(row.founder_last_reconciled_at),
    revision: row.founder_revision,
    count_source: "MANUAL_RECONCILIATION",
    status: open ? "OPEN" : "CLOSED",
  };
}

function toPromotionEntity(row: Record<string, any>): PromotionEntity {
  return {
    id: row.id,
    code: row.code,
    description: row.description,
    discount_type: row.discount_type as DiscountType,
    discount_value: Number(row.discount_value),
    applicable_plans: row.applicable_plans,
    status: row.status as PromotionStatus,
    start_at: fromTimestamp(row.start_at),
    end_at: fromTimestamp(row.end_at),
    usage_limit: row.usage_limit,
    per_user_limit: row.per_user_limit,
    created_at: fromTimestamp(row.created_at)!,
    updated_at: fromTimestamp(row.updated_at)!,
  };
}

export class PostgresCommerceRepository {
  constructor(private readonly db: SqlClient) {}

  async getFounderSettings(client: SqlClient = this.db): Promise<FounderSettingsDto> {
    await this.getSettings(client);
    const res = await client.query("SELECT founder_enabled, founder_purchase_limit, founder_purchase_count, founder_started_at, founder_closed_at, founder_last_reconciled_at, founder_revision FROM commerce_settings WHERE id = 'default_settings'");
    return toFounderSettingsDto(res.rows[0]);
  }

  async getFounderSettingsForUpdate(client: SqlClient): Promise<FounderSettingsDto> {
    const res = await client.query("SELECT founder_enabled, founder_purchase_limit, founder_purchase_count, founder_started_at, founder_closed_at, founder_last_reconciled_at, founder_revision FROM commerce_settings WHERE id = 'default_settings' FOR UPDATE");
    return toFounderSettingsDto(res.rows[0]);
  }

  async getSettings(client: SqlClient = this.db): Promise<CommerceSettingsEntity> {
    const res = await client.query("SELECT * FROM commerce_settings WHERE id = 'default_settings'");
    if (res.rowCount === 0) {
      const now = Date.now();
      const insertRes = await client.query(`
        INSERT INTO commerce_settings (
          id, order_mode, is_ordering_open, scheduled_open_time, scheduled_close_time,
          timezone, closed_message, updated_at, founder_enabled, founder_purchase_limit,
          founder_purchase_count, founder_started_at, founder_closed_at, founder_last_reconciled_at, founder_revision
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
        ON CONFLICT (id) DO UPDATE SET updated_at = commerce_settings.updated_at
        RETURNING *
      `, [
        "default_settings",
        "MANUAL",
        true,
        "09:00",
        "21:00",
        "Asia/Jakarta",
        "Pemesanan ditutup sementara.",
        toTimestamp(now),
        true,
        100,
        0,
        toTimestamp(now),
        null,
        null,
        0,
      ]);
      return toCommerceSettingsEntity(insertRes.rows[0]);
    }
    return toCommerceSettingsEntity(res.rows[0]);
  }

  async updateSettings(data: Partial<CommerceSettingsEntity>, client: SqlClient = this.db): Promise<CommerceSettingsEntity> {
    const current = await this.getSettings(client);
    const updated: CommerceSettingsEntity = {
      ...current,
      ...data,
      updated_at: Date.now(),
    };

    const res = await client.query(`
      UPDATE commerce_settings
      SET order_mode = $1,
          is_ordering_open = $2,
          scheduled_open_time = $3,
          scheduled_close_time = $4,
          timezone = $5,
          closed_message = $6,
          updated_at = $7
      WHERE id = 'default_settings'
      RETURNING *
    `, [
      updated.order_mode,
      updated.is_ordering_open,
      updated.scheduled_open_time,
      updated.scheduled_close_time,
      updated.timezone,
      updated.closed_message,
      toTimestamp(updated.updated_at),
    ]);

    return toCommerceSettingsEntity(res.rows[0]);
  }

  async listPromotions(filters: { status?: string } = {}, client: SqlClient = this.db): Promise<PromotionEntity[]> {
    let whereClause = "";
    const params: any[] = [];
    if (filters.status) {
      whereClause = "WHERE status = $1";
      params.push(filters.status);
    }
    const res = await client.query(`SELECT * FROM promotions ${whereClause} ORDER BY created_at DESC, id DESC`, params);
    return res.rows.map(toPromotionEntity);
  }

  async findPromotionById(id: string, client: SqlClient = this.db): Promise<PromotionEntity | null> {
    const res = await client.query("SELECT * FROM promotions WHERE id = $1", [id]);
    return res.rows[0] ? toPromotionEntity(res.rows[0]) : null;
  }

  async findPromotionByCode(code: string, client: SqlClient = this.db): Promise<PromotionEntity | null> {
    const res = await client.query("SELECT * FROM promotions WHERE UPPER(code) = UPPER($1)", [code.trim()]);
    return res.rows[0] ? toPromotionEntity(res.rows[0]) : null;
  }

  async createPromotion(data: {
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
  }, client: SqlClient = this.db): Promise<PromotionEntity> {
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

    const res = await client.query(`
      INSERT INTO promotions (id, code, description, discount_type, discount_value, applicable_plans, status, start_at, end_at, usage_limit, per_user_limit, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *
    `, [
      entity.id,
      entity.code,
      entity.description,
      entity.discount_type,
      entity.discount_value,
      entity.applicable_plans,
      entity.status,
      toTimestamp(entity.start_at),
      toTimestamp(entity.end_at),
      entity.usage_limit,
      entity.per_user_limit,
      toTimestamp(entity.created_at),
      toTimestamp(entity.updated_at),
    ]);

    return toPromotionEntity(res.rows[0]);
  }

  async updatePromotion(id: string, data: Partial<PromotionEntity>, client: SqlClient = this.db): Promise<PromotionEntity | null> {
    const current = await this.findPromotionById(id, client);
    if (!current) return null;

    const updated: PromotionEntity = {
      ...current,
      ...data,
      code: data.code ? data.code.trim().toUpperCase() : current.code,
      updated_at: Date.now(),
    };

    const res = await client.query(`
      UPDATE promotions
      SET code = $1,
          description = $2,
          discount_type = $3,
          discount_value = $4,
          applicable_plans = $5,
          status = $6,
          start_at = $7,
          end_at = $8,
          usage_limit = $9,
          per_user_limit = $10,
          updated_at = $11
      WHERE id = $12
      RETURNING *
    `, [
      updated.code,
      updated.description,
      updated.discount_type,
      updated.discount_value,
      updated.applicable_plans,
      updated.status,
      toTimestamp(updated.start_at),
      toTimestamp(updated.end_at),
      updated.usage_limit,
      updated.per_user_limit,
      toTimestamp(updated.updated_at),
      id,
    ]);

    return toPromotionEntity(res.rows[0]);
  }

  async togglePromotionStatus(id: string, status: PromotionStatus, client: SqlClient = this.db): Promise<PromotionEntity | null> {
    return this.updatePromotion(id, { status }, client);
  }
}
