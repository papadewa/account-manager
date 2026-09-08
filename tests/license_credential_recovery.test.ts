import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { createApp } from "../web/server/src/app.js";
import { runMigrations, rollbackAll } from "../web/server/src/database/migrations.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";
import { UserRepository } from "../web/server/src/repositories/userRepository.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import { AuditRepository } from "../web/server/src/repositories/auditRepository.js";
import { LicenseInventoryService } from "../web/server/src/services/licenseInventoryService.js";
import { migrateSqlitePlaintextLicenseCredentials } from "../web/server/src/services/licenseCredentialMigrationService.js";
import { revealLicenseCredential } from "../web/server/src/services/licenseCredentialRecoveryService.js";
import {
  decryptLicenseCredential,
  encryptLicenseCredential,
} from "../web/server/src/security/licenseCredentialCrypto.js";
import { generateToken } from "../web/server/src/middleware/auth.js";

const KEY = Buffer.alloc(32, 0x31).toString("base64");
const WRONG_KEY = Buffer.alloc(32, 0x32).toString("base64");

describe("license credential encrypted recovery", () => {
  let db: Database.Database;
  let licenses: LicenseRepository;
  let users: UserRepository;
  let plans: PlanRepository;
  let audit: AuditRepository;
  let inventory: LicenseInventoryService;
  let server: Server;
  let baseUrl: string;
  let adminToken: string;
  let userToken: string;

  beforeEach(async () => {
    process.env.LICENSE_ENCRYPTION_KEY = KEY;
    process.env.JWT_SECRET = "license-recovery-test-jwt-secret-at-least-32-characters";
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    licenses = new LicenseRepository(db);
    users = new UserRepository(db);
    plans = new PlanRepository(db);
    audit = new AuditRepository(db);
    inventory = new LicenseInventoryService(db, licenses, plans, audit);
    const admin = users.create({
      id: "usr_recovery_admin", provider: "google", provider_user_id: "recovery-admin",
      email: "recovery-admin@test.invalid", display_name: "Recovery Admin", avatar_url: null,
      role: "ADMIN", status: "ACTIVE", last_login_at: Date.now(),
    });
    const user = users.create({
      id: "usr_recovery_user", provider: "google", provider_user_id: "recovery-user",
      email: "recovery-user@test.invalid", display_name: "Recovery User", avatar_url: null,
      role: "USER", status: "ACTIVE", last_login_at: Date.now(),
    });
    adminToken = generateToken({ id: admin.id, email: admin.email, role: admin.role, status: admin.status });
    userToken = generateToken({ id: user.id, email: user.email, role: user.role, status: user.status });
    const app = createApp({ db });
    await new Promise<void>(resolve => {
      server = app.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Test server did not bind.");
        baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (db.open) { rollbackAll(db); db.close(); }
    process.env.LICENSE_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString("base64");
  });

  function auth(token: string) {
    return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  }

  function generateOne() {
    return inventory.generateBatch({
      adminUserId: "usr_recovery_admin", product: "PRO_LIFETIME", quantity: 1,
      activationLimit: 2, salesChannelCode: "TOKOTELEGRAM",
    }).keys[0];
  }

  function insertLegacy(id: string, rawKey: string, hash = LicenseRepository.hashKey(rawKey)) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO licenses (
        id, license_key_hash, key_prefix, license_key, user_id, plan_id, license_type,
        status, activation_limit, activated_devices, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, NULL, ?, 'LIFETIME', 'INACTIVE', 2, 0, ?, ?)
    `).run(id, hash, LicenseRepository.makePrefix(rawKey), plans.findByCode("PRO")!.id, now, now);
  }

  it("uses AES-256-GCM and rejects every tampered or incompatible input", () => {
    const rawKey = "AM-PRO-11111111-22222222-33333333-44444444";
    const context = { licenseId: "lic_crypto", licenseKeyHash: LicenseRepository.hashKey(rawKey) };
    const encrypted = encryptLicenseCredential(rawKey, context, KEY);
    expect(encrypted.version).toBe(1);
    expect(decryptLicenseCredential(encrypted, context, KEY)).toBe(rawKey);
    const mutate = (value: string) => `${value[0] === "A" ? "B" : "A"}${value.slice(1)}`;
    expect(() => decryptLicenseCredential({ ...encrypted, ciphertext: mutate(encrypted.ciphertext) }, context, KEY)).toThrow();
    expect(() => decryptLicenseCredential({ ...encrypted, iv: mutate(encrypted.iv) }, context, KEY)).toThrow();
    expect(() => decryptLicenseCredential({ ...encrypted, authTag: mutate(encrypted.authTag) }, context, KEY)).toThrow();
    expect(() => decryptLicenseCredential(encrypted, context, WRONG_KEY)).toThrow();
    expect(() => decryptLicenseCredential({ ...encrypted, version: 99 }, context, KEY)).toThrow();
    expect(() => encryptLicenseCredential(rawKey, context, "invalid")).toThrow();
  });

  it("stores new single and batch credentials encrypted while returning plaintext once", () => {
    const generated = generateOne();
    const stored = db.prepare("SELECT * FROM licenses WHERE id = ?").get(generated.license_id) as any;
    expect(generated.raw_key).toMatch(/^AM-PRO-/);
    expect(stored.license_key).toBeNull();
    expect(stored.license_key_hash).toBe(LicenseRepository.hashKey(generated.raw_key));
    expect(stored.key_prefix).toBe(generated.key_prefix);
    expect(stored.license_key_ciphertext).toBeTruthy();
    expect(JSON.stringify(stored)).not.toContain(generated.raw_key);
    expect(revealLicenseCredential(licenses.findById(generated.license_id)!)).toBe(generated.raw_key);
  });

  it("fails closed without a valid encryption key and leaves no new row", () => {
    delete process.env.LICENSE_ENCRYPTION_KEY;
    expect(() => licenses.create({
      id: "lic_missing_key", rawKey: "AM-PRO-AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD",
      plan_id: plans.findByCode("PRO")!.id, license_type: "LIFETIME", activation_limit: 2,
    })).toThrow();
    expect(licenses.findById("lic_missing_key")).toBeNull();
  });

  it("migrates valid plaintext safely, reruns idempotently, and preserves failures", () => {
    const valid = "AM-PRO-AAAABBBB-CCCCDDDD-EEEEFFFF-11112222";
    const mismatch = "AM-PRO-33334444-55556666-77778888-9999AAAA";
    insertLegacy("lic_plain_valid", valid);
    insertLegacy("lic_plain_mismatch", mismatch, "f".repeat(64));
    db.prepare("UPDATE licenses SET license_key = ? WHERE id = ?").run(valid, "lic_plain_valid");
    db.prepare("UPDATE licenses SET license_key = ? WHERE id = ?").run(mismatch, "lic_plain_mismatch");

    const first = migrateSqlitePlaintextLicenseCredentials(db, KEY);
    expect(first).toMatchObject({ scanned: 2, migrated: 1, skipped: 0 });
    expect(first.failures).toEqual([{ licenseId: "lic_plain_mismatch", code: "LICENSE_CREDENTIAL_HASH_MISMATCH" }]);
    const validRow = licenses.findById("lic_plain_valid")!;
    expect(validRow.license_key).toBeNull();
    expect(revealLicenseCredential(validRow)).toBe(valid);
    expect((licenses.findById("lic_plain_mismatch") as any).license_key).toBe(mismatch);

    const second = migrateSqlitePlaintextLicenseCredentials(db, KEY);
    expect(second).toMatchObject({ scanned: 1, migrated: 0 });
    expect((licenses.findById("lic_plain_mismatch") as any).license_key).toBe(mismatch);
  });

  it("does not remove plaintext when encryption configuration fails", () => {
    const rawKey = "AM-PRO-12345678-90ABCDEF-11112222-33334444";
    insertLegacy("lic_plain_config_fail", rawKey);
    db.prepare("UPDATE licenses SET license_key = ? WHERE id = ?").run(rawKey, "lic_plain_config_fail");
    const result = migrateSqlitePlaintextLicenseCredentials(db, "invalid");
    expect(result.migrated).toBe(0);
    expect(result.failures[0].code).toBe("LICENSE_ENCRYPTION_KEY_INVALID");
    expect((licenses.findById("lic_plain_config_fail") as any).license_key).toBe(rawKey);
  });

  it("keeps ordinary Admin DTOs credential-free and marks recoverability", async () => {
    const generated = generateOne();
    const list = await fetch(`${baseUrl}/admin/licenses`, { headers: auth(adminToken) });
    const listText = await list.text();
    expect(list.status).toBe(200);
    expect(listText).not.toContain(generated.raw_key);
    expect(listText).not.toMatch(/license_key_(?:hash|ciphertext|iv|auth_tag|encryption_version)/);
    expect(JSON.parse(listText).data.licenses[0].recoverable).toBe(true);

    const detail = await fetch(`${baseUrl}/admin/licenses/${generated.license_id}`, { headers: auth(adminToken) });
    const detailText = await detail.text();
    expect(detail.status).toBe(200);
    expect(detailText).not.toContain(generated.raw_key);
    expect(detailText).not.toMatch(/license_key(?:_hash|_ciphertext|_iv|_auth_tag|_encryption_version)?"/);
    expect(JSON.parse(detailText).data.license.recoverable).toBe(true);

    const inventoryResponse = await fetch(`${baseUrl}/admin/license-inventory`, { headers: auth(adminToken) });
    const inventoryText = await inventoryResponse.text();
    expect(inventoryResponse.status).toBe(200);
    expect(inventoryText).not.toContain(generated.raw_key);
    expect(inventoryText).not.toMatch(/license_key(?:_hash|_ciphertext|_iv|_auth_tag|_encryption_version)?"/);
  });

  it("keeps Admin reveal UI explicit and ephemeral without browser persistence", () => {
    const adminHtml = readFileSync("web/admin/index.html", "utf8");
    expect(adminHtml).toContain("Tampilkan License Key");
    expect(adminHtml).toContain("/reveal`");
    expect(adminHtml).toContain("clearRevealedLicenseKey()");
    expect(adminHtml).toContain("requestGeneration !== revealRequestGeneration");
    expect(adminHtml).not.toMatch(/(?:localStorage|sessionStorage)\.setItem\([^\n]*(?:license|key)/i);
  });

  it("authorizes explicit unlimited-total reveal, emits no-store, audits safely, and preserves state", async () => {
    const generated = generateOne();
    db.prepare("UPDATE licenses SET status = 'REVOKED' WHERE id = ?").run(generated.license_id);
    const before = db.prepare("SELECT * FROM licenses WHERE id = ?").get(generated.license_id);
    for (let index = 0; index < 3; index += 1) {
      const response = await fetch(`${baseUrl}/admin/licenses/${generated.license_id}/reveal`, {
        method: "POST", headers: auth(adminToken), body: "{}",
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("pragma")).toBe("no-cache");
      expect((await response.json()).data.license_key).toBe(generated.raw_key);
    }
    expect(db.prepare("SELECT * FROM licenses WHERE id = ?").get(generated.license_id)).toEqual(before);
    const logs = db.prepare("SELECT * FROM audit_logs WHERE action = 'LICENSE_KEY_REVEALED'").all() as any[];
    expect(logs).toHaveLength(3);
    expect(JSON.stringify(logs)).not.toContain(generated.raw_key);
    expect(JSON.stringify(logs)).not.toContain("ciphertext");
  });

  it("denies unauthenticated, non-Admin, missing, and hash-only reveal requests", async () => {
    const generated = generateOne();
    insertLegacy("lic_hash_only", "AM-PRO-AAAABBBB-11112222-33334444-55556666");
    expect((await fetch(`${baseUrl}/admin/licenses/${generated.license_id}/reveal`, { method: "POST" })).status).toBe(401);
    expect((await fetch(`${baseUrl}/admin/licenses/${generated.license_id}/reveal`, { method: "POST", headers: auth(userToken), body: "{}" })).status).toBe(403);
    expect((await fetch(`${baseUrl}/admin/licenses/missing/reveal`, { method: "POST", headers: auth(adminToken), body: "{}" })).status).toBe(404);
    const legacy = await fetch(`${baseUrl}/admin/licenses/lic_hash_only/reveal`, { method: "POST", headers: auth(adminToken), body: "{}" });
    expect(legacy.status).toBe(409);
    expect((await legacy.json()).error.code).toBe("LICENSE_KEY_NOT_RECOVERABLE");
  });

  it("rate-limits automated reveal frequency without a lifetime cap", async () => {
    const generated = generateOne();
    const secondAdmin = users.create({
      id: "usr_recovery_admin_2", provider: "google", provider_user_id: "recovery-admin-2",
      email: "recovery-admin-2@test.invalid", display_name: "Recovery Admin 2", avatar_url: null,
      role: "ADMIN", status: "ACTIVE", last_login_at: Date.now(),
    });
    const token = generateToken({ id: secondAdmin.id, email: secondAdmin.email, role: secondAdmin.role, status: secondAdmin.status });
    for (let index = 0; index < 20; index += 1) {
      expect((await fetch(`${baseUrl}/admin/licenses/${generated.license_id}/reveal`, { method: "POST", headers: auth(token), body: "{}" })).status).toBe(200);
    }
    const limited = await fetch(`${baseUrl}/admin/licenses/${generated.license_id}/reveal`, { method: "POST", headers: auth(token), body: "{}" });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
  });

  it("keeps hash-only and encrypted credentials usable through hash verification", () => {
    const generated = generateOne();
    const legacyRaw = "AM-PRO-ABCDEF12-34567890-ABCDEF12-34567890";
    insertLegacy("lic_hash_claim", legacyRaw);
    expect(licenses.findByRawKey(generated.raw_key)?.id).toBe(generated.license_id);
    expect(licenses.findByRawKey(legacyRaw)?.id).toBe("lic_hash_claim");
    expect(() => revealLicenseCredential(licenses.findById("lic_hash_claim")!)).toThrowError(/unavailable/i);
  });
});
