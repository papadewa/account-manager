import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "child_process";
import path from "path";
import fs from "fs";
import { 
  store, 
  ensureUniqueProfileId, 
  detectProfileIdConflicts, 
  validateAccountProfileIsolation 
} from "../desktop/electron/store";

describe("Phase 12.2A — Electron Runtime Security & Extension Isolation Gate", () => {
  describe("1. Runtime & Dependency Security Baseline", () => {
    it("runs on a supported patched Electron major (>= 43.0.0)", () => {
      const pkgPath = path.resolve(__dirname, "../package.json");
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const electronDep = pkg.devDependencies?.electron || "";
      expect(electronDep).toMatch(/\^?4[3-9]\./);
    });

    it("verifies installed Electron version and runtime metadata", () => {
      const electronPkgPath = path.resolve(__dirname, "../node_modules/electron/package.json");
      const electronPkg = JSON.parse(fs.readFileSync(electronPkgPath, "utf8"));
      const versionParts = electronPkg.version.split(".").map(Number);
      expect(versionParts[0]).toBeGreaterThanOrEqual(43);
    });
  });

  describe("2. Authoritative profileId Uniqueness & Non-Destructive Handling", () => {
    it("ensures candidate profileId is required and rejects empty string", () => {
      expect(() => ensureUniqueProfileId([], "")).toThrow("profileId is required");
      expect(() => ensureUniqueProfileId([], "   ")).toThrow("profileId is required");
    });

    it("rejects candidate profileId if already assigned to another account", () => {
      const accounts: any[] = [
        { id: "acc_1", name: "Account 1", profileId: "profile_001" },
        { id: "acc_2", name: "Account 2", profileId: "profile_002" },
      ];

      expect(() => ensureUniqueProfileId(accounts, "profile_001")).toThrow("DUPLICATE_PROFILE_ID");
      expect(() => ensureUniqueProfileId(accounts, "profile_002")).toThrow("DUPLICATE_PROFILE_ID");
      expect(() => ensureUniqueProfileId(accounts, "profile_003")).not.toThrow();
    });

    it("allows updating an account when retaining its existing profileId", () => {
      const accounts: any[] = [
        { id: "acc_1", name: "Account 1", profileId: "profile_001" },
        { id: "acc_2", name: "Account 2", profileId: "profile_002" },
      ];

      // Updating acc_1 with profile_001 should be permitted
      expect(() => ensureUniqueProfileId(accounts, "profile_001", "acc_1")).not.toThrow();
      // Updating acc_1 with profile_002 should be rejected
      expect(() => ensureUniqueProfileId(accounts, "profile_002", "acc_1")).toThrow("DUPLICATE_PROFILE_ID");
    });

    it("store.addAccount throws when adding an account with an existing profileId", () => {
      const groups = store.getGroups();
      const group = groups[0];
      const pid = `test_unique_${Date.now()}`;

      const created = store.addAccount({
        id: `acc_${Date.now()}_1`,
        groupId: group.id,
        name: "First Account",
        profileId: pid,
        createdAt: Date.now(),
      });

      expect(created.profileId).toBe(pid);

      // Attempting to add second account with identical profileId must throw
      expect(() => {
        store.addAccount({
          id: `acc_${Date.now()}_2`,
          groupId: group.id,
          name: "Second Account Collision",
          profileId: pid,
          createdAt: Date.now(),
        });
      }).toThrow("DUPLICATE_PROFILE_ID");

      // Cleanup
      store.deleteAccount(created.id);
    });

    it("store.updateAccount throws when changing profileId to an existing profileId", () => {
      const groups = store.getGroups();
      const group = groups[0];
      const pid1 = `test_unique_${Date.now()}_1`;
      const pid2 = `test_unique_${Date.now()}_2`;

      const acc1 = store.addAccount({
        id: `acc_${Date.now()}_a`,
        groupId: group.id,
        name: "Account A",
        profileId: pid1,
        createdAt: Date.now(),
      });

      const acc2 = store.addAccount({
        id: `acc_${Date.now()}_b`,
        groupId: group.id,
        name: "Account B",
        profileId: pid2,
        createdAt: Date.now(),
      });

      try {
        // Updating acc1 to keep pid1 is ok
        expect(() => store.updateAccount(acc1.id, { name: "Renamed A", profileId: pid1 })).not.toThrow();

        // Updating acc1 to use pid2 of acc2 must throw
        expect(() => store.updateAccount(acc1.id, { profileId: pid2 })).toThrow("DUPLICATE_PROFILE_ID");
      } finally {
        // Guaranteed cleanup even if assertions fail, to avoid polluting subsequent tests
        try { store.deleteAccount(acc1.id); } catch {}
        try { store.deleteAccount(acc2.id); } catch {}
      }
    });

    it("3. duplicate import rejected before commit (internal duplicate)", () => {
      const collidingPid = `import_dup_${Date.now()}`;
      const payload = {
        groups: [{ id: "grp_imp_1", name: "Imported Group", url: "https://example.com" }],
        accounts: [
          { id: "acc_imp_1", groupId: "grp_imp_1", name: "Import 1", profileId: collidingPid },
          { id: "acc_imp_2", groupId: "grp_imp_1", name: "Import 2 Collision", profileId: collidingPid },
        ],
        presets: []
      };

      expect(() => store.importDB(payload)).toThrow("DUPLICATE_PROFILE_ID");
    });

    it("4. active workspace remains unchanged after rejected import", () => {
      const snapshotBefore = store.exportDB();
      const accountsCountBefore = snapshotBefore.accounts.length;

      const collidingPid = `import_dup_${Date.now()}`;
      const invalidPayload = {
        groups: [{ id: "grp_imp_1", name: "Imported Group", url: "https://example.com" }],
        accounts: [
          { id: "acc_imp_1", groupId: "grp_imp_1", name: "Import 1", profileId: collidingPid },
          { id: "acc_imp_2", groupId: "grp_imp_1", name: "Import 2 Collision", profileId: collidingPid },
        ],
        presets: []
      };

      try {
        store.importDB(invalidPayload);
      } catch (err: any) {
        expect(err.code).toBe("DUPLICATE_PROFILE_ID");
        expect(err.conflicts).toBeDefined();
        expect(err.conflicts.length).toBeGreaterThanOrEqual(1);
        expect(err.conflicts[0].profileId).toBe(collidingPid);
      }

      const snapshotAfter = store.exportDB();
      // Delta-based check: count must be identical to before the failed import (no accounts added)
      expect(snapshotAfter.accounts.length).toBe(accountsCountBefore);
      // Full snapshot equality: groups, presets, etc. must also be unchanged
      expect(JSON.stringify(snapshotAfter)).toBe(JSON.stringify(snapshotBefore));
    });

    it("5. legacy duplicate detection does NOT rewrite profileId", () => {
      const legacyPid = "shared_legacy_profile_id_xyz";
      const rawLegacyAccounts: any[] = [
        { id: "acc_leg_1", groupId: "grp_1", name: "Legacy Account 1", profileId: legacyPid },
        { id: "acc_leg_2", groupId: "grp_1", name: "Legacy Account 2", profileId: legacyPid },
      ];

      const conflicts = detectProfileIdConflicts(rawLegacyAccounts);
      expect(conflicts.length).toBe(1);

      // Verify the accounts objects themselves are NOT rewritten
      expect(rawLegacyAccounts[0].profileId).toBe(legacyPid);
      expect(rawLegacyAccounts[1].profileId).toBe(legacyPid);
      expect(rawLegacyAccounts[0].profileId).toBe(rawLegacyAccounts[1].profileId);
    });

    it("6. legacy duplicate detection does NOT delete Accounts", () => {
      const legacyPid = "shared_legacy_profile_id_123";
      const rawLegacyAccounts: any[] = [
        { id: "acc_leg_a", groupId: "grp_1", name: "Legacy Account A", profileId: legacyPid },
        { id: "acc_leg_b", groupId: "grp_1", name: "Legacy Account B", profileId: legacyPid },
      ];

      const initialCount = rawLegacyAccounts.length;
      const conflicts = detectProfileIdConflicts(rawLegacyAccounts);
      expect(conflicts.length).toBe(1);

      // Invariant: no accounts deleted or merged
      expect(rawLegacyAccounts.length).toBe(initialCount);
      expect(rawLegacyAccounts.map(a => a.id)).toEqual(["acc_leg_a", "acc_leg_b"]);
    });

    it("7. legacy duplicate detection reports all affected Account IDs and names", () => {
      const legacyPid = "shared_legacy_profile_id_report";
      const rawLegacyAccounts: any[] = [
        { id: "acc_alpha", groupId: "grp_1", name: "Alpha", profileId: legacyPid },
        { id: "acc_beta", groupId: "grp_1", name: "Beta", profileId: legacyPid },
        { id: "acc_gamma", groupId: "grp_1", name: "Gamma", profileId: legacyPid },
      ];

      const conflicts = detectProfileIdConflicts(rawLegacyAccounts);
      expect(conflicts.length).toBe(1);
      const c = conflicts[0];
      expect(c.profileId).toBe(legacyPid);
      expect(c.accountIds).toEqual(["acc_alpha", "acc_beta", "acc_gamma"]);
      expect(c.accountNames).toEqual(["Alpha", "Beta", "Gamma"]);
    });

    it("8. no Chromium Data/Partitions contents are modified by detection", () => {
      // Detection only inspects in-memory data structures and performs zero filesystem operations
      const dataRoot = process.env.ACCOUNT_MANAGER_TEST_DATA_ROOT;
      if (!dataRoot) throw new Error("Test isolation violation: ACCOUNT_MANAGER_TEST_DATA_ROOT is required");
      const partitionsDir = path.join(dataRoot, "Partitions");
      const beforeExists = fs.existsSync(partitionsDir);
      let beforeEntries: string[] = [];
      if (beforeExists) {
        beforeEntries = fs.readdirSync(partitionsDir);
      }

      const sampleAccounts: any[] = [
        { id: "acc_dry_1", name: "Dry 1", profileId: "profile_dry_1" },
        { id: "acc_dry_2", name: "Dry 2", profileId: "profile_dry_1" },
      ];

      const conflicts = detectProfileIdConflicts(sampleAccounts);
      const validation = validateAccountProfileIsolation(sampleAccounts);

      expect(conflicts.length).toBe(1);
      expect(validation.safe).toBe(false);

      if (beforeExists) {
        const afterEntries = fs.readdirSync(partitionsDir);
        expect(afterEntries).toEqual(beforeEntries);
      }
    });

    it("9. valid unique workspace continues loading normally with SAFE status", () => {
      const cleanAccounts: any[] = [
        { id: "acc_ok_1", name: "Clean 1", profileId: "profile_ok_1" },
        { id: "acc_ok_2", name: "Clean 2", profileId: "profile_ok_2" },
      ];

      const validation = validateAccountProfileIsolation(cleanAccounts);
      expect(validation.status).toBe("SAFE");
      expect(validation.safe).toBe(true);
      expect(validation.conflicts).toEqual([]);
      expect(validation.conflictingAccountsCount).toBe(0);
      expect(validation.conflictingAccountIds).toEqual([]);
    });

    it("10. extension-isolation preflight reports unsafe when duplicates exist", () => {
      const duplicateAccounts: any[] = [
        { id: "acc_test_dup_1", name: "Account 1", profileId: "collision_profile" },
        { id: "acc_test_dup_2", name: "Account 2", profileId: "collision_profile" },
        { id: "acc_test_safe_3", name: "Account 3", profileId: "clean_profile" },
      ];

      const preflight = validateAccountProfileIsolation(duplicateAccounts);
      expect(preflight.status).toBe("PROFILE_ID_CONFLICT");
      expect(preflight.safe).toBe(false);
      expect(preflight.totalAccounts).toBe(3);
      expect(preflight.conflictingAccountsCount).toBe(2);
      expect(preflight.conflictingAccountIds).toContain("acc_test_dup_1");
      expect(preflight.conflictingAccountIds).toContain("acc_test_dup_2");
      expect(preflight.conflictingAccountIds).not.toContain("acc_test_safe_3");
      expect(preflight.conflicts[0].profileId).toBe("collision_profile");
      expect(preflight.conflicts[0].accountNames).toEqual(["Account 1", "Account 2"]);
    });
  });

  describe("3. Real Electron Two-Session Extension Isolation Gate", () => {
    it("executes the full real Electron isolation gate and certifies all security boundaries pass (100%)", () => {
      const runnerScript = path.resolve(__dirname, "run-real-electron-isolation.cjs");
      expect(fs.existsSync(runnerScript)).toBe(true);

      // Execute in real Electron runtime
      const electronPath = require("electron") as unknown as string;
      const result = spawnSync(electronPath, [runnerScript], {
        cwd: path.resolve(__dirname, ".."),
        encoding: "utf8",
        timeout: 90000,
      });

      if (result.status !== 0) {
        console.error("STDOUT:", result.stdout);
        console.error("STDERR:", result.stderr);
      }

      expect(result.status).toBe(0);

      // Verify gate results artifact
      const testRoot = process.env.ACCOUNT_MANAGER_TEST_ROOT;
      if (!testRoot) throw new Error("Test isolation violation: ACCOUNT_MANAGER_TEST_ROOT is required");
      const resultsFile = path.resolve(testRoot, "isolation-gate-results.json");
      expect(fs.existsSync(resultsFile)).toBe(true);
      const gateResults = JSON.parse(fs.readFileSync(resultsFile, "utf8"));

      expect(gateResults.failed).toBe(0);
      expect(gateResults.passed).toBeGreaterThanOrEqual(22);

      // Explicit assertion on all critical isolation guarantees
      const c = gateResults.checks;
      expect(c.sessions_distinct_instances.passed).toBe(true);
      expect(c.extension_loaded_session_a.passed).toBe(true);
      expect(c.extension_loaded_session_b.passed).toBe(true);
      expect(c.cookie_isolation_a_reads_a_only.passed).toBe(true);
      expect(c.cookie_isolation_b_reads_b_only.passed).toBe(true);
      expect(c.localstorage_isolation.passed).toBe(true);
      expect(c.indexeddb_isolation.passed).toBe(true);
      expect(c.extension_storage_isolation.passed).toBe(true);
      expect(c.extension_background_context_isolation.passed).toBe(true);
      expect(c.cross_session_tab_enumeration_blocked_a_cannot_see_b.passed).toBe(true);
      expect(c.cross_session_tab_enumeration_blocked_b_cannot_see_a.passed).toBe(true);
      expect(c.cross_session_navigation_blocked.passed).toBe(true);
      expect(c.cross_session_scripting_blocked.passed).toBe(true);
      expect(c.same_account_multi_tab_cookie_shared.passed).toBe(true);
      expect(c.same_account_multi_tab_localstorage_shared.passed).toBe(true);
      expect(c.same_account_multi_tab_extension_storage_shared.passed).toBe(true);
      expect(c.popup_session_partition_inherited.passed).toBe(true);
      expect(c.extension_id_deterministic_across_sessions.passed).toBe(true);
      expect(c.extension_storage_directory_scoped_to_partition.passed).toBe(true);
      expect(c.multi_session_smoke_10_sessions.passed).toBe(true);
    }, 120000);
  });
});
