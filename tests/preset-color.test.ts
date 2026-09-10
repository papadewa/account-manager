import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { store, Group, Account, getPresetEffectiveColor } from "../desktop/electron/store.js";
import { getDatabaseDir } from "../desktop/electron/portable.js";
import {
  PRESET_COLOR_TOKENS,
  PRESET_COLOR_STYLES,
  defaultPresetColorFor,
  isPresetColorToken,
  resolvePresetColor,
  type PresetColorToken,
} from "../shared/presetColor.js";
import {
  assertPresetId,
  buildPresetSnapshot,
  matchPresetTabIds,
} from "../desktop/electron/presetTabs.js";

// Phase H — Color-Coded Preset Tabs (unit-testable surface; Electron window
// behavior is covered by existing desktop suites + manual verification).
describe("Phase H — Preset color persistence & snapshot semantics", () => {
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
      if (realDbSnapshot !== null) fs.writeFileSync(jsonPath, realDbSnapshot, "utf-8");
      if (realBackupSnapshot !== null) fs.writeFileSync(backupPath, realBackupSnapshot, "utf-8");
    } catch {}
  });

  beforeEach(() => {
    const now = Date.now();
    const testGroups: Group[] = [
      { id: "grp_1", name: "Google", url: "https://google.com", sort_order: 0, createdAt: now, updatedAt: now },
      { id: "grp_2", name: "Canva", url: "https://canva.com", sort_order: 1, createdAt: now + 1, updatedAt: now + 1 },
    ];
    const testAccounts: Account[] = [
      { id: "acc_1", groupId: "grp_1", name: "Work", profileId: "prof_g1", createdAt: now },
      { id: "acc_2", groupId: "grp_2", name: "Design", profileId: "prof_c1", createdAt: now + 1 },
    ];
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify({ groups: testGroups, accounts: testAccounts, presets: [] }, null, 2), "utf-8");
  });

  function readRaw(): any {
    return JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
  }

  it("1. creates a preset with an explicit valid color", () => {
    const p = store.createPreset("Morning", [{ groupId: "grp_1", accountId: "acc_1" }], { color: "emerald" });
    expect(p.color).toBe("emerald");
    expect(store.getPreset(p.id)?.color).toBe("emerald");
  });

  it("2. updates a preset color", () => {
    const p = store.createPreset("Morning", [{ groupId: "grp_1", accountId: "acc_1" }], { color: "emerald" });
    const updated = store.updatePreset(p.id, { color: "rose" });
    expect(updated.color).toBe("rose");
  });

  it("3. rejects invalid colors without persisting anything", () => {
    expect(() => store.createPreset("Bad", [{ groupId: "grp_1", accountId: "acc_1" }], { color: "#10B981" })).toThrow(/Invalid preset color/);
    expect(() => store.createPreset("Bad2", [{ groupId: "grp_1", accountId: "acc_1" }], { color: "red" })).toThrow();
    const p = store.createPreset("Ok", [{ groupId: "grp_1", accountId: "acc_1" }], { color: "blue" });
    expect(() => store.updatePreset(p.id, { name: "Renamed", color: "not-a-token" })).toThrow(/Invalid preset color/);
    // whole patch rejected: disk state unchanged
    expect(store.getPreset(p.id)?.name).toBe("Ok");
    expect(store.getPreset(p.id)?.color).toBe("blue");
  });

  it("4. legacy presets without color load safely", () => {
    const raw = readRaw();
    raw.presets.push({ id: "pst_legacy1", name: "Legacy", items: [], createdAt: 1, updatedAt: 1 });
    fs.writeFileSync(jsonPath, JSON.stringify(raw), "utf-8");
    const list = store.getPresets();
    expect(list.some(p => p.id === "pst_legacy1")).toBe(true);
    expect(store.getPreset("pst_legacy1")?.color).toBeUndefined();
  });

  it("5. deterministic default is stable, bounded and id-derived", () => {
    const a = defaultPresetColorFor("pst_abc123");
    expect(defaultPresetColorFor("pst_abc123")).toBe(a);
    expect(PRESET_COLOR_TOKENS).toContain(a);
    // distribution sanity across sample ids (no single-token collapse)
    const seen = new Set(Array.from({ length: 64 }, (_, i) => defaultPresetColorFor(`pst_seed_${i}`)));
    expect(seen.size).toBeGreaterThan(1);
  });

  it("6. only the eight approved tokens validate", () => {
    expect(PRESET_COLOR_TOKENS).toHaveLength(8);
    for (const t of ["violet", "emerald", "cyan", "amber", "rose", "blue", "pink", "gold"]) {
      expect(isPresetColorToken(t)).toBe(true);
      const p = store.createPreset(`P ${t}`, [{ groupId: "grp_1", accountId: "acc_1" }], { color: t });
      expect(p.color).toBe(t);
    }
    for (const bad of ["#10B981", "red", "", null, undefined, 42, "EMERALD", " emerald "]) {
      expect(isPresetColorToken(bad)).toBe(false);
    }
    // palette map covers every token (single canonical mapping)
    for (const t of PRESET_COLOR_TOKENS) {
      expect(PRESET_COLOR_STYLES[t].dot).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it("7. preset:open snapshot carries id, name and effective color", () => {
    const p = store.createPreset("Work", [{ groupId: "grp_1", accountId: "acc_1" }], { color: "emerald" });
    const snap = buildPresetSnapshot(p);
    expect(snap).toEqual({ presetId: p.id, presetName: "Work", presetColor: "emerald" });
  });

  it("8. snapshot falls back to deterministic default for legacy presets", () => {
    const snap = buildPresetSnapshot({ id: "pst_legacy1", name: "Legacy" } as any);
    expect(snap.presetId).toBe("pst_legacy1");
    expect(snap.presetColor).toBe(defaultPresetColorFor("pst_legacy1"));
  });

  it("9. snapshot color semantics: existing tabs keep old color", () => {
    const p = store.createPreset("Work", [{ groupId: "grp_1", accountId: "acc_1" }], { color: "emerald" });
    const tab1 = { ...buildPresetSnapshot(p) };
    const tab2 = { ...buildPresetSnapshot(p) };
    store.updatePreset(p.id, { color: "rose" });
    const reopened = store.getPreset(p.id)!;
    const tab3 = { ...buildPresetSnapshot(reopened) };
    const tab4 = { ...buildPresetSnapshot(reopened) };
    expect([tab1.presetColor, tab2.presetColor]).toEqual(["emerald", "emerald"]);
    expect([tab3.presetColor, tab4.presetColor]).toEqual(["rose", "rose"]);
  });

  it("10. snapshot name semantics: rename does not rewrite open tabs", () => {
    const p = store.createPreset("Work", [{ groupId: "grp_1", accountId: "acc_1" }]);
    const before = buildPresetSnapshot(p);
    store.updatePreset(p.id, { name: "Work 2" });
    const after = buildPresetSnapshot(store.getPreset(p.id)!);
    expect(before.presetName).toBe("Work");
    expect(after.presetName).toBe("Work 2");
  });

  it("11. close-by-preset matches by presetId only", () => {
    const tabs = [
      { id: "tab_1", presetId: "pst_aaa" },
      { id: "tab_2", presetName: "Social" } as any, // no presetId: manual tab
      { id: "tab_3", presetId: "pst_aaa" },
      { id: "tab_4", presetId: "pst_bbb" },
    ];
    expect(matchPresetTabIds(tabs, "pst_aaa")).toEqual(["tab_1", "tab_3"]);
  });

  it("12. duplicate preset names remain independent", () => {
    const a = store.createPreset("Social", [{ groupId: "grp_1", accountId: "acc_1" }]);
    const b = store.createPreset("Social", [{ groupId: "grp_2", accountId: "acc_2" }]);
    expect(a.id).not.toBe(b.id);
    const tabs = [
      { id: "tab_1", presetId: a.id },
      { id: "tab_2", presetId: b.id },
    ];
    expect(matchPresetTabIds(tabs, a.id)).toEqual(["tab_1"]);
    expect(matchPresetTabIds(tabs, b.id)).toEqual(["tab_2"]);
  });

  it("13. same colors remain independently closeable", () => {
    const a = store.createPreset("A", [{ groupId: "grp_1", accountId: "acc_1" }], { color: "emerald" });
    const b = store.createPreset("B", [{ groupId: "grp_2", accountId: "acc_2" }], { color: "emerald" });
    const tabs = [
      { id: "tab_1", presetId: a.id, presetColor: "emerald" as PresetColorToken },
      { id: "tab_2", presetId: b.id, presetColor: "emerald" as PresetColorToken },
    ];
    expect(matchPresetTabIds(tabs, a.id)).toEqual(["tab_1"]);
  });

  it("14. deleted-preset tabs remain safely matchable via snapshot", () => {
    const p = store.createPreset("Temp", [{ groupId: "grp_1", accountId: "acc_1" }]);
    const snap = buildPresetSnapshot(p);
    expect(store.deletePreset(p.id)).toBe(true);
    expect(store.getPreset(p.id)).toBeNull();
    // snapshot outlives the record; matching needs no store lookup
    expect(matchPresetTabIds([{ id: "tab_9", presetId: snap.presetId }], snap.presetId)).toEqual(["tab_9"]);
    expect(snap.presetName).toBe("Temp");
  });

  it("15. match results preserve order including a hypothetical active tab", () => {
    const tabs = [
      { id: "tab_1", presetId: "pst_x" },
      { id: "tab_2", presetId: "pst_x" },
      { id: "tab_3" },
    ];
    // active-tab fallback itself is unchanged closeTab logic; matching must include the active id
    expect(matchPresetTabIds(tabs, "pst_x")).toEqual(["tab_1", "tab_2"]);
  });

  it("16. entitlement capacity rules are unchanged by color", () => {
    const p = store.createPreset("Only", [{ groupId: "grp_1", accountId: "acc_1" }], { color: "gold", maxPresets: 1 } as any);
    expect(p.color).toBe("gold");
    expect(() => store.createPreset("Second", [{ groupId: "grp_1", accountId: "acc_1" }], { maxPresets: 1 } as any)).toThrow(/limit reached/i);
  });

  it("17. malformed IPC presetIds are rejected", () => {
    for (const bad of ["", "tab_1", "pst_../x", "pst_a/b", 42, null, undefined, "pst_", "PST_ABC"]) {
      expect(() => assertPresetId(bad)).toThrow(/Invalid preset id/);
    }
    expect(assertPresetId("pst_abc123")).toBe("pst_abc123");
  });

  it("18b. UI wires preset color end-to-end via the canonical map (source contract)", () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), "desktop", "src", "App.tsx"), "utf-8");
    // picker renders all tokens with selected state, backed by the shared map
    expect(appSrc).toContain("PRESET_COLOR_TOKENS.map");
    expect(appSrc).toContain("role=\"radiogroup\"");
    // tab accent only for preset-origin tabs, via allowlist map (no raw token in CSS)
    expect(appSrc).toContain("presetAccent(tab)");
    expect(appSrc).not.toMatch(/backgroundColor:\s*tab\.presetColor/);
    expect(appSrc).not.toMatch(/style=\{\{[^}]*presetColor/);
    // tooltip from snapshot name, title attribute (React-escaped)
    expect(appSrc).toContain("Preset: ${tab.presetName");
    // context action gated on presetId, dispatched with presetId only
    expect(appSrc).toContain("tabsCloseByPreset(tab.presetId)");
    expect(appSrc).toContain("Tutup Semua Tab dari Preset Ini");
    // no accent for manual tabs: accent helper returns null without presetId
    expect(appSrc).toContain("if (!tab.presetId) return null");
  });

  it("18. effective color resolves stored-first, default otherwise", () => {
    expect(getPresetEffectiveColor({ id: "pst_1", color: "cyan" })).toBe("cyan");
    expect(getPresetEffectiveColor({ id: "pst_1" })).toBe(defaultPresetColorFor("pst_1"));
    expect(getPresetEffectiveColor({ id: "pst_1", color: "#fff" })).toBe(defaultPresetColorFor("pst_1"));
    expect(resolvePresetColor(undefined, "pst_1")).toBe(defaultPresetColorFor("pst_1"));
  });
});
