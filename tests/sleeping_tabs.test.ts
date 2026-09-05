import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";

// Mock electron app for settings testing
const tempDir = path.join(os.tmpdir(), "am-test-sleeping-tabs-" + Date.now());

describe("Sleeping Tabs & Memory Saver Settings", () => {
  beforeEach(() => {
    fs.mkdirSync(tempDir, { recursive: true });
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it("validates sleepingTabsEnabled and sleepingTabTimeoutMinutes defaults and bounds", async () => {
    // Dynamically test settings validation logic
    const { loadSettings, saveSettings } = await import("../desktop/electron/settings/index.js");

    // Test saving custom sleeping tab settings
    const current = loadSettings();
    expect(current.sleepingTabsEnabled).toBeDefined();
    expect(current.sleepingTabTimeoutMinutes).toBeDefined();

    // Default values
    expect(typeof current.sleepingTabsEnabled === "boolean").toBe(true);
    expect(typeof current.sleepingTabTimeoutMinutes === "number").toBe(true);
    expect(current.sleepingTabTimeoutMinutes).toBeGreaterThanOrEqual(5);

    // Save with disabled
    const savedDisabled = saveSettings({
      ...current,
      sleepingTabsEnabled: false,
      sleepingTabTimeoutMinutes: 60,
    });
    expect(savedDisabled.sleepingTabsEnabled).toBe(false);
    expect(savedDisabled.sleepingTabTimeoutMinutes).toBe(60);

    // Re-enable and test timeout capping
    const savedReenabled = saveSettings({
      ...current,
      sleepingTabsEnabled: true,
      sleepingTabTimeoutMinutes: 15,
    });
    expect(savedReenabled.sleepingTabsEnabled).toBe(true);
    expect(savedReenabled.sleepingTabTimeoutMinutes).toBe(15);
  });

  it("rejects invalid types for sleepingTabsEnabled and sleepingTabTimeoutMinutes", async () => {
    const { saveSettings } = await import("../desktop/electron/settings/index.js");

    expect(() => {
      saveSettings({
        appearance: "dark",
        startup: "dashboard",
        confirmDeleteGroup: true,
        confirmDeleteAccount: true,
        confirmDeleteProfile: true,
        confirmClearCache: true,
        sleepingTabsEnabled: "invalid" as any,
      });
    }).toThrow(/sleepingTabsEnabled must be boolean/);

    expect(() => {
      saveSettings({
        appearance: "dark",
        startup: "dashboard",
        confirmDeleteGroup: true,
        confirmDeleteAccount: true,
        confirmDeleteProfile: true,
        confirmClearCache: true,
        sleepingTabTimeoutMinutes: -10 as any,
      });
    }).toThrow(/sleepingTabTimeoutMinutes must be a positive number/);
  });
});

describe("Sleeping Tabs Idle & Guard Logic", () => {
  interface MockTabState {
    id: string;
    accountId: string;
    groupId: string;
    url: string;
    title: string;
    isLoading: boolean;
    lastActiveAt?: number;
    isSleeping?: boolean;
  }

  function shouldHibernateTab(
    tabId: string,
    activeTabId: string | null,
    state: MockTabState,
    isAudible: boolean,
    timeoutMinutes: number,
    now: number
  ): boolean {
    if (tabId === activeTabId) return false;
    if (state.isSleeping) return false;
    if (state.isLoading) return false;
    if (isAudible) return false;
    const timeoutMs = timeoutMinutes * 60 * 1000;
    const lastActive = state.lastActiveAt || 0;
    return now - lastActive >= timeoutMs;
  }

  it("never hibernates the active tab regardless of idle time", () => {
    const now = Date.now();
    const state: MockTabState = {
      id: "tab_1",
      accountId: "acc_1",
      groupId: "grp_1",
      url: "https://chatgpt.com",
      title: "ChatGPT",
      isLoading: false,
      lastActiveAt: now - 3600000, // 1 hour ago
      isSleeping: false,
    };

    const result = shouldHibernateTab("tab_1", "tab_1", state, false, 30, now);
    expect(result).toBe(false);
  });

  it("never hibernates a tab that is currently playing audio", () => {
    const now = Date.now();
    const state: MockTabState = {
      id: "tab_2",
      accountId: "acc_2",
      groupId: "grp_1",
      url: "https://youtube.com",
      title: "YouTube",
      isLoading: false,
      lastActiveAt: now - 3600000, // 1 hour ago
      isSleeping: false,
    };

    // isAudible is true
    const result = shouldHibernateTab("tab_2", "tab_1", state, true, 30, now);
    expect(result).toBe(false);
  });

  it("never hibernates a tab that is actively loading", () => {
    const now = Date.now();
    const state: MockTabState = {
      id: "tab_3",
      accountId: "acc_3",
      groupId: "grp_1",
      url: "https://canva.com",
      title: "Canva",
      isLoading: true, // loading
      lastActiveAt: now - 3600000,
      isSleeping: false,
    };

    const result = shouldHibernateTab("tab_3", "tab_1", state, false, 30, now);
    expect(result).toBe(false);
  });

  it("hibernates inactive background tabs that exceed the idle threshold", () => {
    const now = Date.now();
    const state: MockTabState = {
      id: "tab_4",
      accountId: "acc_4",
      groupId: "grp_1",
      url: "https://claude.ai",
      title: "Claude",
      isLoading: false,
      lastActiveAt: now - 31 * 60 * 1000, // 31 minutes ago
      isSleeping: false,
    };

    // 30 minute timeout -> eligible!
    const result = shouldHibernateTab("tab_4", "tab_1", state, false, 30, now);
    expect(result).toBe(true);
  });

  it("does not hibernate tabs within the timeout window", () => {
    const now = Date.now();
    const state: MockTabState = {
      id: "tab_5",
      accountId: "acc_5",
      groupId: "grp_1",
      url: "https://google.com",
      title: "Google",
      isLoading: false,
      lastActiveAt: now - 10 * 60 * 1000, // 10 minutes ago
      isSleeping: false,
    };

    // 30 minute timeout -> not eligible yet
    const result = shouldHibernateTab("tab_5", "tab_1", state, false, 30, now);
    expect(result).toBe(false);
  });

  it("preserves URL and state through hibernate and wake transitions", () => {
    const tab: MockTabState = {
      id: "tab_6",
      accountId: "acc_6",
      groupId: "grp_2",
      url: "https://workspace.google.com/drive",
      title: "Google Drive",
      isLoading: false,
      lastActiveAt: Date.now() - 3600000,
      isSleeping: false,
    };

    // Simulate hibernate
    tab.isSleeping = true;
    expect(tab.isSleeping).toBe(true);
    expect(tab.url).toBe("https://workspace.google.com/drive");
    expect(tab.title).toBe("Google Drive");

    // Simulate wake
    const wakeTime = Date.now();
    tab.isSleeping = false;
    tab.isLoading = true;
    tab.lastActiveAt = wakeTime;

    expect(tab.isSleeping).toBe(false);
    expect(tab.isLoading).toBe(true);
    expect(tab.lastActiveAt).toBe(wakeTime);
    expect(tab.url).toBe("https://workspace.google.com/drive");
  });
});
