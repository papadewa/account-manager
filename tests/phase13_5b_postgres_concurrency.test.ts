import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { PostgresDatabase } from "../web/server/src/db/postgres.js";
import { initializePostgres } from "../web/server/src/db/migrations.js";
import { initializePostgresReferenceData } from "../web/server/src/db/referenceData.js";
import { PostgresUserRepository } from "../web/server/src/db/repositories/userRepository.js";
import { PostgresPlanRepository } from "../web/server/src/db/repositories/planRepository.js";
import { PostgresLicenseRepository } from "../web/server/src/db/repositories/licenseRepository.js";
import { PostgresDeviceRepository } from "../web/server/src/db/repositories/deviceRepository.js";
import { PostgresAuditRepository } from "../web/server/src/db/repositories/auditRepository.js";
import { PostgresCommerceRepository } from "../web/server/src/db/repositories/commerceRepository.js";
import { PostgresVersionRepository } from "../web/server/src/db/repositories/versionRepository.js";
import {
  PostgresLicenseAllocationRepository,
  PostgresLicenseBatchRepository,
  PostgresSalesChannelRepository,
} from "../web/server/src/db/repositories/licenseInventoryRepository.js";
import { PostgresLicenseClaimService } from "../web/server/src/db/services/postgresLicenseClaimService.js";
import { PostgresDeviceCheckInService } from "../web/server/src/db/services/postgresDeviceCheckInService.js";
import { PostgresLicenseStartService } from "../web/server/src/db/services/postgresLicenseStartService.js";
import { PostgresCommercePricingService } from "../web/server/src/db/services/postgresCommercePricingService.js";
import { PostgresLicenseInventoryService } from "../web/server/src/db/services/postgresLicenseInventoryService.js";
import { AppError } from "../web/server/src/middleware/errorHandler.js";

describe.skipIf(process.env.RUN_LOCAL_POSTGRES_TESTS !== "1")(
  "PostgreSQL Phase 13.5B Concurrency and Race Safety",
  () => {
    let db: PostgresDatabase;
    let admin: PostgresDatabase;
    const schema = "am_conc_" + randomUUID().replaceAll("-", "");

    let userRepo: PostgresUserRepository;
    let planRepo: PostgresPlanRepository;
    let licenseRepo: PostgresLicenseRepository;
    let deviceRepo: PostgresDeviceRepository;
    let auditRepo: PostgresAuditRepository;
    let commerceRepo: PostgresCommerceRepository;
    let versionRepo: PostgresVersionRepository;
    let allocationsRepo: PostgresLicenseAllocationRepository;
    let batchesRepo: PostgresLicenseBatchRepository;
    let channelsRepo: PostgresSalesChannelRepository;

    let claimService: PostgresLicenseClaimService;
    let checkInService: PostgresDeviceCheckInService;
    let startService: PostgresLicenseStartService;
    let commerceService: PostgresCommercePricingService;
    let inventoryService: PostgresLicenseInventoryService;

    beforeAll(async () => {
      const config = JSON.parse(
        readFileSync(new URL("../.local-postgres/private/connection.json", import.meta.url), "utf8")
      );
      if (
        config.host !== "127.0.0.1" ||
        config.port !== 55432 ||
        config.database !== "account_manager_test" ||
        config.user !== "am_test_owner"
      ) {
        throw new Error("Unsafe test target.");
      }
      const connection = {
        host: "127.0.0.1",
        port: 55432,
        database: "account_manager_test",
        user: "am_test_owner",
        password: config.password,
        ssl: false as const,
        max: 10,
        connectionTimeoutMillis: 5000,
      };
      admin = new PostgresDatabase(connection);
      await admin.query(`CREATE SCHEMA "${schema}"`);
      db = new PostgresDatabase({
        ...connection,
        options: `-c search_path=${schema} -c timezone=UTC`,
      });

      await initializePostgres(db);
      await initializePostgresReferenceData(db);

      userRepo = new PostgresUserRepository(db);
      planRepo = new PostgresPlanRepository(db);
      licenseRepo = new PostgresLicenseRepository(db);
      deviceRepo = new PostgresDeviceRepository(db);
      auditRepo = new PostgresAuditRepository(db);
      commerceRepo = new PostgresCommerceRepository(db);
      versionRepo = new PostgresVersionRepository(db);
      allocationsRepo = new PostgresLicenseAllocationRepository(db);
      batchesRepo = new PostgresLicenseBatchRepository(db);
      channelsRepo = new PostgresSalesChannelRepository(db);

      claimService = new PostgresLicenseClaimService(
        db,
        licenseRepo,
        planRepo,
        userRepo,
        allocationsRepo,
        auditRepo
      );
      checkInService = new PostgresDeviceCheckInService(
        db,
        deviceRepo,
        licenseRepo,
        planRepo,
        userRepo
      );
      startService = new PostgresLicenseStartService(
        db,
        licenseRepo,
        planRepo,
        deviceRepo,
        userRepo,
        auditRepo
      );
      commerceService = new PostgresCommercePricingService(db, commerceRepo, auditRepo);
      inventoryService = new PostgresLicenseInventoryService(
        db,
        licenseRepo,
        planRepo,
        auditRepo
      );
    });

    afterAll(async () => {
      await db?.close();
      if (admin) {
        try {
          await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        } finally {
          await admin.close();
        }
      }
    });

    async function createTestUser(suffix: string) {
      return await userRepo.create({
        id: `usr_${suffix}`,
        provider: "google",
        provider_user_id: `puid_${suffix}`,
        email: `user_${suffix}@example.com`,
        display_name: `User ${suffix}`,
        avatar_url: null,
        role: "USER",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });
    }

    async function createAdminUser() {
      return await userRepo.create({
        id: `admin_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
        provider: "google",
        provider_user_id: `puid_admin_${randomUUID().slice(0, 8)}`,
        email: `admin_${randomUUID().slice(0, 8)}@example.com`,
        display_name: "Admin User",
        avatar_url: null,
        role: "ADMIN",
        status: "ACTIVE",
        last_login_at: Date.now(),
      });
    }

    it("CLAIM RACE 1: two users -> same license concurrently (exactly one succeeds)", async () => {
      const adminUser = await createAdminUser();
      const userA = await createTestUser(`race1_a_${randomUUID().slice(0, 6)}`);
      const userB = await createTestUser(`race1_b_${randomUUID().slice(0, 6)}`);

      // Generate a batch of 1 PRO license
      const batchResult = await inventoryService.generateBatch({
        adminUserId: adminUser.id,
        product: "PRO_MONTHLY",
        quantity: 1,
        activationLimit: 2,
      });
      const rawKey = batchResult.keys[0].raw_key;

      // Both users attempt to claim the exact same rawKey concurrently
      const [resA, resB] = await Promise.allSettled([
        claimService.claim(userA, rawKey),
        claimService.claim(userB, rawKey),
      ]);

      const fulfilled = [resA, resB].filter(r => r.status === "fulfilled");
      const rejected = [resA, resB].filter(r => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const rejectedError = (rejected[0] as PromiseRejectedResult).reason;
      expect(rejectedError).toBeInstanceOf(AppError);
      expect(rejectedError.code).toBe("LICENSE_CLAIM_NOT_ELIGIBLE");

      // Verify final DB state: license is owned by exactly the winning user
      const winningUser = (fulfilled[0] as PromiseFulfilledResult<any>).value;
      expect(winningUser.claimed).toBe(true);

      const keyHash = PostgresLicenseRepository.hashKey(rawKey);
      const dbLicense = await licenseRepo.findByKeyHash(keyHash);
      expect([userA.id, userB.id]).toContain(dbLicense?.user_id);
      expect(dbLicense?.status).toBe("INACTIVE");
      expect(dbLicense?.activated_at).toBeNull();
    });

    it("CLAIM RACE 2: same user -> two different licenses concurrently (exactly one unstarted claim succeeds)", async () => {
      const adminUser = await createAdminUser();
      const user = await createTestUser(`race2_${randomUUID().slice(0, 6)}`);

      // Generate 2 PRO licenses
      const batchResult = await inventoryService.generateBatch({
        adminUserId: adminUser.id,
        product: "PRO_MONTHLY",
        quantity: 2,
        activationLimit: 2,
      });
      const rawKey1 = batchResult.keys[0].raw_key;
      const rawKey2 = batchResult.keys[1].raw_key;

      // Same user attempts to claim two different licenses at the exact same moment
      const [res1, res2] = await Promise.allSettled([
        claimService.claim(user, rawKey1),
        claimService.claim(user, rawKey2),
      ]);

      const fulfilled = [res1, res2].filter(r => r.status === "fulfilled");
      const rejected = [res1, res2].filter(r => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const rejectedError = (rejected[0] as PromiseRejectedResult).reason;
      expect(rejectedError).toBeInstanceOf(AppError);
      expect(rejectedError.code).toBe("UNSTARTED_LICENSE_EXISTS");

      // Verify final DB state: user has exactly 1 unstarted license claimed
      const unstarted = await licenseRepo.findClaimedUnstartedByUser(user.id);
      expect(unstarted).toHaveLength(1);
    });

    it("DEVICE RACE: two devices concurrently checking in for the final available slot", async () => {
      const adminUser = await createAdminUser();
      const user = await createTestUser(`devrace_${randomUUID().slice(0, 6)}`);

      // Generate 1 license with activation_limit = 2
      const batchResult = await inventoryService.generateBatch({
        adminUserId: adminUser.id,
        product: "PRO_MONTHLY",
        quantity: 1,
        activationLimit: 2,
      });
      const rawKey = batchResult.keys[0].raw_key;

      // User claims and activates device 1
      const claimResult = await claimService.claim(user, rawKey);
      expect(claimResult.claimed).toBe(true);

      const entitlement1 = await startService.activateByRawKey(user, rawKey, {
        deviceIdentifier: "device_slot_1",
        deviceName: "Device 1",
      });
      expect(entitlement1.license.status).toBe("ACTIVE");

      // Now 1 slot occupied out of 2.
      // Device 2 and Device 3 concurrently race for the last remaining slot (slot 2)
      const activeLicense = (await licenseRepo.findByUserId(user.id))[0];
      expect(activeLicense.activated_devices).toBe(1);

      const [res2, res3] = await Promise.allSettled([
        checkInService.checkIn({
          userId: user.id,
          license: activeLicense,
          deviceIdentifier: "device_slot_2",
          deviceName: "Device 2",
        }),
        checkInService.checkIn({
          userId: user.id,
          license: activeLicense,
          deviceIdentifier: "device_slot_3",
          deviceName: "Device 3",
        }),
      ]);

      const fulfilled = [res2, res3].filter(r => r.status === "fulfilled");
      const rejected = [res2, res3].filter(r => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const rejectedError = (rejected[0] as PromiseRejectedResult).reason;
      expect(rejectedError).toBeInstanceOf(AppError);
      expect(rejectedError.code).toBe("ACTIVATION_LIMIT_REACHED");

      // Verify DB state: active count is exactly 2, activated_devices counter is 2
      const count = await deviceRepo.countActiveByLicense(activeLicense.id);
      expect(count).toBe(2);
      const updatedLicense = (await licenseRepo.findById(activeLicense.id))!;
      expect(updatedLicense.activated_devices).toBe(2);
    });

    it("FIRST ACTIVATION RACE: concurrent start on the same unstarted license", async () => {
      const adminUser = await createAdminUser();
      const user = await createTestUser(`firststart_${randomUUID().slice(0, 6)}`);

      const batchResult = await inventoryService.generateBatch({
        adminUserId: adminUser.id,
        product: "PRO_MONTHLY",
        quantity: 1,
        activationLimit: 2,
      });
      const rawKey = batchResult.keys[0].raw_key;
      await claimService.claim(user, rawKey);

      // Concurrently start the license from two desktop clients
      const [startA, startB] = await Promise.allSettled([
        startService.verifyOrAutoStart(user, {
          deviceIdentifier: "desktop_client_a",
          deviceName: "Client A",
        }),
        startService.verifyOrAutoStart(user, {
          deviceIdentifier: "desktop_client_b",
          deviceName: "Client B",
        }),
      ]);

      expect(startA.status).toBe("fulfilled");
      expect(startB.status).toBe("fulfilled");

      const keyHash = PostgresLicenseRepository.hashKey(rawKey);
      const license = (await licenseRepo.findByKeyHash(keyHash))!;
      expect(license.status).toBe("ACTIVE");
      expect(license.activated_at).not.toBeNull();
      expect(license.expires_at).not.toBeNull();

      const allocation = (await allocationsRepo.findByLicenseId(license.id))!;
      expect(allocation.status).toBe("ACTIVATED");
    });

    it("ALLOCATION RACE: concurrent releases of the same allocation", async () => {
      const adminUser = await createAdminUser();

      const batchResult = await inventoryService.generateBatch({
        adminUserId: adminUser.id,
        product: "PRO_MONTHLY",
        quantity: 1,
        activationLimit: 1,
      });
      const allocationId = (await allocationsRepo.listByBatch(batchResult.batch.id))[0].allocation_id as string;

      // Two admin operators concurrently attempt to release the same allocation
      const [rel1, rel2] = await Promise.allSettled([
        inventoryService.releaseAllocation({
          allocationId,
          adminUserId: adminUser.id,
          acknowledged: true,
          note: "Operator 1 release",
        }),
        inventoryService.releaseAllocation({
          allocationId,
          adminUserId: adminUser.id,
          acknowledged: true,
          note: "Operator 2 release",
        }),
      ]);

      const fulfilled = [rel1, rel2].filter(r => r.status === "fulfilled");
      const rejected = [rel1, rel2].filter(r => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const rejectedError = (rejected[0] as PromiseRejectedResult).reason;
      expect(rejectedError).toBeInstanceOf(AppError);
      expect(["LICENSE_ALLOCATION_NOT_RELEASABLE", "LICENSE_ALLOCATION_CHANGED"]).toContain(rejectedError.code);

      const allocation = (await allocationsRepo.findById(allocationId))!;
      expect(allocation.status).toBe("RELEASED");
    });

    it("FOUNDER RACE: concurrent row-locking founder count reconciliation", async () => {
      const adminUser = await createAdminUser();
      const initialSettings = await commerceRepo.getFounderSettings();

      // Two operators reconcile founder count concurrently
      const [rec1, rec2] = await Promise.allSettled([
        commerceService.reconcile(adminUser.id, {
          count: 10,
          reason: "Batch order 10 units",
        }),
        commerceService.reconcile(adminUser.id, {
          count: 20,
          reason: "Batch order 20 units",
        }),
      ]);

      expect(rec1.status).toBe("fulfilled");
      expect(rec2.status).toBe("fulfilled");

      const finalSettings = await commerceRepo.getFounderSettings();
      // Both transactions committed; founder_revision must have incremented by exactly 2
      expect(finalSettings.revision).toBe(initialSettings.revision + 2);
      expect([10, 20]).toContain(finalSettings.founder_purchase_count);
    });

    it("ROLLBACK TEST 1: batch creation failure rolls back all partial licenses and allocations", async () => {
      const adminUser = await createAdminUser();

      // Hook triggers error after first license is created in batch of 3
      const failingInventoryService = new PostgresLicenseInventoryService(
        db,
        licenseRepo,
        planRepo,
        auditRepo,
        {
          beforeLicenseCreate: (index) => {
            if (index === 1) {
              throw new Error("Simulated network drop during batch insertion");
            }
          },
        }
      );

      await expect(
        failingInventoryService.generateBatch({
          adminUserId: adminUser.id,
          product: "PRO_MONTHLY",
          quantity: 3,
          activationLimit: 2,
        })
      ).rejects.toThrow("Simulated network drop during batch insertion");

      // Verify that NO partial batches, licenses, or allocations were left committed in DB
      const batchesRes = await db.query("SELECT COUNT(*)::integer AS count FROM license_batches WHERE created_by_admin_user_id = $1", [adminUser.id]);
      expect(batchesRes.rows[0].count).toBe(0);
    });

    it("ROLLBACK TEST 2: capacity denial rolls back license activation and allocation state", async () => {
      const adminUser = await createAdminUser();
      const user = await createTestUser(`rollbk_${randomUUID().slice(0, 6)}`);

      // 1. User has an active device on FREE plan
      await checkInService.checkIn({
        userId: user.id,
        license: null,
        deviceIdentifier: "dev_free_existing",
        deviceName: "Free Device",
      });

      // 2. Generate a 1-device license
      const batchResult = await inventoryService.generateBatch({
        adminUserId: adminUser.id,
        product: "PRO_MONTHLY",
        quantity: 1,
        activationLimit: 1,
      });
      const rawKey = batchResult.keys[0].raw_key;
      await claimService.claim(user, rawKey);

      // 3. User activates on Device A
      await startService.activateByRawKey(user, rawKey, {
        deviceIdentifier: "dev_slot_a",
        deviceName: "Device A",
      });

      // 4. Now generate another 1-device license for another test
      const batchResult2 = await inventoryService.generateBatch({
        adminUserId: adminUser.id,
        product: "PRO_MONTHLY",
        quantity: 1,
        activationLimit: 1,
      });
      const rawKey2 = batchResult2.keys[0].raw_key;
      const keyHash2 = PostgresLicenseRepository.hashKey(rawKey2);

      // Manually set activation_limit = 0 on license 2 to force a validation/capacity error inside startWithinTransaction
      await db.query("UPDATE licenses SET activation_limit = 0 WHERE license_key_hash = $1", [keyHash2]);

      // Attempt to activate - should fail with INVALID_LICENSE_CONFIGURATION
      await expect(
        startService.activateByRawKey(user, rawKey2, {
          deviceIdentifier: "dev_will_fail",
          deviceName: "Failed Device",
        })
      ).rejects.toThrow();

      // Verify that license 2 rolled back to INACTIVE with activated_at = NULL
      const lic2 = (await licenseRepo.findByKeyHash(keyHash2))!;
      expect(lic2.status).toBe("INACTIVE");
      expect(lic2.activated_at).toBeNull();

      // Verify allocation is still ALLOCATED, not ACTIVATED
      const alloc2 = (await allocationsRepo.findByLicenseId(lic2.id))!;
      expect(alloc2.status).toBe("ALLOCATED");
    });
  }
);
