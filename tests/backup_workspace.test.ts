import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { store, Group, Account, Preset } from "../desktop/electron/store.js";
import { getDatabaseDir } from "../desktop/electron/portable.js";
import { exportWorkspace, importPreview, importWorkspace } from "../desktop/electron/backup/index.js";

// Mock electron dialog and app
vi.mock("electron", () => {
  let savePath = "";
  return {
    app: {
      getVersion: () => "1.0.0",
      getPath: (name: string) => os.tmpdir(),
    },
    dialog: {
      showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: savePath })),
      showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [savePath] })),
      __setSavePath: (p: string) => { savePath = p; }
    }
  };
});

describe("Backup Subsystem — Export & Import Workspace (.awmbackup)", () => {
  const jsonPath = path.join(getDatabaseDir(), "workspace-db.json");
  const backupPath = path.join(getDatabaseDir(), "workspace-db.backup.json");
  let realDbSnapshot: string | null = null;
  let realBackupSnapshot: string | null = null;
  const tempFiles: string[] = [];

  beforeAll(() => {
    try {
      if (fs.existsSync(jsonPath)) realDbSnapshot = fs.readFileSync(jsonPath, "utf-8");
      if (fs.existsSync(backupPath)) realBackupSnapshot = fs.readFileSync(backupPath, "utf-8");
    } catch {}
  });

  afterAll(() => {
    try {
      if (realDbSnapshot !== null) fs.writeFileSync(jsonPath, realDbSnapshot, "utf-8");
      if (realBackupSnapshot !== null) fs.writeFileSync(backupPath, realBackupSnapshot, "utf-8");
    } catch {}
    // Clean temp files
    tempFiles.forEach(f => {
      try { if (fs.existsSync(f)) fs.rmSync(f, { recursive: true, force: true }); } catch {}
    });
  });

  beforeEach(() => {
    const now = Date.now();
    const testGroups: Group[] = [
      { id: "grp_work", name: "Work Services", url: "https://workspace.google.com", sort_order: 0, createdAt: now, updatedAt: now },
      { id: "grp_design", name: "Design Canva", url: "https://canva.com", sort_order: 1, createdAt: now + 1, updatedAt: now + 1 },
    ];
    const testAccounts: Account[] = [
      { id: "acc_w1", groupId: "grp_work", name: "Work User 1", profileId: "prof_w1", notes: "Use password manager to login", createdAt: now },
      { id: "acc_d1", groupId: "grp_design", name: "Canva Pro 1", profileId: "prof_d1", createdAt: now + 1 },
    ];

    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify({ groups: testGroups, accounts: testAccounts, presets: [] }, null, 2), "utf-8");

    // Add preset
    store.createPreset("Daily Setup", [
      { groupId: "grp_work", accountId: "acc_w1" },
      { groupId: "grp_design", accountId: "acc_d1" },
    ]);
  });

  it("1. exports workspace including groups, accounts, and presets", async () => {
    const electron = await import("electron");
    const outPath = path.join(os.tmpdir(), `test_export_${Date.now()}.awmbackup`);
    tempFiles.push(outPath);
    (electron.dialog as any).__setSavePath(outPath);

    const res = await exportWorkspace({} as any);
    expect(res.canceled).toBe(false);
    expect(res.groups).toBe(2);
    expect(res.accounts).toBe(2);
    expect(res.presets).toBe(1);
    expect(fs.existsSync(outPath)).toBe(true);

    const exportedData = JSON.parse(fs.readFileSync(outPath, "utf-8"));
    expect(exportedData.format).toBe("ai-workspace-manager");
    expect(exportedData.version).toBe(1);
    expect(exportedData.groups).toHaveLength(2);
    expect(exportedData.accounts).toHaveLength(2);
    expect(exportedData.presets).toHaveLength(1);
    expect(exportedData.presets[0].name).toBe("Daily Setup");
    // Verify notes containing 'password' did not trigger false-positive validation error
    expect(exportedData.accounts[0].notes).toBe("Use password manager to login");
  });

  it("2. previews backup file and returns counts", async () => {
    const testFile = path.join(os.tmpdir(), `test_preview_${Date.now()}.awmbackup`);
    tempFiles.push(testFile);

    const backupPayload = {
      format: "ai-workspace-manager",
      version: 1,
      createdAt: new Date().toISOString(),
      appVersion: "1.0.0",
      groups: [{ id: "grp_ext", name: "External Group", url: "https://github.com", sort_order: 0 }],
      accounts: [{ id: "acc_ext", groupId: "grp_ext", name: "Ext Acc", profileId: "prof_ext" }],
      presets: [{ id: "pst_ext", name: "Dev Preset", items: [] }],
      settings: {}
    };
    fs.writeFileSync(testFile, JSON.stringify(backupPayload, null, 2), "utf-8");

    const preview = await importPreview(testFile);
    expect(preview.groups).toBe(1);
    expect(preview.accounts).toBe(1);
    expect(preview.presets).toBe(1);
    expect(preview.format).toBe("ai-workspace-manager");
  });

  it("3. imports workspace with skip strategy for existing entities", async () => {
    const testFile = path.join(os.tmpdir(), `test_import_skip_${Date.now()}.awmbackup`);
    tempFiles.push(testFile);

    const backupPayload = {
      format: "ai-workspace-manager",
      version: 1,
      createdAt: new Date().toISOString(),
      appVersion: "1.0.0",
      groups: [
        { id: "grp_work", name: "Work Services Modified", url: "https://modified.google.com", sort_order: 0 },
        { id: "grp_new", name: "New Group", url: "https://newsite.com", sort_order: 5 }
      ],
      accounts: [
        { id: "acc_w1", groupId: "grp_work", name: "Work User 1 Modified", profileId: "prof_w1" },
        { id: "acc_new1", groupId: "grp_new", name: "New Acc 1", profileId: "prof_new1" }
      ],
      presets: [
        { id: "pst_new", name: "Imported Preset", items: [{ group_id: "grp_new", account_id: "acc_new1" }] }
      ],
      settings: {}
    };
    fs.writeFileSync(testFile, JSON.stringify(backupPayload, null, 2), "utf-8");

    const result = await importWorkspace(testFile, { group: "skip", account: "skip", preset: "skip" }, {} as any);
    expect(result.success).toBe(true);

    // Existing group name should NOT be modified due to "skip"
    const currentGroups = store.getGroups();
    const workGroup = currentGroups.find(g => g.id === "grp_work");
    expect(workGroup?.name).toBe("Work Services"); // Unchanged

    // New group should have been added
    const newGroup = currentGroups.find(g => g.name === "New Group");
    expect(newGroup).toBeDefined();

    // New preset should have been imported
    const presets = store.getPresets();
    const importedPreset = presets.find(p => p.name === "Imported Preset");
    expect(importedPreset).toBeDefined();
    expect(importedPreset?.items).toHaveLength(1);
  });

  it("4. imports workspace with replace strategy", async () => {
    const testFile = path.join(os.tmpdir(), `test_import_replace_${Date.now()}.awmbackup`);
    tempFiles.push(testFile);

    const backupPayload = {
      format: "ai-workspace-manager",
      version: 1,
      createdAt: new Date().toISOString(),
      appVersion: "1.0.0",
      groups: [
        { id: "grp_work", name: "Work Services Replaced", url: "https://workspace.google.com", sort_order: 0 }
      ],
      accounts: [
        { id: "acc_w1", groupId: "grp_work", name: "Work User Replaced", profileId: "prof_w1" }
      ],
      presets: [
        { id: "pst_replaced", name: "Daily Setup", items: [{ group_id: "grp_work", account_id: "acc_w1" }] }
      ],
      settings: {}
    };
    fs.writeFileSync(testFile, JSON.stringify(backupPayload, null, 2), "utf-8");

    const result = await importWorkspace(testFile, { group: "replace", account: "replace", preset: "replace" }, {} as any);
    expect(result.success).toBe(true);

    const workGroup = store.getGroups().find(g => g.id === "grp_work");
    expect(workGroup?.name).toBe("Work Services Replaced");

    const workAccount = store.getAccounts().find(a => a.id === "acc_w1");
    expect(workAccount?.name).toBe("Work User Replaced");
  });
});
