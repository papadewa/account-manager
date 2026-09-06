import { beforeEach, afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { CommercePricingService } from "../web/server/src/services/commercePricingService.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import fs from "node:fs";

describe("Phase 13E.2 — editable audited commerce pricing", () => {
  let db: Database.Database;
  let service: CommercePricingService;

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    new UserRepository(db).create({ id: "usr_price_admin", provider: "system", provider_user_id: "price-admin", email: "price-admin@test.invalid", display_name: "Price Admin", avatar_url: null, role: "ADMIN", status: "ACTIVE", last_login_at: Date.now() });
    service = new CommercePricingService(db);
  });

  afterEach(() => db.close());

  it("persists edited prices, exposes them publicly, and writes an audit record", () => {
    const current = service.adminView().products;
    service.updatePrices("usr_price_admin", {
      products: current.map(product => ({
        product_code: product.product_code,
        standard_price: product.standard_price + 1000,
        founder_price: product.founder_price + 500,
        expected_revision: product.revision,
      })),
    });
    const updated = service.adminView().products;
    expect(updated[0].standard_price).toBe(20900);
    expect(updated[0].founder_price).toBe(16400);
    expect(updated[0].revision).toBe(1);
    expect(service.publicPlans().find(plan => plan.product_code === "PRO_MONTHLY")?.current_price).toBe(16400);
    expect((db.prepare("SELECT action FROM audit_logs WHERE action = 'COMMERCE_PRICES_UPDATED'").get() as any).action).toBe("COMMERCE_PRICES_UPDATED");
  });

  it("rejects invalid and stale price updates atomically", () => {
    const current = service.adminView().products;
    const payload = current.map(product => ({ product_code: product.product_code, standard_price: product.standard_price, founder_price: product.founder_price, expected_revision: product.revision }));
    expect(() => service.updatePrices("usr_price_admin", { products: payload.map((item, index) => index === 0 ? { ...item, founder_price: item.standard_price + 1 } : item) })).toThrow(/Founder price/i);
    service.updatePrices("usr_price_admin", { products: payload });
    expect(() => service.updatePrices("usr_price_admin", { products: payload })).toThrow(/Reload/i);
  });

  it("renders integer Rupiah price controls in both synchronized admin copies", () => {
    const source = fs.readFileSync("web/admin/index.html", "utf8");
    const served = fs.readFileSync("web/server/src/public/admin/index.html", "utf8");
    expect(served).toBe(source);
    expect(source).toContain('id="commerce-pricing-form"');
    expect(source).toContain('class="form-control price-founder"');
    expect(source).toContain('class="form-control price-standard"');
    expect(source).toContain('method: "PUT"');
  });
});
