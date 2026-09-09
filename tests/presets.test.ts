import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { store, Group, Account, Preset } from "../desktop/electron/store.js";
import { getDatabaseDir } from "../desktop/electron/portable.js";

describe("Phase 8.5 — Presets & Bulk Operations", () => {
  const jsonPath = path.join(getDatabaseDir(), "workspace-db.json");
  const backupPath = path.join(getDatabaseDir(), "workspace-db.backup.json");
  let realDbSnapshot: string | null = null;
  let realBackupSnapshot: string | null = null;

  beforeAll(() => {
    try {
      if (fs.existsSync(jsonPath)) realDbSnapshot = fs.readFileSync(jsonPath, "utf-8");
      if (fs.existsSync(backupPath)) realBackupSnapshot = fs.readFileSync(backupPath, "utf-8");
    } catch {}
  });

  afterAll(() => {
    try {
      if (realDbSnapshot !== null) {
        fs.writeFileSync(jsonPath, realDbSnapshot, "utf-8");
      }
      if (realBackupSnapshot !== null) {
        fs.writeFileSync(backupPath, realBackupSnapshot, "utf-8");
      }
    } catch {}
  });

  beforeEach(() => {
    // Ensure clean isolated test workspace
    const now = Date.now();
    const testGroups: Group[] = [
      { id: "grp_1", name: "Google Workspace", url: "https://google.com", sort_order: 0, createdAt: now, updatedAt: now },
      { id: "grp_2", name: "Canva Pro", url: "https://canva.com", sort_order: 1, createdAt: now + 1, updatedAt: now + 1 },
      { id: "grp_3", name: "Leonardo AI", url: "https://leonardo.ai", sort_order: 2, createdAt: now + 2, updatedAt: now + 2 },
    ];

    const testAccounts: Account[] = [
      { id: "acc_1", groupId: "grp_1", name: "Google Work 1", profileId: "prof_g1", createdAt: now },
      { id: "acc_2", groupId: "grp_1", name: "Google Work 2", profileId: "prof_g2", createdAt: now + 1 },
      { id: "acc_3", groupId: "grp_2", name: "Canva Design 1", profileId: "prof_c1", createdAt: now + 2 },
      { id: "acc_4", groupId: "grp_2", name: "Canva Design 2", profileId: "prof_c2", createdAt: now + 3 },
      { id: "acc_5", groupId: "grp_3", name: "Leo Art 1", profileId: "prof_l1", createdAt: now + 4 },
    ];

    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify({ groups: testGroups, accounts: testAccounts, presets: [] }, null, 2), "utf-8");
  });

  afterEach(() => {
    // No-op: do not delete the file here so real workspace data is restored cleanly in afterAll
  });

  describe("1. Preset CRUD Operations", () => {
    it("creates a new Preset with valid Group + Account references", () => {
      const preset = store.createPreset("Daily Work Routine", [
        { groupId: "grp_1", accountId: "acc_1" },
        { groupId: "grp_2", accountId: "acc_3" },
      ]);

      expect(preset).toBeDefined();
      expect(preset.id).toMatch(/^pst_/);
      expect(preset.name).toBe("Daily Work Routine");
      expect(preset.items).toHaveLength(2);
      expect(preset.items[0].group_id).toBe("grp_1");
      expect(preset.items[0].account_id).toBe("acc_1");
      expect(preset.items[1].group_id).toBe("grp_2");
      expect(preset.items[1].account_id).toBe("acc_3");
    });

    it("reads existing Presets correctly", () => {
      store.createPreset("Preset 1", [{ groupId: "grp_1", accountId: "acc_1" }]);
      store.createPreset("Preset 2", [{ groupId: "grp_2", accountId: "acc_3" }]);

      const list = store.getPresets();
      expect(list).toHaveLength(2);
      expect(list.some(p => p.name === "Preset 1")).toBe(true);
      expect(list.some(p => p.name === "Preset 2")).toBe(true);
    });

    it("renames an existing Preset without modifying underlying accounts or groups", () => {
      const created = store.createPreset("Old Name", [{ groupId: "grp_1", accountId: "acc_1" }]);
      const updated = store.updatePreset(created.id, { name: "New Luxury Name" });

      expect(updated.name).toBe("New Luxury Name");
      expect(updated.items).toHaveLength(1);

      // Verify groups and accounts are completely untouched
      const grp = store.getGroup("grp_1");
      const acc = store.getAccount("acc_1");
      expect(grp?.name).toBe("Google Workspace");
      expect(acc?.name).toBe("Google Work 1");
    });

    it("updates Preset membership", () => {
      const created = store.createPreset("Daily Set", [{ groupId: "grp_1", accountId: "acc_1" }]);
      
      const updated = store.updatePreset(created.id, {
        items: [
          { groupId: "grp_1", accountId: "acc_2" },
          { groupId: "grp_3", accountId: "acc_5" },
        ],
      });

      expect(updated.items).toHaveLength(2);
      expect(updated.items[0].account_id).toBe("acc_2");
      expect(updated.items[1].account_id).toBe("acc_5");
    });

    it("deletes a Preset without deleting underlying Groups or Accounts", () => {
      const created = store.createPreset("To Be Deleted", [{ groupId: "grp_1", accountId: "acc_1" }]);
      const success = store.deletePreset(created.id);
      expect(success).toBe(true);

      expect(store.getPreset(created.id)).toBeNull();
      expect(store.getGroup("grp_1")).not.toBeNull();
      expect(store.getAccount("acc_1")).not.toBeNull();
    });
  });

  describe("2. Preset Integrity & Membership Rules", () => {
    it("allows the same Account to belong to multiple Presets (does not clone data)", () => {
      const p1 = store.createPreset("Morning Routine", [{ groupId: "grp_1", accountId: "acc_1" }]);
      const p2 = store.createPreset("Evening Routine", [{ groupId: "grp_1", accountId: "acc_1" }]);

      expect(p1.items[0].account_id).toBe("acc_1");
      expect(p2.items[0].account_id).toBe("acc_1");

      // Verify there is still only 1 underlying account
      const accounts = store.getAccounts();
      expect(accounts.filter(a => a.id === "acc_1")).toHaveLength(1);
    });

    it("prevents duplicate PresetItem within the same Preset", () => {
      const preset = store.createPreset("Unique Test", [
        { groupId: "grp_1", accountId: "acc_1" },
        { groupId: "grp_1", accountId: "acc_1" }, // Duplicate
      ]);

      expect(preset.items).toHaveLength(1);
    });

    it("rejects invalid Group + Account combination (Account must belong to referenced Group)", () => {
      // acc_3 belongs to grp_2 (Canva), NOT grp_1 (Google)
      expect(() => {
        store.createPreset("Invalid Combination", [
          { groupId: "grp_1", accountId: "acc_3" }
        ]);
      }).toThrow(/does not belong to group/i);
    });

    it("adds and removes individual accounts from a Preset", () => {
      const preset = store.createPreset("Dynamic Preset", [{ groupId: "grp_1", accountId: "acc_1" }]);

      // Add account
      const withAdded = store.addAccountsToPreset(preset.id, [{ groupId: "grp_2", accountId: "acc_3" }]);
      expect(withAdded.items).toHaveLength(2);

      // Remove account
      const withRemoved = store.removeAccountFromPreset(preset.id, "acc_1");
      expect(withRemoved.items).toHaveLength(1);
      expect(withRemoved.items[0].account_id).toBe("acc_3");
    });
  });

  describe("3. Cascading Deletion & Relationship Cleanup", () => {
    it("deleting an Account removes all its references across Presets while leaving Presets intact", () => {
      store.createPreset("Preset A", [
        { groupId: "grp_1", accountId: "acc_1" },
        { groupId: "grp_2", accountId: "acc_3" },
      ]);
      store.createPreset("Preset B", [
        { groupId: "grp_1", accountId: "acc_1" },
        { groupId: "grp_3", accountId: "acc_5" },
      ]);

      // Delete acc_1
      store.deleteAccount("acc_1");

      const presets = store.getPresets();
      const pA = presets.find(p => p.name === "Preset A")!;
      const pB = presets.find(p => p.name === "Preset B")!;

      // Presets still exist
      expect(pA).toBeDefined();
      expect(pB).toBeDefined();

      // acc_1 removed from items
      expect(pA.items).toHaveLength(1);
      expect(pA.items[0].account_id).toBe("acc_3");

      expect(pB.items).toHaveLength(1);
      expect(pB.items[0].account_id).toBe("acc_5");
    });

    it("deleting a Group cascades to child Accounts and cleans all Preset references", () => {
      store.createPreset("Preset All", [
        { groupId: "grp_1", accountId: "acc_1" },
        { groupId: "grp_2", accountId: "acc_3" },
        { groupId: "grp_2", accountId: "acc_4" },
        { groupId: "grp_3", accountId: "acc_5" },
      ]);

      // Delete grp_2 (Canva) which owns acc_3 and acc_4
      store.deleteGroup("grp_2");

      // Verify grp_2 is deleted
      expect(store.getGroup("grp_2")).toBeNull();

      // Verify child accounts acc_3 and acc_4 are deleted
      expect(store.getAccount("acc_3")).toBeNull();
      expect(store.getAccount("acc_4")).toBeNull();

      // Verify remaining accounts are intact
      expect(store.getAccount("acc_1")).not.toBeNull();
      expect(store.getAccount("acc_5")).not.toBeNull();

      // Verify Preset All cleaned out grp_2 / acc_3 / acc_4 references
      const pAll = store.getPresets().find(p => p.name === "Preset All")!;
      expect(pAll.items).toHaveLength(2);
      expect(pAll.items[0].account_id).toBe("acc_1");
      expect(pAll.items[1].account_id).toBe("acc_5");
    });
  });

  describe("4. Bulk Operations (Accounts & Groups)", () => {
    it("bulkDeleteAccounts deletes multiple accounts and updates affected presets", () => {
      store.createPreset("Design Set", [
        { groupId: "grp_1", accountId: "acc_1" },
        { groupId: "grp_2", accountId: "acc_3" },
        { groupId: "grp_3", accountId: "acc_5" },
      ]);

      const res = store.bulkDeleteAccounts(["acc_1", "acc_3"]);
      expect(res.deletedCount).toBe(2);
      expect(res.affectedPresets).toContain("Design Set");

      const remainingAccounts = store.getAccounts();
      expect(remainingAccounts.some(a => a.id === "acc_1")).toBe(false);
      expect(remainingAccounts.some(a => a.id === "acc_3")).toBe(false);
      expect(remainingAccounts.some(a => a.id === "acc_5")).toBe(true);

      const preset = store.getPresets()[0];
      expect(preset.items).toHaveLength(1);
      expect(preset.items[0].account_id).toBe("acc_5");
    });

    it("bulkArchiveAccounts sets status to archived without deleting data", () => {
      const res = store.bulkArchiveAccounts(["acc_1", "acc_2"]);
      expect(res.archivedCount).toBe(2);

      const a1 = store.getAccount("acc_1");
      const a2 = store.getAccount("acc_2");
      const a3 = store.getAccount("acc_3");

      expect(a1?.status).toBe("archived");
      expect(a2?.status).toBe("archived");
      expect(a3?.status).not.toBe("archived");
    });

    it("bulkDeleteGroups cascade-deletes multiple groups and child accounts", () => {
      store.createPreset("Multi Group Preset", [
        { groupId: "grp_1", accountId: "acc_1" },
        { groupId: "grp_2", accountId: "acc_3" },
        { groupId: "grp_3", accountId: "acc_5" },
      ]);

      const res = store.bulkDeleteGroups(["grp_1", "grp_3"]);
      expect(res.deletedGroupsCount).toBe(2);
      expect(res.deletedAccountsCount).toBe(3); // acc_1, acc_2 (from grp_1), acc_5 (from grp_3)
      expect(res.affectedPresets).toContain("Multi Group Preset");

      const remainingGroups = store.getGroups();
      expect(remainingGroups).toHaveLength(1);
      expect(remainingGroups[0].id).toBe("grp_2");

      const remainingAccounts = store.getAccounts();
      expect(remainingAccounts).toHaveLength(2); // acc_3, acc_4 in grp_2

      const preset = store.getPresets()[0];
      expect(preset.items).toHaveLength(1);
      expect(preset.items[0].account_id).toBe("acc_3");
    });

    it("bulkArchiveGroups archives groups and their child accounts", () => {
      const res = store.bulkArchiveGroups(["grp_1"]);
      expect(res.archivedCount).toBe(1);

      const g1 = store.getGroup("grp_1");
      const a1 = store.getAccount("acc_1");
      const a2 = store.getAccount("acc_2");
      const a3 = store.getAccount("acc_3");

      expect(g1?.status).toBe("archived");
      expect(a1?.status).toBe("archived");
      expect(a2?.status).toBe("archived");
      expect(a3?.status).not.toBe("archived");
    });
  });

  describe("4. PRO Feature: Open Tab Active URL Preservation in Presets", () => {
    it("creates a Preset containing active URLs for open tabs", () => {
      const preset = store.createPreset("PRO Research Session", [
        { groupId: "grp_1", accountId: "acc_1", url: "https://google.com/search?q=account+manager" },
        { groupId: "grp_2", accountId: "acc_3", url: "https://canva.com/folder/projects" },
        { groupId: "grp_3", accountId: "acc_5" }, // Account without specific url
      ]);

      expect(preset).toBeDefined();
      expect(preset.items).toHaveLength(3);
      expect(preset.items[0].url).toBe("https://google.com/search?q=account+manager");
      expect(preset.items[1].url).toBe("https://canva.com/folder/projects");
      expect(preset.items[2].url).toBeUndefined();

      // Read back from store
      const retrieved = store.getPreset(preset.id);
      expect(retrieved?.items[0].url).toBe("https://google.com/search?q=account+manager");
      expect(retrieved?.items[1].url).toBe("https://canva.com/folder/projects");
      expect(retrieved?.items[2].url).toBeUndefined();
    });

    it("updates Preset items and preserves updated active tab URLs", () => {
      const created = store.createPreset("Initial Set", [
        { groupId: "grp_1", accountId: "acc_1" },
      ]);
      expect(created.items[0].url).toBeUndefined();

      const updated = store.updatePreset(created.id, {
        items: [
          { groupId: "grp_1", accountId: "acc_1", url: "https://mail.google.com/inbox" },
          { groupId: "grp_2", accountId: "acc_4", url: "https://canva.com/design/new" },
        ],
      });

      expect(updated.items).toHaveLength(2);
      expect(updated.items[0].url).toBe("https://mail.google.com/inbox");
      expect(updated.items[1].url).toBe("https://canva.com/design/new");
    });

    it("addAccountsToPreset adds items while preserving custom active tab URLs", () => {
      const created = store.createPreset("Append Set", [
        { groupId: "grp_1", accountId: "acc_1" },
      ]);

      const updated = store.addAccountsToPreset(created.id, [
        { groupId: "grp_2", accountId: "acc_3", url: "https://canva.com/templates" },
      ]);

      expect(updated.items).toHaveLength(2);
      expect(updated.items[0].url).toBeUndefined();
      expect(updated.items[1].url).toBe("https://canva.com/templates");
    });
  });

  describe("5. Rencana B: Support Saving Multiple Duplicate Tab Instances for the Same Profile", () => {
    it("saves multiple duplicate tabs of the same account with different URLs", () => {
      const preset = store.createPreset("Multi Tabs Different URLs", [
        { id: "psi_tab_1", groupId: "grp_1", accountId: "acc_1", url: "https://mail.google.com/mail/u/0/#inbox" },
        { id: "psi_tab_2", groupId: "grp_1", accountId: "acc_1", url: "https://calendar.google.com/calendar" },
      ]);

      expect(preset.items).toHaveLength(2);
      expect(preset.items[0].id).toBe("psi_tab_1");
      expect(preset.items[0].account_id).toBe("acc_1");
      expect(preset.items[0].url).toBe("https://mail.google.com/mail/u/0/#inbox");
      expect(preset.items[1].id).toBe("psi_tab_2");
      expect(preset.items[1].account_id).toBe("acc_1");
      expect(preset.items[1].url).toBe("https://calendar.google.com/calendar");

      // Verify retrieval from store
      const retrieved = store.getPreset(preset.id)!;
      expect(retrieved.items).toHaveLength(2);
      expect(retrieved.items[0].id).toBe("psi_tab_1");
      expect(retrieved.items[1].id).toBe("psi_tab_2");
    });

    it("saves multiple duplicate tabs of the same account with identical URLs", () => {
      const preset = store.createPreset("Multi Tabs Identical URLs", [
        { id: "psi_clone_1", groupId: "grp_1", accountId: "acc_1", url: "https://web.whatsapp.com" },
        { id: "psi_clone_2", groupId: "grp_1", accountId: "acc_1", url: "https://web.whatsapp.com" },
      ]);

      expect(preset.items).toHaveLength(2);
      expect(preset.items[0].id).toBe("psi_clone_1");
      expect(preset.items[1].id).toBe("psi_clone_2");
      expect(preset.items[0].account_id).toBe("acc_1");
      expect(preset.items[1].account_id).toBe("acc_1");
      expect(preset.items[0].url).toBe("https://web.whatsapp.com");
      expect(preset.items[1].url).toBe("https://web.whatsapp.com");
    });

    it("removes only the targeted duplicate tab instance by item.id", () => {
      const preset = store.createPreset("Targeted Removal", [
        { id: "psi_tab_a", groupId: "grp_1", accountId: "acc_1", url: "https://web.whatsapp.com" },
        { id: "psi_tab_b", groupId: "grp_1", accountId: "acc_1", url: "https://web.whatsapp.com" },
      ]);

      expect(preset.items).toHaveLength(2);

      // Remove specifically psi_tab_a
      const updated = store.removeAccountFromPreset(preset.id, "psi_tab_a");
      expect(updated.items).toHaveLength(1);
      expect(updated.items[0].id).toBe("psi_tab_b");
      expect(updated.items[0].account_id).toBe("acc_1");

      // Verify persistence
      const fromStore = store.getPreset(preset.id)!;
      expect(fromStore.items).toHaveLength(1);
      expect(fromStore.items[0].id).toBe("psi_tab_b");
    });

    it("falls back to removing by account_id for legacy presets without item.id", () => {
      const preset = store.createPreset("Legacy Removal", [
        { groupId: "grp_1", accountId: "acc_1" },
        { groupId: "grp_2", accountId: "acc_3" },
      ]);

      const updated = store.removeAccountFromPreset(preset.id, "acc_1");
      expect(updated.items).toHaveLength(1);
      expect(updated.items[0].account_id).toBe("acc_3");
    });
  });
});

