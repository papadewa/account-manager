import { describe, it, expect, beforeEach } from "vitest";
import { migrateStudioProject } from "../desktop/src/studio/types";
import { applyValidatedShotReplacement, markTimelineRevision } from "../desktop/electron/services/workflow/projectMutations";
import { studioProjectManager } from "../desktop/electron/services/studioProjectManager";
import { executionBelongsToProject } from "../shared/studioExecution";

const PLAYABLE_FILE = new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function project(id: string) {
  return migrateStudioProject({
    id,
    title: id,
    revision: 1,
    shots: [
      { id: "s1", shotNumber: 1, visualPrompt: `prompt ${id}`, durationSeconds: 4 },
      { id: "s2", shotNumber: 2, visualPrompt: `prompt ${id} 2`, durationSeconds: 4 },
    ],
    canvasLayout: { version: 1, positions: {}, edges: [] },
  });
}

describe("Creative Studio project isolation", () => {
  beforeEach(() => {
    studioProjectManager.saveProject(project("iso_a"));
    studioProjectManager.saveProject(project("iso_b"));
  });

  it("SY-001/002: a validated asset replacement only mutates its own project", () => {
    const a = studioProjectManager.getProject("iso_a")!;
    const b = studioProjectManager.getProject("iso_b")!;
    const updated = applyValidatedShotReplacement(a, {
      projectId: "iso_a",
      executionId: "exec_a",
      nodeId: "node-shot-s1",
      shotId: "s1",
      filePath: PLAYABLE_FILE,
      assetId: "asset_a",
      validatedDuration: 5,
      at: 10,
    });
    studioProjectManager.saveProject(updated);

    expect(studioProjectManager.getProject("iso_a")?.shots[0].videoUrl).toBe(PLAYABLE_FILE);
    expect(studioProjectManager.getProject("iso_b")?.shots[0].videoUrl).toBeUndefined();
    expect(studioProjectManager.getProject("iso_b")?.assetHistory).toEqual([]);
  });

  it("SY-003/005: a late result for project A cannot touch project B", () => {
    expect(executionBelongsToProject({ projectId: "iso_a" }, "iso_b")).toBe(false);
    expect(executionBelongsToProject({ projectId: "iso_a" }, "iso_a")).toBe(true);
    expect(() =>
      applyValidatedShotReplacement(project("iso_b"), {
        projectId: "iso_a",
        executionId: "exec_a",
        nodeId: "node-shot-s1",
        shotId: "s1",
        filePath: PLAYABLE_FILE,
        assetId: "asset_a",
      })
    ).toThrow(/PROJECT_ISOLATION_VIOLATION/);
  });

  it("SY-004: manual timeline edits survive an unrelated asset replacement", () => {
    const a = studioProjectManager.getProject("iso_a")!;
    const manual = {
      ...a,
      shots: a.shots.map((shot, index) =>
        index === 0 ? { ...shot, trimStart: 1.5, durationSeconds: 3 } : shot
      ),
    };
    const replaced = applyValidatedShotReplacement(manual, {
      projectId: "iso_a",
      executionId: "exec_a",
      nodeId: "node-shot-s1",
      shotId: "s2",
      filePath: PLAYABLE_FILE,
      assetId: "asset_s2",
    });
    expect(replaced.shots[0].trimStart).toBe(1.5);
    expect(replaced.shots[0].durationSeconds).toBe(3);
  });

  it("SY-007/008: render state is scoped and marked outdated by timeline changes", () => {
    const a = {
      ...studioProjectManager.getProject("iso_a")!,
      renderState: {
        status: "completed" as const,
        masterVideoPath: "C:/tmp/a_master.mp4",
        timelineRevision: 2,
        history: [],
      },
      timelineRevision: 2,
    };
    studioProjectManager.saveProject(a);
    const changed = markTimelineRevision(a, a.timeline, 3);
    expect(changed.renderState?.status).toBe("outdated");
    expect(changed.timelineRevision).toBe(3);
    expect(studioProjectManager.getProject("iso_b")?.renderState?.masterVideoPath).toBeUndefined();
  });

  it("SY-006: revision conflict is rejected by the project manager", () => {
    const a = studioProjectManager.getProject("iso_a")!;
    expect(() =>
      studioProjectManager.updateProject("iso_a", (current) => current, (a.revision || 0) + 99)
    ).toThrow(/PROJECT_REVISION_CONFLICT/);
  });

  it("SY-006: a stale autosave cannot overwrite newer execution timeline/render state", () => {
    const fresh = studioProjectManager.getProject("iso_a")!;
    const withExecution = {
      ...fresh,
      timelineRevision: 8,
      timeline: {
        version: 2,
        tracks: [],
        totalDurationSeconds: 12,
      },
      renderState: {
        status: "completed" as const,
        masterVideoPath: "C:/tmp/master.mp4",
        timelineRevision: 8,
        renderedAt: 9999,
        history: [],
      },
    };
    studioProjectManager.saveProject(withExecution);

    const stale = {
      ...studioProjectManager.getProject("iso_a")!,
      timelineRevision: 2,
      timeline: { version: 2, tracks: [], totalDurationSeconds: 1 },
      renderState: {
        status: "none" as const,
        timelineRevision: 0,
        history: [],
      },
    };
    const saved = studioProjectManager.saveProject(stale);
    expect(saved.timelineRevision).toBe(8);
    expect(saved.renderState?.status).toBe("completed");
  });

  it("SY-009: mutual exclusion blocks Workflow Engine V1 when Auto-Pilot is active on same project", async () => {
    const { autoPilotJobManager } = await import("../desktop/electron/services/autoPilotJobManager");
    const { workflowExecutionService } = await import("../desktop/electron/services/workflow/workflowExecutionService");

    const session = autoPilotJobManager.createSession({
      projectId: "iso_a",
      accountId: "acc_test",
      profileId: "default",
      shots: [],
    });

    try {
      await expect(
        workflowExecutionService.startExecution({
          project: studioProjectManager.getProject("iso_a")!,
          accountId: "acc_test",
        })
      ).rejects.toThrow(/PROJECT_LOCKED/);
    } finally {
      autoPilotJobManager.updateSession(session.sessionId, { state: "CANCELLED" });
    }
  });
});
