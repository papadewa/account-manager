/**
 * Decision layer for the stale-job reaper.
 *
 * The reaper exists because provider polling only lives in memory: a crashed
 * webview or a reload leaves a job "running" in storage forever. This module
 * decides which jobs are abandoned without touching anything that is still
 * being worked on, and is kept free of Electron imports so it can be tested
 * directly.
 */

export interface ReaperJob {
  jobId: string;
  status: string;
  updatedAt?: number;
  createdAt?: number;
}

/**
 * Work that never started, already finished, or was deliberately parked for a
 * human. NEEDS_USER_ACTION matters: rows loaded from storage keep that status,
 * and reaping one would replace its explanation with a generic timeout.
 */
const UNTOUCHABLE_STATUSES = new Set([
  "DRAFT",
  "COMPLETED",
  "READY",
  "FAILED",
  "CANCELLED",
  "TIMEOUT",
  "NEEDS_USER_ACTION",
]);

export interface StaleJobSelectionOptions {
  /** Reference clock; injected so tests are deterministic. */
  now: number;
  /** How long a job may stay silent before it counts as abandoned. */
  olderThanMs: number;
  /** True when the job still has a live poller, worker lock or user session. */
  isActive: (jobId: string) => boolean;
}

/**
 * Returns the ids of jobs that are non-terminal, have no live worker and have
 * not reported progress within the window. A job whose timestamps are missing
 * is skipped: without evidence of silence it is never safe to stop.
 */
export function selectStaleJobIds(
  jobs: ReaperJob[],
  options: StaleJobSelectionOptions
): string[] {
  const { now, olderThanMs, isActive } = options;
  const stale: string[] = [];

  for (const job of jobs) {
    if (!job?.jobId) continue;
    if (UNTOUCHABLE_STATUSES.has(job.status)) continue;
    if (isActive(job.jobId)) continue;
    const lastProgress = job.updatedAt || job.createdAt || 0;
    if (!lastProgress) continue;
    if (now - lastProgress < olderThanMs) continue;
    stale.push(job.jobId);
  }

  return stale;
}
