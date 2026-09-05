import Database from "better-sqlite3";
import type { PublicPlanDto } from "../../../../shared/api-types.js";
import { PRODUCT_CATALOG, purchaseUrl } from "../config/productCatalog.js";
import { CommerceRepository } from "../repositories/commerceRepository.js";
import { AuditRepository } from "../repositories/auditRepository.js";
import { SalesChannelRepository } from "../repositories/licenseInventoryRepository.js";
import { AppError } from "../middleware/errorHandler.js";
import { OFFICIAL_LIMITS } from "./entitlementService.js";

export class CommercePricingService {
  private commerce: CommerceRepository;
  private audit: AuditRepository;
  constructor(private db: Database.Database) {
    this.commerce = new CommerceRepository(db);
    this.audit = new AuditRepository(db);
  }

  adminView() {
    return {
      founder: this.commerce.getFounderSettings(),
      currency: "IDR",
      channel: new SalesChannelRepository(this.db).findByCode("TOKOTELEGRAM"),
      products: PRODUCT_CATALOG.map(product => ({ ...product, external_purchase_url: purchaseUrl(product.product_code) })),
    };
  }

  publicPlans(): PublicPlanDto[] {
    const founder = this.commerce.getFounderSettings().status === "OPEN";
    const channelActive = new SalesChannelRepository(this.db).findByCode("TOKOTELEGRAM")?.status === "ACTIVE";
    const monthly = founder ? PRODUCT_CATALOG[0].founder_price : PRODUCT_CATALOG[0].standard_price;
    const free: PublicPlanDto = {
      product_code: "FREE", code: "FREE", name: "FREE", description: "Fitur inti untuk memulai workspace Anda.",
      current_price: 0, standard_price: 0, founder_price: null, pricing_mode: "STANDARD", currency: "IDR",
      activation_limit: 1, license_type: "FREE", billing_cycle: null, external_purchase_url: null, savings_percent: null,
      limits: { ...OFFICIAL_LIMITS.FREE, tabsPerAccount: 1 }, features: ["5 Groups", "10 Accounts", "1 Preset", "1 Tab per Account", "1 Device"],
      purchaseAvailability: "AVAILABLE", purchaseVariants: [],
    };
    return [free, ...PRODUCT_CATALOG.map((product): PublicPlanDto => {
      const price = founder ? product.founder_price : product.standard_price;
      const url = channelActive ? purchaseUrl(product.product_code) : null;
      return {
        product_code: product.product_code, code: "PRO", name: product.name,
        description: product.license_type === "LIFETIME" ? "Sekali bayar. Tanpa langganan berulang." : "Kelola lebih banyak akun dan workflow dengan PRO.",
        current_price: price, standard_price: product.standard_price, founder_price: founder ? product.founder_price : null,
        pricing_mode: founder ? "FOUNDER" : "STANDARD", currency: "IDR", activation_limit: product.activation_limit,
        license_type: product.license_type, billing_cycle: product.billing_cycle, external_purchase_url: url,
        savings_percent: product.billing_cycle === "YEARLY" ? Math.round((1 - price / (monthly * 12)) * 100) : null,
        limits: { ...OFFICIAL_LIMITS.PRO, tabsPerAccount: null, devices: product.activation_limit },
        features: ["Unlimited Groups", "Unlimited Accounts", "Unlimited Presets", "Unlimited Tabs", `${product.activation_limit} Devices`],
        purchaseAvailability: url ? "AVAILABLE" : "COMING_SOON",
        purchaseVariants: [product.billing_cycle ?? "LIFETIME"],
      };
    })];
  }

  reconcile(adminId: string, input: Record<string, unknown>) {
    const count = input.count;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 || count > 100) {
      throw new AppError(400, "INVALID_FOUNDER_COUNT", "Count must be a whole number from 0 to 100.");
    }
    // The note is an operational reason, not customer/order/payment data.
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (reason.length > 300 || /[\u0000-\u001f]|AM-[A-Z0-9]{3}-|Bearer\s|https?:\/\/|@/i.test(reason)) throw new AppError(400, "INVALID_REASON", "Use a short operational reason only, without keys, contact data, URLs, or credentials.");
    return this.db.transaction(() => {
      const before = this.commerce.getFounderSettings();
      if (input.expected_revision !== before.revision) throw new AppError(409, "COMMERCE_STATE_CHANGED", "Settings changed. Reload before reconciling.");
      if (count < before.founder_purchase_count && (input.confirm_decrease !== true || !reason)) {
        throw new AppError(400, "DECREASE_CONFIRMATION_REQUIRED", "A decrease requires explicit confirmation and a reason.");
      }
      const closing = count === 100 && before.founder_closed_at === null;
      if (closing && input.confirm_close !== true) throw new AppError(400, "CLOSURE_CONFIRMATION_REQUIRED", "Confirm permanent Founder closure at 100.");
      const now = Date.now();
      this.db.prepare(`UPDATE commerce_settings SET founder_purchase_count = ?,
        founder_enabled = CASE WHEN ? = 100 OR founder_closed_at IS NOT NULL THEN 0 ELSE founder_enabled END,
        founder_closed_at = CASE WHEN ? = 100 THEN COALESCE(founder_closed_at, ?) ELSE founder_closed_at END,
        founder_started_at = COALESCE(founder_started_at, ?), founder_last_reconciled_at = ?,
        founder_revision = founder_revision + 1, updated_at = ? WHERE id = 'default_settings'`)
        .run(count, count, count, now, now, now, now);
      this.audit.log({ admin_user_id: adminId, action: "COMMERCE_FOUNDER_COUNT_RECONCILED", target_type: "COMMERCE_SETTINGS", target_id: "default_settings",
        metadata: { previous_count: before.founder_purchase_count, new_count: count, delta: count - before.founder_purchase_count, admin_user_id: adminId, timestamp: now, reason: reason || null, source: "MANUAL_RECONCILIATION" } });
      if (closing) this.audit.log({ admin_user_id: adminId, action: "COMMERCE_FOUNDER_CLOSED", target_type: "COMMERCE_SETTINGS", target_id: "default_settings", metadata: { timestamp: now, count: 100 } });
      return this.commerce.getFounderSettings();
    }).immediate();
  }
}
