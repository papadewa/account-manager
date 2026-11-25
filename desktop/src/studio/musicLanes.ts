/**
 * Presentation helpers for the A3 music lane.
 *
 * A3 stores every music cue in one track even when two cues overlap. The lane
 * stacks overlapping strips into rows so neither is hidden, and the same helper
 * reports the overlap windows that the composition will crossfade. Keeping this
 * pure makes the lane layout and the audio policy testable without React.
 */

export interface MusicCueTiming {
  id: string;
  startTime?: number;
  duration?: number;
}

export interface MusicCueLayout {
  rows: Map<string, number>;
  rowCount: number;
}

export interface MusicOverlapWindow {
  earlierId: string;
  laterId: string;
  /** Overlap length in seconds. */
  seconds: number;
}

const MIN_CUE_SECONDS = 0.5;

export function cueWindow(cue: MusicCueTiming): { start: number; end: number } {
  const start = Math.max(0, Number(cue.startTime) || 0);
  return { start, end: start + Math.max(MIN_CUE_SECONDS, Number(cue.duration) || MIN_CUE_SECONDS) };
}

/**
 * Greedy row packing: each cue takes the first row whose previous cue has
 * already ended. Deterministic for equal starts because cues are sorted by id
 * as a tiebreaker.
 */
export function layoutMusicCueRows(cues: MusicCueTiming[]): MusicCueLayout {
  const rows: number[] = [];
  const sorted = [...cues].sort(
    (a, b) =>
      (Number(a.startTime) || 0) - (Number(b.startTime) || 0) ||
      String(a.id).localeCompare(String(b.id))
  );
  const assignment = new Map<string, number>();
  for (const cue of sorted) {
    const { start, end } = cueWindow(cue);
    let row = rows.findIndex((rowEnd) => start >= rowEnd - 0.001);
    if (row === -1) {
      row = rows.length;
      rows.push(end);
    } else {
      rows[row] = end;
    }
    assignment.set(cue.id, row);
  }
  return { rows: assignment, rowCount: Math.max(1, rows.length) };
}

/**
 * Overlap windows between chronologically adjacent cues. The composition uses
 * the same pairs to build the automatic music crossfade, and the editor uses
 * them to warn before an overlap becomes an audible pile-up.
 */
export function findMusicOverlaps(cues: MusicCueTiming[]): MusicOverlapWindow[] {
  const sorted = [...cues].sort(
    (a, b) =>
      (Number(a.startTime) || 0) - (Number(b.startTime) || 0) ||
      String(a.id).localeCompare(String(b.id))
  );
  const overlaps: MusicOverlapWindow[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = cueWindow(sorted[index - 1]);
    const current = cueWindow(sorted[index]);
    const seconds = Math.min(previous.end, current.end) - current.start;
    if (seconds > 0.001) {
      overlaps.push({
        earlierId: sorted[index - 1].id,
        laterId: sorted[index].id,
        seconds: Number(seconds.toFixed(3)),
      });
    }
  }
  return overlaps;
}
