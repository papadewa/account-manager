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
