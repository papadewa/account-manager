import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { store, Group, Account } from "../desktop/electron/store.js";
import { getDatabaseDir } from "../desktop/electron/portable.js";

describe("Persistence & Recovery Resilience", () => {
  const jsonPath = path.join(getDatabaseDir(), "workspace-db.json");
  const backupPath = path.join(getDatabaseDir(), "workspace-db.backup.json");
  let realDbSnapshot: string | null = null;
  let realBackupSnapshot: string | null = null;

  beforeAll(() => {
    fs.mkdirSync(getDatabaseDir(), { recursive: true });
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

  it("recovers safely from backup if workspace-db.json is missing", () => {
    const testPayload = {
      groups: [{ id: "grp_rec_1", name: "Recoverable Group", url: "https://test.com", sort_order: 0, createdAt: 1000, updatedAt: 1000 }],
      accounts: [{ id: "acc_rec_1", groupId: "grp_rec_1", name: "Recovered Account", profileId: "prof_rec_1", createdAt: 1000, status: "profile_available" }],
      presets: []
    };
    fs.writeFileSync(backupPath, JSON.stringify(testPayload, null, 2), "utf-8");
    if (fs.existsSync(jsonPath)) fs.unlinkSync(jsonPath);

    // Call store.getAccounts() — should NOT create default groups, but recover from backup!
    const accounts = store.getAccounts();
    expect(accounts.length).toBe(1);
    expect(accounts[0].name).toBe("Recovered Account");
    expect(fs.existsSync(jsonPath)).toBe(true);
  });

  it("recovers safely from backup if workspace-db.json is corrupt/truncated", () => {
    const testPayload = {
      groups: [{ id: "grp_rec_2", name: "Corrupt Recovery Group", url: "https://test.com", sort_order: 0, createdAt: 2000, updatedAt: 2000 }],
      accounts: [{ id: "acc_rec_2", groupId: "grp_rec_2", name: "Account Saved From Corruption", profileId: "prof_rec_2", createdAt: 2000, status: "profile_available" }],
      presets: []
    };
    fs.writeFileSync(backupPath, JSON.stringify(testPayload, null, 2), "utf-8");
    fs.writeFileSync(jsonPath, "{ TRUNCATED INVALID JSON DATA...", "utf-8");

    // Call store.getAccounts() — should detect corrupt canonical and recover from backup!
    const accounts = store.getAccounts();
    expect(accounts.length).toBe(1);
    expect(accounts[0].name).toBe("Account Saved From Corruption");
  });

  it("updates backup file automatically on every successful save", () => {
    const groups = store.getGroups();
    expect(groups.length).toBeGreaterThan(0);
    const added = store.addAccount({
      id: "acc_backup_test",
      groupId: groups[0].id,
      name: "Backup Sync Account",
      profileId: `prof_sync_${Date.now()}`,
      createdAt: Date.now(),
      status: "profile_available"
    });

    expect(fs.existsSync(backupPath)).toBe(true);
    const backupContent = JSON.parse(fs.readFileSync(backupPath, "utf-8"));
    expect(backupContent.accounts.some((a: any) => a.id === "acc_backup_test")).toBe(true);

    store.deleteAccount("acc_backup_test");
  });
});
