import { describe, it, expect } from "vitest";
import { EntitlementService } from "../web/server/src/services/entitlementService.js";
import { PlanRepository } from "../web/server/src/repositories/planRepository.js";
import Database from "better-sqlite3";
import { seedDefaultPlans, runMigrations } from "../web/server/src/database/migrations.js";
import { LicenseEntity } from "../shared/api-types.js";

describe("Phase 13D: Extension Management as a PRO Feature", () => {
  const db = new Database(":memory:");
  runMigrations(db);
  seedDefaultPlans(db);
  const planRepo = new PlanRepository(db);
  const entitlementService = new EntitlementService(planRepo);

  const testUser = {
    id: "user_test",
    email: "test@example.com",
    display_name: "Test User",
    role: "USER" as const,
  };

  it("assigns extension_management: false for FREE users", () => {
    const entitlement = entitlementService.resolveEntitlement({
      user: testUser,
      license: null,
      deviceId: "device_test_1",
    });

    expect(entitlement.license.plan).toBe("FREE");
    expect(entitlement.features.extension_management).toBe(false);
  });

  it("assigns extension_management: true for active PRO subscription users", () => {
    const proLicense: LicenseEntity = {
      id: "lic_pro_1",
      license_key_hash: "hash1",
      key_prefix: "PRO-",
      user_id: testUser.id,
      plan_id: "plan_pro_default",
      license_type: "SUBSCRIPTION",
      billing_cycle: "MONTHLY",
      status: "ACTIVE",
      activation_limit: 2,
      activated_devices: 1,
      activated_at: Date.now(),
      starts_at: Date.now(),
      expires_at: Date.now() + 30 * 86400000,
      created_at: Date.now(),
      updated_at: Date.now(),
    };

    const entitlement = entitlementService.resolveEntitlement({
      user: testUser,
      license: proLicense,
      deviceId: "device_test_1",
    });

    expect(entitlement.license.plan).toBe("PRO");
    expect(entitlement.features.extension_management).toBe(true);
  });

  it("assigns extension_management: true for active PRO LIFETIME users", () => {
    const lifetimeLicense: LicenseEntity = {
      id: "lic_life_1",
      license_key_hash: "hash2",
      key_prefix: "PRO-",
      user_id: testUser.id,
      plan_id: "plan_pro_default",
      license_type: "LIFETIME",
      billing_cycle: null,
      status: "ACTIVE",
      activation_limit: 2,
      activated_devices: 1,
      activated_at: Date.now(),
      starts_at: Date.now(),
      expires_at: null,
      created_at: Date.now(),
      updated_at: Date.now(),
    };

    const entitlement = entitlementService.resolveEntitlement({
      user: testUser,
      license: lifetimeLicense,
      deviceId: "device_test_1",
    });

    expect(entitlement.license.plan).toBe("PRO");
    expect(entitlement.features.extension_management).toBe(true);
  });

  it("reverts extension_management to false if PRO license is expired", () => {
    const expiredLicense: LicenseEntity = {
      id: "lic_pro_exp",
      license_key_hash: "hash3",
      key_prefix: "PRO-",
      user_id: testUser.id,
      plan_id: "plan_pro_default",
      license_type: "SUBSCRIPTION",
      billing_cycle: "MONTHLY",
      status: "EXPIRED",
      activation_limit: 2,
      activated_devices: 1,
      activated_at: Date.now() - 60 * 86400000,
      starts_at: Date.now() - 60 * 86400000,
      expires_at: Date.now() - 30 * 86400000,
      created_at: Date.now() - 60 * 86400000,
      updated_at: Date.now(),
    };

    const entitlement = entitlementService.resolveEntitlement({
      user: testUser,
      license: expiredLicense,
      deviceId: "device_test_1",
    });

    expect(entitlement.license.plan).toBe("FREE");
    expect(entitlement.features.extension_management).toBe(false);
  });
});
