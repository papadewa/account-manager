import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { CommercePricingService } from "../web/server/src/services/commercePricingService.js";
import { CommerceRepository } from "../web/server/src/repositories/commerceRepository.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { AuditRepository } from "../web/server/src/repositories/auditRepository.js";
import { LicenseInventoryService, resolveInventoryProduct } from "../web/server/src/services/licenseInventoryService.js";
import { OFFICIAL_PURCHASE_URLS, safePurchaseUrl } from "../web/server/src/config/productCatalog.js";
import { createApp } from "../web/server/src/app.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

describe("Phase 13E — pricing, manual Founder reconciliation and inventory alignment", () => {
  let db: Database.Database;
  let pricing: CommercePricingService;
  let commerce: CommerceRepository;
  let inventory: LicenseInventoryService;
  let admin: any, member: any, server: any, base: string;
  const token = (user: any) => generateToken({ id: user.id, email: user.email, role: user.role, status: user.status });
  beforeEach(async () => {
    for (const name of ["COMMERCE_STOREFRONT_URL", "COMMERCE_PRO_MONTHLY_PURCHASE_URL", "COMMERCE_PRO_YEARLY_PURCHASE_URL", "COMMERCE_PRO_LIFETIME_PURCHASE_URL"]) vi.stubEnv(name, "");
    db = new Database(":memory:"); db.pragma("foreign_keys = ON"); runMigrations(db);
    const users = new UserRepository(db);
    const make = (id: string, role: "ADMIN" | "USER") => users.create({ id, provider: "google", provider_user_id: id, email: `${id}@example.test`, display_name: id, avatar_url: null, role, status: "ACTIVE", last_login_at: Date.now() });
    admin = make("pricing-admin", "ADMIN"); member = make("pricing-member", "USER");
    pricing = new CommercePricingService(db); commerce = new CommerceRepository(db);
    inventory = new LicenseInventoryService(db, new LicenseRepository(db), new PlanRepository(db), new AuditRepository(db));
    await new Promise<void>(resolve => { server = createApp({ db }).listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${server.address().port}/api/v1`; resolve(); }); });
  });
  afterEach(async () => { await new Promise<void>(resolve => server.close(() => resolve())); db.close(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  function reconcile(count: number, extra = {}) { return pricing.reconcile(admin.id, { count, expected_revision: commerce.getFounderSettings().revision, ...extra }); }
  function batch(product = "PRO_MONTHLY", activationLimit: unknown = undefined) { return inventory.generateBatch({ adminUserId: admin.id, product, quantity: 1, activationLimit }); }

  it.each([
    ["PRO_MONTHLY", 15900, 19900, "SUBSCRIPTION", "MONTHLY"],
    ["PRO_YEARLY", 79900, 89900, "SUBSCRIPTION", "YEARLY"],
    ["PRO_LIFETIME", 129900, 149900, "LIFETIME", null],
  ])("serves the locked Founder and Standard integer IDR product %s", (code, founder, standard, type, cycle) => {
    const read = () => pricing.publicPlans().find(p => p.product_code === code)!;
    expect(read()).toMatchObject({ current_price: founder, standard_price: standard, founder_price: founder, pricing_mode: "FOUNDER", currency: "IDR", activation_limit: 2, license_type: type, billing_cycle: cycle, limits: { devices: 2 } });
    reconcile(100, { confirm_close: true });
    expect(read()).toMatchObject({ current_price: standard, founder_price: null, pricing_mode: "STANDARD" });
    expect(Number.isSafeInteger(read().current_price)).toBe(true);
  });
  it("preserves FREE price and capacities", () => expect(pricing.publicPlans()[0]).toMatchObject({ code: "FREE", current_price: 0, activation_limit: 1, limits: { groups: 5, accounts: 10, presets: 1, tabsPerAccount: 1, devices: 1 } }));
  it("starts with one open global 100-purchase manual program", () => expect(commerce.getFounderSettings()).toMatchObject({ status: "OPEN", founder_enabled: true, founder_purchase_count: 0, founder_purchase_limit: 100, founder_closed_at: null, count_source: "MANUAL_RECONCILIATION", revision: 0 }));
  it("keeps count 99 in Founder and cuts over at 100 on the next no-store request", async () => {
    reconcile(99);
    expect(pricing.publicPlans().slice(1).every(p => p.pricing_mode === "FOUNDER")).toBe(true);
    reconcile(100, { confirm_close: true });
    const response = await fetch(`${base}/public/plans`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { data } = await response.json() as any;
    expect(data.slice(1).every((p: any) => p.pricing_mode === "STANDARD")).toBe(true);
    expect(commerce.getFounderSettings().founder_closed_at).toBeTypeOf("number");
  });
  it.each([-1, 101, 1.5, "20", null, true, Number.MAX_SAFE_INTEGER])("rejects invalid count %s", count => expect(() => pricing.reconcile(admin.id, { count, expected_revision: 0 })).toThrow(/whole number/));
  it("requires confirmation to permanently close", () => { expect(() => reconcile(100)).toThrow(/Confirm permanent/); expect(commerce.getFounderSettings().status).toBe("OPEN"); });
  it("requires a reason and explicit confirmation for downward correction", () => {
    reconcile(50); expect(() => reconcile(20)).toThrow(/decrease requires/);
    expect(() => reconcile(20, { reason: "Duplicate tally correction" })).toThrow(/decrease requires/);
    expect(reconcile(20, { reason: "Duplicate tally correction", confirm_decrease: true }).founder_purchase_count).toBe(20);
  });
  it("never reopens after closure even after downward correction or legacy settings update", () => {
    const closed = reconcile(100, { confirm_close: true }).founder_closed_at;
    reconcile(40, { confirm_decrease: true, reason: "Duplicate tally correction" });
    commerce.updateSettings({ is_ordering_open: true });
    expect(commerce.getFounderSettings()).toMatchObject({ status: "CLOSED", founder_enabled: false, founder_closed_at: closed });
    expect(pricing.publicPlans()[1].pricing_mode).toBe("STANDARD");
    reconcile(100);
    expect(commerce.getFounderSettings().founder_closed_at).toBe(closed);
  });
  it("rejects stale revisions including repeated submission", () => {
    pricing.reconcile(admin.id, { count: 1, expected_revision: 0 });
    expect(() => pricing.reconcile(admin.id, { count: 1, expected_revision: 0 })).toThrow(/Settings changed/);
    expect(commerce.getFounderSettings().founder_purchase_count).toBe(1);
  });
  it("audits count changes and closure exactly once with safe operational metadata", () => {
    reconcile(99, { reason: "Daily completed purchase tally" }); reconcile(100, { confirm_close: true });
    reconcile(100);
    const rows = db.prepare("SELECT action, metadata FROM audit_logs ORDER BY created_at").all() as any[];
    expect(rows.filter(r => r.action === "COMMERCE_FOUNDER_COUNT_RECONCILED")).toHaveLength(3);
    expect(rows.filter(r => r.action === "COMMERCE_FOUNDER_CLOSED")).toHaveLength(1);
    // Multiple audit events can share a millisecond; SQL timestamp ties have no guaranteed order.
    expect(rows.filter(r => r.action === "COMMERCE_FOUNDER_COUNT_RECONCILED").map(r => JSON.parse(r.metadata)))
      .toEqual(expect.arrayContaining([expect.objectContaining({ previous_count: 0, new_count: 99, delta: 99, source: "MANUAL_RECONCILIATION", admin_user_id: admin.id })]));
    expect(commerce.getFounderSettings().last_reconciled_at).toBeTypeOf("number");
  });
  it.each(["AM-PRO-12345678-12345678-12345678-12345678", "person@example.test", "Bearer private-token", "https://secret.test", "x".repeat(301)])("rejects sensitive or oversized audit reasons", reason => {
    expect(() => reconcile(1, { reason })).toThrow(/operational reason/);
    expect(db.prepare("SELECT COUNT(*) AS count FROM audit_logs").get()).toEqual({ count: 0 });
  });
  it("rolls back count and closure if audit persistence fails", () => {
    db.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END;");
    expect(() => reconcile(100, { confirm_close: true })).toThrow(/audit unavailable/);
    expect(commerce.getFounderSettings()).toMatchObject({ founder_purchase_count: 0, founder_closed_at: null, revision: 0 });
  });
  it.each(["anonymous", "USER"])("denies %s admin reconciliation and config access", async role => {
    const headers = role === "USER" ? { Authorization: `Bearer ${token(member)}` } : {};
    for (const endpoint of ["pricing", "founder/reconcile"]) {
      const res = await fetch(`${base}/admin/commerce/${endpoint}`, { method: endpoint === "pricing" ? "GET" : "POST", headers: { ...headers, "Content-Type": "application/json" }, ...(endpoint === "pricing" ? {} : { body: JSON.stringify({ count: 5, expected_revision: 0 }) }) });
      expect(res.status).toBe(role === "USER" ? 403 : 401);
    }
  });
  it("allows ADMIN reconciliation through the API and ignores attempted price/campaign overrides", async () => {
    const response = await fetch(`${base}/admin/commerce/founder/reconcile`, { method: "POST", headers: { Authorization: `Bearer ${token(admin)}`, "Content-Type": "application/json" }, body: JSON.stringify({ count: 7, expected_revision: 0, standard_price: 1, founder_purchase_limit: 999, founder_enabled: false }) });
    expect(response.status).toBe(200); expect(commerce.getFounderSettings()).toMatchObject({ founder_purchase_count: 7, founder_purchase_limit: 100, status: "OPEN" });
    expect(pricing.publicPlans()[1].standard_price).toBe(19900);
  });
  it("lets ADMIN view locked product configuration and manual status without cache", async () => {
    const response = await fetch(`${base}/admin/commerce/pricing`, { headers: { Authorization: `Bearer ${token(admin)}` } });
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("no-store");
    const { data } = await response.json() as any;
    expect(data.products).toHaveLength(3);
    expect(data.products[1]).toMatchObject({ product_code: "PRO_YEARLY", founder_price: 79900, standard_price: 89900, activation_limit: 2, status: "ACTIVE", external_purchase_url: null });
    expect(data.founder.count_source).toBe("MANUAL_RECONCILIATION");
  });
  it("does not expose internal counters, keys, credentials, or payment records publicly", async () => {
    const text = await (await fetch(`${base}/public/plans`)).text();
    expect(text).not.toMatch(/founder_purchase_count|last_reconciled|revision|license_key|token|secret|payment_proof/);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    expect(JSON.stringify(tables)).not.toMatch(/"(?:orders|payments|payment_events|payment_proofs)"/);
  });
  it.each(["javascript:alert(1)", "data:text/html,x", "file:///private", "http://store.test", "https://user:pass@store.test", "https://user@store.test", "//store.test", "not a url", "https://store.test/\nsecret"])("disables unsafe purchase destination %s", url => expect(safePurchaseUrl(url)).toBeNull());
  it("gives shared and per-product HTTPS configuration precedence over official defaults", () => {
    for (const key of ["COMMERCE_PRO_MONTHLY_PURCHASE_URL", "COMMERCE_PRO_YEARLY_PURCHASE_URL", "COMMERCE_PRO_LIFETIME_PURCHASE_URL"]) delete process.env[key];
    vi.stubEnv("COMMERCE_STOREFRONT_URL", "https://store.example.test/shop");
    expect(pricing.publicPlans().slice(1).every(p => p.external_purchase_url === "https://store.example.test/shop")).toBe(true);
    vi.stubEnv("COMMERCE_PRO_YEARLY_PURCHASE_URL", "https://store.example.test/yearly");
    expect(pricing.publicPlans()[2].external_purchase_url).toBe("https://store.example.test/yearly");
    vi.stubEnv("COMMERCE_PRO_YEARLY_PURCHASE_URL", "javascript:alert(1)");
    expect(pricing.publicPlans()[2].external_purchase_url).toBeNull();
  });
  it("uses the centralized official TokoTelegram links when production overrides are absent", () => {
    for (const key of ["COMMERCE_STOREFRONT_URL", "COMMERCE_PRO_MONTHLY_PURCHASE_URL", "COMMERCE_PRO_YEARLY_PURCHASE_URL", "COMMERCE_PRO_LIFETIME_PURCHASE_URL"]) delete process.env[key];
    const paidPlans = pricing.publicPlans().slice(1);
    expect(paidPlans.map(plan => plan.external_purchase_url)).toEqual([
      OFFICIAL_PURCHASE_URLS.PRO_MONTHLY,
      OFFICIAL_PURCHASE_URLS.PRO_YEARLY,
      OFFICIAL_PURCHASE_URLS.PRO_LIFETIME,
    ]);
    expect(paidPlans.every(plan => plan.purchaseAvailability === "AVAILABLE")).toBe(true);
  });
  it("shows prices but disables purchase when URLs are absent or channel is disabled", () => {
    expect(pricing.publicPlans()[1]).toMatchObject({ current_price: 15900, external_purchase_url: null, purchaseAvailability: "COMING_SOON" });
    vi.stubEnv("COMMERCE_PRO_MONTHLY_PURCHASE_URL", "https://store.example.test/monthly");
    const channel = inventory.channels.findByCode("TOKOTELEGRAM")!; inventory.channels.updateStatus(channel.id, "DISABLED");
    expect(pricing.publicPlans()[1].external_purchase_url).toBeNull();
  });
  it("computes Yearly savings dynamically as 58% Founder and 62% Standard", () => { expect(pricing.publicPlans()[2].savings_percent).toBe(58); reconcile(100, { confirm_close: true }); expect(pricing.publicPlans()[2].savings_percent).toBe(62); });
  it.each(["PRO_MONTHLY", "PRO_YEARLY", "PRO_LIFETIME"])("maps %s to inventory with default 2 devices without price/Founder entitlement fields", product => {
    const generated = batch(product); const license = new LicenseRepository(db).findById(generated.keys[0].license_id)!;
    const mapped = resolveInventoryProduct(product);
    expect(license).toMatchObject({ activation_limit: 2, license_type: mapped.licenseType, billing_cycle: mapped.billingCycle, status: "INACTIVE", activated_at: null, expires_at: null });
    expect(JSON.stringify(license)).not.toMatch(/founder|price/);
    const before = db.prepare("SELECT * FROM license_allocations").all(); reconcile(100, { confirm_close: true });
    expect(db.prepare("SELECT * FROM license_allocations").all()).toEqual(before);
    expect(new LicenseRepository(db).findById(license.id)).toEqual(license);
  });
  it.each([1, 20, 999])("preserves special admin device limit %s", limit => expect(batch("PRO_YEARLY", limit).batch.activation_limit).toBe(limit));
  it("migration is additive/idempotent and DB enforces integer count bounds", () => {
    expect(runMigrations(db).applied).toEqual([]);
    expect(() => db.exec("UPDATE commerce_settings SET founder_purchase_count = 101")).toThrow();
    expect(() => db.exec("UPDATE commerce_settings SET founder_purchase_count = 1.5")).toThrow();
    expect(() => db.exec("UPDATE commerce_settings SET founder_purchase_limit = 200")).toThrow();
  });
  it("upgrades the Phase 13B settings shape without changing existing commerce or license data", () => {
    batch();
    const before = db.prepare("SELECT * FROM licenses").all();
    db.prepare("UPDATE commerce_settings SET closed_message = 'Preserve existing settings'").run();
    for (const column of ["founder_enabled", "founder_purchase_limit", "founder_purchase_count", "founder_started_at", "founder_closed_at", "founder_last_reconciled_at", "founder_revision"]) db.exec(`ALTER TABLE commerce_settings DROP COLUMN ${column}`);
    db.prepare("DELETE FROM migrations WHERE name = '008_commerce_founder_pricing'").run();
    expect(runMigrations(db).applied).toEqual(["008_commerce_founder_pricing"]);
    expect(commerce.getSettings().closed_message).toBe("Preserve existing settings");
    expect(db.prepare("SELECT * FROM licenses").all()).toEqual(before);
    expect(commerce.getFounderSettings().status).toBe("OPEN");
  });
  it("does not accept cookie-only admin identity on the mutation endpoint", async () => {
    const response = await fetch(`${base}/admin/commerce/founder/reconcile`, { method: "POST", headers: { Cookie: `token=${token(admin)}`, "Content-Type": "application/json" }, body: JSON.stringify({ count: 1, expected_revision: 0 }) });
    expect(response.status).toBe(401);
    expect(commerce.getFounderSettings().founder_purchase_count).toBe(0);
  });
  it("rate limits authenticated reconciliation mutations", async () => {
    for (let index = 0; index < 30; index++) {
      const response = await fetch(`${base}/admin/commerce/founder/reconcile`, { method: "POST", headers: { Authorization: `Bearer ${token(admin)}`, "Content-Type": "application/json" }, body: JSON.stringify({ count: 0, expected_revision: index }) });
      expect(response.status).toBe(200);
    }
    const denied = await fetch(`${base}/admin/commerce/founder/reconcile`, { method: "POST", headers: { Authorization: `Bearer ${token(admin)}`, "Content-Type": "application/json" }, body: JSON.stringify({ count: 0, expected_revision: 30 }) });
    expect(denied.status).toBe(429);
    expect(commerce.getFounderSettings().revision).toBe(30);
  });
});
