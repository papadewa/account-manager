/**
 * Desktop Multi View Core Logic & Pure Functions
 * (Shared within Desktop: Main process and Renderer process)
 */

export type BrowserViewMode = "SINGLE" | "MULTI";

export interface PaneDimensionResult {
  cols: number;
  columns: number;
  rows: number;
  paneWidth: number;
  paneHeight: number;
  gap: number;
  padding: number;
}

export const TARGET_PANE_MIN_WIDTH = 340;
export const TARGET_PANE_MAX_WIDTH = 440;
export const PANE_ASPECT_RATIO_W = 9;
export const PANE_ASPECT_RATIO_H = 16;
export const PANE_PORTRAIT_RATIO = 16 / 9; // Locked 9:16 portrait ratio (~1.7778)
export const PANE_HEADER_HEIGHT = 38; // Desktop-owned pane header

/**
 * Checks whether dimensions approximately match 9:16 aspect ratio (within 2% tolerance for pixel rounding)
 */
export function isNineToSixteenRatio(width: number, height: number, tolerance = 0.03): boolean {
  if (width <= 0 || height <= 0) return false;
  const targetRatio = 16 / 9;
  const actualRatio = height / width;
  return Math.abs(actualRatio - targetRatio) <= tolerance;
}

/**
 * Calculates responsive portrait grid geometry based on available container dimensions
 * and the number of items.
 */
export function calculateGridDimensions(
  containerWidth: number,
  containerHeight: number,
  itemCount: number,
  gap = 16,
  padding = 16
): PaneDimensionResult {
  const safeWidth = Math.max(280, containerWidth);
  const usableWidth = safeWidth - (padding * 2);

  if (itemCount <= 0) {
    return { cols: 1, columns: 1, rows: 0, paneWidth: 380, paneHeight: Math.round(380 * PANE_PORTRAIT_RATIO), gap, padding };
  }

  // Determine ideal number of columns to fit panes in ~360-430px range
  let cols = Math.max(1, Math.floor((usableWidth + gap) / (TARGET_PANE_MIN_WIDTH + gap)));
  if (cols > itemCount) {
    cols = Math.max(1, itemCount);
  }

  let paneWidth = Math.floor((usableWidth - ((cols - 1) * gap)) / cols);

  // If panes would be too wide and we have more items, try adding a column
  if (paneWidth > TARGET_PANE_MAX_WIDTH && cols < itemCount) {
    const nextCols = cols + 1;
    const nextWidth = Math.floor((usableWidth - ((nextCols - 1) * gap)) / nextCols);
    if (nextWidth >= TARGET_PANE_MIN_WIDTH - 20) {
      cols = nextCols;
      paneWidth = nextWidth;
    }
  }

  // If container is very narrow (e.g. small window), clamp to available width
  paneWidth = Math.max(240, paneWidth);
  const paneHeight = Math.round(paneWidth * PANE_PORTRAIT_RATIO);
  const rows = Math.ceil(itemCount / cols);

  return { cols, columns: cols, rows, paneWidth, paneHeight, gap, padding };
}

export const calculateResponsiveGrid = (containerWidth: number, itemCount: number) =>
  calculateGridDimensions(containerWidth, 800, itemCount);

/**
 * Reconciles saved Multi View order with currently open tabs.
 * Rules:
 * - Stale IDs (not in current tabs) are ignored/removed
 * - Duplicates in saved order are removed
 * - Any current tabs missing from saved order are appended
 * - Closed tabs disappear
 * - Returns clean, deterministic array of current tab IDs in order
 */
export function reconcileMultiViewOrder(
  currentTabIds: string[],
  savedOrder?: string[] | null
): string[] {
  const currentSet = new Set(currentTabIds);
  const result: string[] = [];
  const seen = new Set<string>();

  if (Array.isArray(savedOrder)) {
    for (const id of savedOrder) {
      if (typeof id === "string" && currentSet.has(id) && !seen.has(id)) {
        seen.add(id);
        result.push(id);
      }
    }
  }

  // Append any currently open tabs that were not in savedOrder
  for (const id of currentTabIds) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }

  return result;
}

/**
 * Pure array reordering for drag-and-drop
 */
export function reorderArray<T>(list: T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length) {
    return [...list];
  }
  if (fromIndex === toIndex) return [...list];

  const result = [...list];
  const [removed] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, removed);
  return result;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes the visible intersection rectangle of a pane with its scroll container.
 * If the pane is outside the viewport (or visible height < minVisibleHeight),
 * returns null indicating the native view should be hidden.
 */
export function calculatePaneNativeBounds(
  paneContentRect: Rect,
  containerViewportRect: Rect,
  minVisibleHeight = 40
): Bounds | null {
  // If completely outside the container horizontally or vertically:
  if (
    paneContentRect.bottom <= containerViewportRect.top ||
    paneContentRect.top >= containerViewportRect.bottom ||
    paneContentRect.right <= containerViewportRect.left ||
    paneContentRect.left >= containerViewportRect.right
  ) {
    return null;
  }

  // Intersect with container viewport
  const visibleTop = Math.max(paneContentRect.top, containerViewportRect.top);
  const visibleBottom = Math.min(paneContentRect.bottom, containerViewportRect.bottom);
  const visibleLeft = Math.max(paneContentRect.left, containerViewportRect.left);
  const visibleRight = Math.min(paneContentRect.right, containerViewportRect.right);

  const visibleHeight = visibleBottom - visibleTop;
  const visibleWidth = visibleRight - visibleLeft;

  if (visibleHeight < minVisibleHeight || visibleWidth < 60) {
    return null;
  }

  return {
    x: Math.round(visibleLeft),
    y: Math.round(visibleTop),
    width: Math.round(visibleWidth),
    height: Math.round(visibleHeight),
  };
}

/**
 * Strict bounds validator for main process IPC.
 * Rejects NaN, Infinity, negative/zero dimensions, absurd values,
 * and clamps to the window content area.
 */
export function validateNativeBounds(
  b: unknown,
  maxBounds?: { width: number; height: number }
): Bounds | null {
  if (!b || typeof b !== "object") return null;
  const { x, y, width, height } = b as Record<string, unknown>;

  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number"
  ) {
    return null;
  }

  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return null;
  }

  if (width < 40 || height < 30 || width > 10000 || height > 10000) {
    return null;
  }

  if (x < -2000 || y < -2000 || x > 10000 || y > 10000) {
    return null;
  }

  const clean = {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };

  if (maxBounds) {
    if (clean.width > maxBounds.width) clean.width = maxBounds.width;
    if (clean.height > maxBounds.height) clean.height = maxBounds.height;
  }

  return clean;
}
