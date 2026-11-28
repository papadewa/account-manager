import { describe, it, expect } from "vitest";
import { selectStaleJobIds, ReaperJob } from "../desktop/electron/services/flowAutomation/staleJobReaper";

const MINUTE = 60 * 1000;
const THRESHOLD = 30 * MINUTE;
const NOW = 1_800_000_000_000;

function job(jobId: string, status: string, minutesSinceProgress: number): ReaperJob {
  return { jobId, status, updatedAt: NOW - minutesSinceProgress * MINUTE };
}

describe("Stale job reaper", () => {
  it("stops a job that has been silent past the window and has no live worker", () => {
    const stale = selectStaleJobIds([job("job_old", "GENERATING", 31)], {
      now: NOW,
      olderThanMs: THRESHOLD,
      isActive: () => false,
    });
    expect(stale).toEqual(["job_old"]);
  });

  it("never stops a job that still has a live poller, however old its last update", () => {
    const selected = selectStaleJobIds(
      [job("job_running", "GENERATING", 300), job("job_waiting", "SUBMITTED", 300)],
      { now: NOW, olderThanMs: THRESHOLD, isActive: (jobId) => jobId.startsWith("job_") }
    );
    expect(selected).toEqual([]);
  });

  it("does not stop a job that reported progress inside the window", () => {
    const selected = selectStaleJobIds(
      [job("job_fresh", "GENERATING", 29), job("job_exact", "GENERATING", 30)],
      { now: NOW, olderThanMs: THRESHOLD, isActive: () => false }
    );
    // 29 minutes is inside the window; exactly at the threshold counts as silent.
    expect(selected).toEqual(["job_exact"]);
  });

  it("leaves terminal and never-submitted jobs alone even when they are old", () => {
    const selected = selectStaleJobIds(
      [
        job("job_completed", "COMPLETED", 500),
        job("job_ready", "READY", 500),
        job("job_failed", "FAILED", 500),
        job("job_cancelled", "CANCELLED", 500),
        job("job_timeout", "TIMEOUT", 500),
        job("job_draft", "DRAFT", 500),
        // Parked for a human by the startup scan: its reason must survive.
        job("job_needs_human", "NEEDS_USER_ACTION", 500),
      ],
      { now: NOW, olderThanMs: THRESHOLD, isActive: () => false }
    );
    expect(selected).toEqual([]);
  });

  it("skips jobs without any timestamp instead of guessing they are abandoned", () => {
    const selected = selectStaleJobIds(
      [
        { jobId: "job_no_dates", status: "GENERATING" },
        { jobId: "job_zero_dates", status: "GENERATING", updatedAt: 0, createdAt: 0 },
      ],
      { now: NOW, olderThanMs: THRESHOLD, isActive: () => false }
    );
    expect(selected).toEqual([]);
  });

  it("returns only the abandoned jobs in a mixed queue", () => {
    const jobs: ReaperJob[] = [
      job("job_live", "GENERATING", 90),
      job("job_stale_running", "GENERATING", 45),
      job("job_stale_waiting", "SUBMITTED", 61),
      job("job_recent", "SUBMITTED", 5),
      job("job_done", "COMPLETED", 200),
      { jobId: "job_created_only", status: "SUBMITTED", createdAt: NOW - 40 * MINUTE },
    ];

    const selected = selectStaleJobIds(jobs, {
      now: NOW,
      olderThanMs: THRESHOLD,
      isActive: (jobId) => jobId === "job_live",
    });

    expect(selected).toEqual(["job_stale_running", "job_stale_waiting", "job_created_only"]);
  });
});
