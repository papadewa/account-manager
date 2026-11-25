import type { StudioProject } from "./types";

/**
 * Atomic editor history.
 *
 * The previous implementation kept `history` and `historyIndex` in separate
 * React states. Rapid trim events could update one without the other, leaving
 * an invalid index and passing `undefined` to the project saver. This reducer
 * shape makes the pair impossible to desynchronize.
 */
export interface EditorHistoryState {
  entries: StudioProject[];
  index: number;
  /** Last coalescing key, used by continuous controls (sliders, drags). */
  lastKey?: string;
  /** Timestamp of the last coalesced write. */
  lastAt?: number;
}

export function createHistory(project: StudioProject): EditorHistoryState {
  return { entries: [project], index: 0 };
}

function isValidProject(project: StudioProject | null | undefined): project is StudioProject {
  return Boolean(project && typeof project.id === "string" && project.id.length > 0);
}

export function pushHistoryEntry(
  state: EditorHistoryState,
  project: StudioProject
): EditorHistoryState {
  if (!isValidProject(project)) return state;
  const entries = [...state.entries.slice(0, state.index + 1), project];
  return { entries, index: entries.length - 1 };
}

/**
 * Continuous controls (a slider drag, a preview drag) must produce one undo
 * step, not one per input event. When the same key arrives within `windowMs`
 * the newest snapshot replaces the tip instead of growing the stack.
 */
export function pushCoalescedHistoryEntry(
  state: EditorHistoryState,
  project: StudioProject,
  key: string,
  options: { windowMs?: number; now?: number } = {}
): EditorHistoryState {
  if (!isValidProject(project)) return state;
  const windowMs = Math.max(0, options.windowMs ?? 700);
  const now = options.now ?? Date.now();
  const tipIsLatest = state.index === state.entries.length - 1;
  const canReplace =
    Boolean(key) &&
    tipIsLatest &&
    state.index > 0 &&
    state.lastKey === key &&
    typeof state.lastAt === "number" &&
    now - state.lastAt <= windowMs;
  if (!canReplace) {
    const next = pushHistoryEntry(state, project);
    return { ...next, lastKey: key, lastAt: now };
  }
  const entries = [...state.entries];
  entries[state.index] = project;
  return { ...state, entries, lastKey: key, lastAt: now };
}

export function undoHistory(
  state: EditorHistoryState
): { state: EditorHistoryState; project: StudioProject } | null {
  if (state.index <= 0) return null;
  const nextIndex = state.index - 1;
  const project = state.entries[nextIndex];
  if (!isValidProject(project)) return null;
  return { state: { ...state, index: nextIndex }, project };
}

export function redoHistory(
  state: EditorHistoryState
): { state: EditorHistoryState; project: StudioProject } | null {
  if (state.index >= state.entries.length - 1) return null;
  const nextIndex = state.index + 1;
  const project = state.entries[nextIndex];
  if (!isValidProject(project)) return null;
  return { state: { ...state, index: nextIndex }, project };
}

export function canUndo(state: EditorHistoryState): boolean {
  return state.index > 0 && isValidProject(state.entries[state.index - 1]);
}

export function canRedo(state: EditorHistoryState): boolean {
  return (
    state.index < state.entries.length - 1 &&
    isValidProject(state.entries[state.index + 1])
  );
}
