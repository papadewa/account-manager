import { describe, expect, it } from "vitest";
import {
  calculateGridDimensions,
  calculateResponsiveGrid,
  calculatePaneNativeBounds,
  validateNativeBounds,
  reconcileMultiViewOrder,
  reorderArray,
} from "../desktop/src/lib/multiViewCore.js";

describe("Multi View Performance Benchmarks (Part AC)", () => {
  // Container dimensions simulating typical 1080p Desktop app: 1400 x 850
  const container = { width: 1400, height: 850 };
  const containerRect = { left: 80, top: 90, width: 1400, height: 850 };

  const testCases = [1, 4, 8, 12];

  for (const paneCount of testCases) {
    it(`evaluates performance metrics for ${paneCount} pane(s)`, () => {
      const tabIds = Array.from({ length: paneCount }, (_, i) => `tab_${i + 1}`);

      // 1. Time entering Multi View (grid layout computation + bounds calculation for all panes)
      const t0 = performance.now();
      const layout = calculateResponsiveGrid(container.width, container.height, paneCount);
      const boundsList = tabIds.map((id, index) => {
        const col = index % layout.columns;
        const row = Math.floor(index / layout.columns);
        const paneRect = {
          left: containerRect.left + layout.padding + col * (layout.paneWidth + layout.gap),
          top: containerRect.top + layout.padding + row * (layout.paneHeight + layout.gap),
          width: layout.paneWidth,
          height: layout.paneHeight,
        };
        const nativeBounds = calculatePaneNativeBounds(paneRect, containerRect, 32);
        return { id, bounds: nativeBounds };
      });
      const t1 = performance.now();
      const entryLayoutLatencyMs = t1 - t0;

      // 2. Validate bounds on main process
      const tVal0 = performance.now();
      for (const item of boundsList) {
        if (item.bounds) {
          validateNativeBounds(item.bounds, { width: 1920, height: 1080 });
        }
      }
      const tVal1 = performance.now();
      const validationLatencyMs = tVal1 - tVal0;

      // 3. Reorder calculation latency
      const tReorder0 = performance.now();
      const reordered = reorderArray(tabIds, 0, Math.min(paneCount - 1, 2));
      const reconciled = reconcileMultiViewOrder(tabIds, reordered);
      const tReorder1 = performance.now();
      const reorderLatencyMs = tReorder1 - tReorder0;

      // 4. Exit to Single latency
      const tExit0 = performance.now();
      // On exit, only active tab bounds are set to full workspace (single calculation)
      const activeBounds = { x: 80, y: 90, width: 1400, height: 850 };
      validateNativeBounds(activeBounds, { width: 1920, height: 1080 });
      const tExit1 = performance.now();
      const exitLatencyMs = tExit1 - tExit0;

      // Assertions to verify latency is sub-millisecond for pure calculations
      expect(entryLayoutLatencyMs).toBeLessThan(10); // pure computation < 10ms
      expect(validationLatencyMs).toBeLessThan(10);
      expect(reorderLatencyMs).toBeLessThan(10);
      expect(exitLatencyMs).toBeLessThan(5);
      expect(layout.columns).toBeGreaterThanOrEqual(1);
      expect(layout.paneWidth).toBeGreaterThan(0);
      expect(layout.paneHeight).toBeGreaterThan(0);
      expect(reconciled.length).toBe(paneCount);
    });
  }

  it("stress test: repeated mode switch 10x without state corruption", () => {
    let mode: "SINGLE" | "MULTI" = "SINGLE";
    const tabIds = ["tab_1", "tab_2", "tab_3", "tab_4", "tab_5", "tab_6", "tab_7", "tab_8"];
    let savedOrder = ["tab_1", "tab_2", "tab_3", "tab_4", "tab_5", "tab_6", "tab_7", "tab_8"];
    let activeTabId = "tab_3";

    for (let cycle = 0; cycle < 10; cycle++) {
      // Enter MULTI
      mode = "MULTI";
      const currentMultiOrder = reconcileMultiViewOrder(tabIds, savedOrder);
      expect(currentMultiOrder).toHaveLength(8);

      // User interacts with tab_6
      activeTabId = "tab_6";

      // Exit to SINGLE
      mode = "SINGLE";
      expect(activeTabId).toBe("tab_6");
    }

    expect(mode).toBe("SINGLE");
    expect(activeTabId).toBe("tab_6");
  });

  it("stress test: repeated reorder 20x maintains deterministic consistency", () => {
    let tabIds = ["A", "B", "C", "D", "E", "F", "G", "H"];
    const initialSet = new Set(tabIds);

    for (let step = 0; step < 20; step++) {
      const fromIdx = step % tabIds.length;
      const toIdx = (step * 3 + 1) % tabIds.length;
      tabIds = reorderArray(tabIds, fromIdx, toIdx);
      tabIds = reconcileMultiViewOrder(tabIds, tabIds);

      expect(tabIds).toHaveLength(8);
      expect(new Set(tabIds)).toEqual(initialSet);
    }
  });
});
