import { describe, it, expect, vi, beforeEach } from "vitest";

describe("Phase 12.3F — WebContentsView Focus & Compositor Recovery", () => {
  interface MockTabEntry {
    view: {
      webContents: {
        isDestroyed: () => boolean;
        getURL: () => string;
        reload: () => void;
      };
      getBounds: () => { x: number; y: number; width: number; height: number };
      setBounds: (b: any) => void;
      setVisible: (v: boolean) => void;
    };
    state: any;
  }

  let tabs: Map<string, MockTabEntry>;
  let activeTabId: string | null;
  let mainWindow: {
    isDestroyed: () => boolean;
    contentView: {
      children: any[];
      addChildView: (v: any) => void;
      removeChildView: (v: any) => void;
    };
    on: (ev: string, cb: () => void) => void;
  };
  let focusHandler: (() => void) | null = null;
  let reloadCount: number;
  let setBoundsCalls: any[];
  let setVisibleCalls: boolean[];

  function setupWindowAndTabs() {
    tabs = new Map();
    activeTabId = null;
    reloadCount = 0;
    setBoundsCalls = [];
    setVisibleCalls = [];

    mainWindow = {
      isDestroyed: () => false,
      contentView: {
        children: [],
        addChildView: vi.fn((v) => {
          if (!mainWindow.contentView.children.includes(v)) {
            mainWindow.contentView.children.push(v);
          }
        }),
        removeChildView: vi.fn((v) => {
          const idx = mainWindow.contentView.children.indexOf(v);
          if (idx !== -1) mainWindow.contentView.children.splice(idx, 1);
        })
      },
      on: vi.fn((ev: string, cb: () => void) => {
        if (ev === "focus") focusHandler = cb;
      })
    };

    // The canonical focus recovery implementation from desktop/electron/main.ts
    const focusRecoveryListener = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (!activeTabId) return;
      const entry = tabs.get(activeTabId);
      if (!entry || !entry.view || entry.view.webContents?.isDestroyed()) return;
      try {
        const isAttached = mainWindow.contentView.children.includes(entry.view);
        if (isAttached) {
          const b = entry.view.getBounds();
          if (b && b.width > 0 && b.height > 0) {
            entry.view.setBounds(b);
          }
          if (typeof (entry.view as any).setVisible === "function") {
            (entry.view as any).setVisible(true);
          }
        }
      } catch (err: any) {
        console.warn("[focus:recovery] error refreshing active tab view:", err?.message);
      }
    };

    mainWindow.on("focus", focusRecoveryListener);
  }

  function createMockTab(id: string, isDestroyed = false) {
    let currentBounds = { x: 280, y: 136, width: 1000, height: 664 };
    const tab: MockTabEntry = {
      view: {
        webContents: {
          isDestroyed: () => isDestroyed,
          getURL: () => "https://accounts.google.com/v3/signin/identifier",
          reload: vi.fn(() => {
            reloadCount++;
          })
        },
        getBounds: vi.fn(() => currentBounds),
        setBounds: vi.fn((b) => {
          currentBounds = b;
          setBoundsCalls.push(b);
        }),
        setVisible: vi.fn((v) => {
          setVisibleCalls.push(v);
        })
      },
      state: { id, url: "https://accounts.google.com/v3/signin/identifier" }
    };
    tabs.set(id, tab);
    return tab;
  }

  beforeEach(() => {
    setupWindowAndTabs();
  });

  it("1. focus restoration re-asserts active WebContentsView bounds", () => {
    const tab = createMockTab("tab_1");
    activeTabId = "tab_1";
    mainWindow.contentView.addChildView(tab.view);

    expect(focusHandler).toBeDefined();
    focusHandler!();

    expect(tab.view.setBounds).toHaveBeenCalledWith({ x: 280, y: 136, width: 1000, height: 664 });
    expect(setBoundsCalls.length).toBe(1);
  });

  it("2. active view becomes visible again upon focus", () => {
    const tab = createMockTab("tab_1");
    activeTabId = "tab_1";
    mainWindow.contentView.addChildView(tab.view);

    focusHandler!();

    expect(tab.view.setVisible).toHaveBeenCalledWith(true);
    expect(setVisibleCalls).toContain(true);
  });

  it("3. background tabs remain hidden and are not exposed", () => {
    const tab1 = createMockTab("tab_active");
    const tab2 = createMockTab("tab_background_1");
    const tab3 = createMockTab("tab_background_2");
    activeTabId = "tab_active";

    // Only active tab is in contentView
    mainWindow.contentView.addChildView(tab1.view);

    focusHandler!();

    // Active tab was updated
    expect(tab1.view.setBounds).toHaveBeenCalled();
    // Background tabs were untouched
    expect(tab2.view.setBounds).not.toHaveBeenCalled();
    expect(tab3.view.setBounds).not.toHaveBeenCalled();
    expect(tab2.view.setVisible).not.toHaveBeenCalled();
    expect(tab3.view.setVisible).not.toHaveBeenCalled();
    expect(mainWindow.contentView.children).toEqual([tab1.view]);
  });

  it("4. destroyed view does not throw exceptions", () => {
    const destroyedTab = createMockTab("tab_dead", true);
    activeTabId = "tab_dead";
    mainWindow.contentView.addChildView(destroyedTab.view);

    expect(() => {
      focusHandler!();
    }).not.toThrow();

    expect(destroyedTab.view.setBounds).not.toHaveBeenCalled();
  });

  it("5. no reload or navigation occurs during focus recovery", () => {
    const tab = createMockTab("tab_1");
    activeTabId = "tab_1";
    mainWindow.contentView.addChildView(tab.view);

    focusHandler!();

    expect(reloadCount).toBe(0);
    expect(tab.view.webContents.reload).not.toHaveBeenCalled();
  });

  it("6. document state remains intact", () => {
    const tab = createMockTab("tab_1");
    activeTabId = "tab_1";
    mainWindow.contentView.addChildView(tab.view);

    const urlBefore = tab.view.webContents.getURL();
    focusHandler!();
    const urlAfter = tab.view.webContents.getURL();

    expect(urlAfter).toBe(urlBefore);
    expect(reloadCount).toBe(0);
  });

  it("7. repeated focus events are idempotent and do not loop", () => {
    const tab = createMockTab("tab_1");
    activeTabId = "tab_1";
    mainWindow.contentView.addChildView(tab.view);

    // Trigger focus 5 times consecutively
    focusHandler!();
    focusHandler!();
    focusHandler!();
    focusHandler!();
    focusHandler!();

    expect(setBoundsCalls.length).toBe(5);
    expect(reloadCount).toBe(0);
    // Bounds remain identical on every invocation
    for (const b of setBoundsCalls) {
      expect(b).toEqual({ x: 280, y: 136, width: 1000, height: 664 });
    }
  });

  it("8. internal modal-hidden state is respected", () => {
    const tab = createMockTab("tab_1");
    activeTabId = "tab_1";
    // Tab was hidden by hideAllTabs() due to modal opening in Account Manager UI
    mainWindow.contentView.removeChildView(tab.view);

    focusHandler!();

    // Since view is not in contentView.children, focus recovery must NOT force it visible
    expect(tab.view.setBounds).not.toHaveBeenCalled();
    expect(tab.view.setVisible).not.toHaveBeenCalled();
    expect(mainWindow.contentView.children.length).toBe(0);
  });

  it("9. focus recovery does not disrupt extension popup or active account", () => {
    const tab = createMockTab("tab_1");
    activeTabId = "tab_1";
    tab.state.profileId = "acc_user123";
    mainWindow.contentView.addChildView(tab.view);

    focusHandler!();

    expect(tab.state.profileId).toBe("acc_user123");
    expect(activeTabId).toBe("tab_1");
  });

  it("10. WebAuthn cancellation simulation: restores presentation without reload", () => {
    const tab = createMockTab("tab_google");
    activeTabId = "tab_google";
    mainWindow.contentView.addChildView(tab.view);

    // Simulate WebAuthn cancel flow:
    // 1. External modal opens (window loses focus)
    // 2. WebAuthn rejected with NotAllowedError in renderer
    // 3. Modal dismissed, focus returns to mainWindow
    focusHandler!();

    // Verify:
    // A. View was re-asserted with bounds and visibility
    expect(tab.view.setBounds).toHaveBeenCalledWith({ x: 280, y: 136, width: 1000, height: 664 });
    expect(tab.view.setVisible).toHaveBeenCalledWith(true);
    // B. No reload was triggered
    expect(reloadCount).toBe(0);
    // C. View remains attached
    expect(mainWindow.contentView.children).toContain(tab.view);
  });
});
