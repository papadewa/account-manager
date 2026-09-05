import type { PlanEntity, PlanCode } from "../../../../../shared/api-types.js";
import { type SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";
import type { PlanLookup } from "../../services/entitlementService.js";

const DEFAULT_REFERENCE_PLANS: PlanEntity[] = [
  {
    id: "plan_free_default",
    name: "Starter Free",
    code: "FREE",
    description: "Default free plan for local workspace management with basic limits.",
    max_devices: 1,
    max_groups: 5,
    max_accounts: 10,
    max_presets: 1,
    status: "ACTIVE",
    created_at: 0,
    updated_at: 0,
  },
  {
    id: "plan_pro_default",
    name: "Professional Plan",
    code: "PRO",
    description: "Unlimited groups and accounts with multi-device workspace activation.",
    max_devices: 999999,
    max_groups: 999999,
    max_accounts: 999999,
    max_presets: 999999,
    status: "ACTIVE",
    created_at: 0,
    updated_at: 0,
  },
];

function toPlanEntity(row: Record<string, any>): PlanEntity {
  return {
    id: row.id,
    name: row.name,
    code: row.code as PlanCode,
    description: row.description,
    max_devices: row.max_devices,
    max_groups: row.max_groups,
    max_accounts: row.max_accounts,
    max_presets: row.max_presets,
    status: row.status as "ACTIVE" | "INACTIVE",
    created_at: fromTimestamp(row.created_at)!,
    updated_at: fromTimestamp(row.updated_at)!,
  };
}

export class PostgresPlanRepository {
  private readonly memoryCache = new Map<string, PlanEntity>();

  constructor(private readonly db: SqlClient) {
    for (const plan of DEFAULT_REFERENCE_PLANS) {
      this.memoryCache.set(plan.id, plan);
      this.memoryCache.set(plan.code.toUpperCase(), plan);
    }
  }

  private cacheEntity(entity: PlanEntity): void {
    this.memoryCache.set(entity.id, entity);
    this.memoryCache.set(entity.code.toUpperCase(), entity);
  }

  getSync(idOrCode: string): PlanEntity | null {
    if (!idOrCode) return null;
    const direct = this.memoryCache.get(idOrCode);
    if (direct) return direct;
    const byUpper = this.memoryCache.get(idOrCode.toUpperCase());
    if (byUpper) return byUpper;
    for (const plan of this.memoryCache.values()) {
      if (plan.id === idOrCode || plan.code.toUpperCase() === idOrCode.toUpperCase()) {
        return plan;
      }
    }
    return null;
  }

  toSyncLookup(): PlanLookup {
    return {
      findById: (id: string) => this.getSync(id),
      findByCode: (code: PlanCode) => this.getSync(code),
    };
  }

  async create(plan: Omit<PlanEntity, "created_at" | "updated_at">, client: SqlClient = this.db): Promise<PlanEntity> {
    const now = Date.now();
    const entity: PlanEntity = {
      ...plan,
      max_presets: plan.max_presets ?? 1,
      created_at: now,
      updated_at: now,
    };

    const sql = `
      INSERT INTO plans (id, name, code, description, max_devices, max_groups, max_accounts, max_presets, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING *
    `;
    const res = await client.query(sql, [
      entity.id,
      entity.name,
      entity.code,
      entity.description,
      entity.max_devices,
      entity.max_groups,
      entity.max_accounts,
      entity.max_presets,
      entity.status,
      toTimestamp(entity.created_at),
      toTimestamp(entity.updated_at),
    ]);

    const created = toPlanEntity(res.rows[0]);
    this.cacheEntity(created);
    return created;
  }

  async findById(id: string, client: SqlClient = this.db): Promise<PlanEntity | null> {
    const res = await client.query("SELECT * FROM plans WHERE id = $1", [id]);
    if (!res.rows[0]) return null;
    const entity = toPlanEntity(res.rows[0]);
    this.cacheEntity(entity);
    return entity;
  }

  async findByCode(code: PlanCode, client: SqlClient = this.db): Promise<PlanEntity | null> {
    const res = await client.query("SELECT * FROM plans WHERE UPPER(code) = UPPER($1)", [code]);
    if (!res.rows[0]) return null;
    const entity = toPlanEntity(res.rows[0]);
    this.cacheEntity(entity);
    return entity;
  }

  async listActive(client: SqlClient = this.db): Promise<PlanEntity[]> {
    const res = await client.query("SELECT * FROM plans WHERE status = 'ACTIVE' ORDER BY max_devices ASC, id ASC");
    const entities = res.rows.map(toPlanEntity);
    for (const e of entities) this.cacheEntity(e);
    return entities;
  }

  async list(client: SqlClient = this.db): Promise<PlanEntity[]> {
    const res = await client.query("SELECT * FROM plans ORDER BY max_devices ASC, id ASC");
    const entities = res.rows.map(toPlanEntity);
    for (const e of entities) this.cacheEntity(e);
    return entities;
  }
}
