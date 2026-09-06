import { PostgresDatabase, toTimestamp } from "../postgres.js";
import type { PublicPlanDto, FounderSettingsDto } from "../../../../../shared/api-types.js";
import { PRODUCT_CATALOG, purchaseUrl } from "../../config/productCatalog.js";
import { PostgresCommerceRepository } from "../repositories/commerceRepository.js";
import { PostgresAuditRepository } from "../repositories/auditRepository.js";
import { PostgresSalesChannelRepository } from "../repositories/licenseInventoryRepository.js";
import { AppError } from "../../middleware/errorHandler.js";
import { OFFICIAL_LIMITS } from "../../services/entitlementService.js";

export class PostgresCommercePricingService {
  private channelRepo: PostgresSalesChannelRepository;

  constructor(
    private postgres: PostgresDatabase,
    private commerceRepo: PostgresCommerceRepository,
    private auditRepo: PostgresAuditRepository
  ) {
    this.channelRepo = new PostgresSalesChannelRepository(postgres);
  }

  private async products(client: any = this.postgres) {
    const result = await client.query("SELECT product_code, standard_price, founder_price, revision FROM commerce_product_prices ORDER BY product_code");
    const prices = new Map(result.rows.map((row: any) => [row.product_code, { ...row, standard_price: Number(row.standard_price), founder_price: Number(row.founder_price), revision: Number(row.revision) }]));
    return PRODUCT_CATALOG.map(product => ({ ...product, ...(prices.get(product.product_code) as object) }));
  }

  async adminView() {
    const founder = await this.commerceRepo.getFounderSettings();
    const channel = await this.channelRepo.findByCode("TOKOTELEGRAM");
    return {
      founder,
      currency: "IDR",
      channel,
      products: (await this.products()).map(product => ({
        ...product,
        external_purchase_url: purchaseUrl(product.product_code),
      })),
    };
  }

  async publicPlans(): Promise<PublicPlanDto[]> {
    const founderSettings = await this.commerceRepo.getFounderSettings();
    const founder = founderSettings.status === "OPEN";
    const channel = await this.channelRepo.findByCode("TOKOTELEGRAM");
    const channelActive = channel?.status === "ACTIVE";
    const products = await this.products();
    const monthly = founder ? products[0].founder_price : products[0].standard_price;

    const free: PublicPlanDto = {
      product_code: "FREE",
      code: "FREE",
      name: "FREE",
      description: "Fitur inti untuk memulai workspace Anda.",
      current_price: 0,
      standard_price: 0,
      founder_price: null,
      pricing_mode: "STANDARD",
      currency: "IDR",
      activation_limit: 1,
      license_type: "FREE",
      billing_cycle: null,
      external_purchase_url: null,
      savings_percent: null,
      limits: { ...OFFICIAL_LIMITS.FREE, tabsPerAccount: 1 },
      features: ["5 Groups", "10 Accounts", "1 Preset", "1 Tab per Account", "1 Device"],
      purchaseAvailability: "AVAILABLE",
      purchaseVariants: [],
    };

    return [
      free,
      ...products.map((product): PublicPlanDto => {
        const price = founder ? product.founder_price : product.standard_price;
        const url = channelActive ? purchaseUrl(product.product_code) : null;
        return {
          product_code: product.product_code,
          code: "PRO",
          name: product.name,
          description: product.license_type === "LIFETIME"
            ? "Sekali bayar. Tanpa langganan berulang."
            : "Kelola lebih banyak akun dan workflow dengan PRO.",
          current_price: price,
          standard_price: product.standard_price,
          founder_price: founder ? product.founder_price : null,
          pricing_mode: founder ? "FOUNDER" : "STANDARD",
          currency: "IDR",
          activation_limit: product.activation_limit,
          license_type: product.license_type,
          billing_cycle: product.billing_cycle,
          external_purchase_url: url,
          savings_percent: product.billing_cycle === "YEARLY" ? Math.round((1 - price / (monthly * 12)) * 100) : null,
          limits: { ...OFFICIAL_LIMITS.PRO, tabsPerAccount: null, devices: product.activation_limit },
          features: ["Unlimited Groups", "Unlimited Accounts", "Unlimited Presets", "Unlimited Tabs", `${product.activation_limit} Devices`],
          purchaseAvailability: url ? "AVAILABLE" : "COMING_SOON",
          purchaseVariants: [product.billing_cycle ?? "LIFETIME"],
        };
      })
    ];
  }

  async updatePrices(adminId: string, input: Record<string, unknown>) {
    const products = Array.isArray(input.products) ? input.products : [];
    if (products.length !== PRODUCT_CATALOG.length) throw new AppError(400, "INVALID_PRICING", "All commerce products are required.");
    const submitted = new Map<string, any>();
    for (const value of products) {
      const item = value as any;
      if (!item || !PRODUCT_CATALOG.some(product => product.product_code === item.product_code) || submitted.has(item.product_code)) throw new AppError(400, "INVALID_PRICING", "Unknown or duplicate product.");
      if (![item.standard_price, item.founder_price, item.expected_revision].every(Number.isSafeInteger) || item.standard_price <= 0 || item.standard_price > 1_000_000_000 || item.founder_price <= 0 || item.founder_price > item.standard_price || item.expected_revision < 0) throw new AppError(400, "INVALID_PRICING", "Prices must be whole Rupiah amounts; Founder price cannot exceed standard price.");
      submitted.set(item.product_code, item);
    }
    return this.postgres.transaction(async tx => {
      const before = await this.products(tx);
      const now = Date.now();
      for (const current of before) {
        const item = submitted.get(current.product_code)!;
        const result = await tx.query("UPDATE commerce_product_prices SET standard_price = $1, founder_price = $2, revision = revision + 1, updated_at = $3 WHERE product_code = $4 AND revision = $5", [item.standard_price, item.founder_price, toTimestamp(now), current.product_code, item.expected_revision]);
        if (result.rowCount !== 1) throw new AppError(409, "COMMERCE_PRICE_CHANGED", "Prices changed. Reload before saving again.");
      }
      const after = await this.products(tx);
      await this.auditRepo.log({ admin_user_id: adminId, action: "COMMERCE_PRICES_UPDATED", target_type: "COMMERCE_PRICING", target_id: "product_catalog", metadata: { before: before.map(({ product_code, standard_price, founder_price }) => ({ product_code, standard_price, founder_price })), after: after.map(({ product_code, standard_price, founder_price }) => ({ product_code, standard_price, founder_price })), timestamp: now } }, tx);
      return { currency: "IDR", products: after };
    });
  }

  async reconcile(adminId: string, input: Record<string, unknown>): Promise<FounderSettingsDto> {
    const count = input.count;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 || count > 100) {
      throw new AppError(400, "INVALID_FOUNDER_COUNT", "Count must be a whole number from 0 to 100.");
    }
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (reason.length > 300 || /[\u0000-\u001f]|AM-[A-Z0-9]{3}-|Bearer\s|https?:\/\/|@/i.test(reason)) {
      throw new AppError(400, "INVALID_REASON", "Use a short operational reason only, without keys, contact data, URLs, or credentials.");
    }

    return await this.postgres.transaction(async (tx) => {
      // Level 4: Row lock on commerce_settings (Level 4 in canonical order)
      const before = await this.commerceRepo.getFounderSettingsForUpdate(tx);

      if (input.expected_revision !== undefined && input.expected_revision !== before.revision) {
        throw new AppError(409, "COMMERCE_STATE_CHANGED", "Settings changed. Reload before reconciling.");
      }
      if (count < before.founder_purchase_count && (input.confirm_decrease !== true || !reason)) {
        throw new AppError(400, "DECREASE_CONFIRMATION_REQUIRED", "A decrease requires explicit confirmation and a reason.");
      }
      const closing = count === 100 && before.founder_closed_at === null;
      if (closing && input.confirm_close !== true) {
        throw new AppError(400, "CLOSURE_CONFIRMATION_REQUIRED", "Confirm permanent Founder closure at 100.");
      }

      const now = Date.now();
      const nowDate = toTimestamp(now);

      await tx.query(
        `UPDATE commerce_settings
         SET founder_purchase_count = $1,
             founder_enabled = CASE WHEN $2 = 100 OR founder_closed_at IS NOT NULL THEN FALSE ELSE founder_enabled END,
             founder_closed_at = CASE WHEN $3 = 100 THEN COALESCE(founder_closed_at, $4) ELSE founder_closed_at END,
             founder_started_at = COALESCE(founder_started_at, $5),
             founder_last_reconciled_at = $6,
             founder_revision = founder_revision + 1,
             updated_at = $7
         WHERE id = 'default_settings'`,
        [count, count, count, nowDate, nowDate, nowDate, nowDate]
      );

      await this.auditRepo.log({
        admin_user_id: adminId,
        action: "COMMERCE_FOUNDER_COUNT_RECONCILED",
        target_type: "COMMERCE_SETTINGS",
        target_id: "default_settings",
        metadata: {
          previous_count: before.founder_purchase_count,
          new_count: count,
          delta: count - before.founder_purchase_count,
          admin_user_id: adminId,
          timestamp: now,
          reason: reason || null,
          source: "MANUAL_RECONCILIATION",
        },
      }, tx);

      if (closing) {
        await this.auditRepo.log({
          admin_user_id: adminId,
          action: "COMMERCE_FOUNDER_CLOSED",
          target_type: "COMMERCE_SETTINGS",
          target_id: "default_settings",
          metadata: { timestamp: now, count: 100 },
        }, tx);
      }

      return await this.commerceRepo.getFounderSettings(tx);
    });
  }
}
