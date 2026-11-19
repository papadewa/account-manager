import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { describe, it, expect } from "vitest";
import { studioProjectManager } from "../desktop/electron/services/studioProjectManager.js";
import { workflowExecutionService } from "../desktop/electron/services/workflow/workflowExecutionService.js";
import { validateVideoFile } from "../desktop/electron/services/mediaValidator.js";
import { buildMultitrackTimeline } from "../desktop/electron/services/studioTimelineBuilder.js";
import { buildComposition } from "../desktop/src/studio/composition.js";
import { migrateStudioProject } from "../desktop/src/studio/types.js";

const DATA_FILE = path.resolve(process.cwd(), "Data/database/studio_projects.json");

function loadLuxuryProject(): any | null {
  if (!fs.existsSync(DATA_FILE)) return null;
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  const projects = Array.isArray(raw) ? raw : raw.projects || [];
  return (
    projects.find(
      (project: any) =>
        String(project.title || "").includes("Luxury Brand") &&
        Array.isArray(project.shots) &&
        project.shots.length > 0 &&
        project.shots.every((s: any) => s.videoUrl && fs.existsSync(s.videoUrl))
    ) || null
  );
}

const fixture = loadLuxuryProject();

describe("Parity with the existing Luxury Brand project", () => {
  it.skipIf(!fixture)(
    "reproduces the stored 8s footage project with identical editor, timeline and master durations",
    async () => {
      const copy = structuredClone(fixture);
      copy.id = `proj_luxury_parity_${Date.now()}`;
      copy.title = `${copy.title} (Parity Test)`;
      copy.renderState = { status: "none", timelineRevision: 0, history: [] };
      // Same timeline/shot data, lighter encode so the suite stays fast.
      copy.exportSettings = { ...(copy.exportSettings || {}), resolution: "720p" };
      copy.updatedAt = Date.now();
      studioProjectManager.saveProject(copy);

      const execution = await workflowExecutionService.startExecution({
        project: copy,
        accountId: "account_test",
        profileId: "profile_test",
      });

      expect(execution.status).toBe("completed");
      expect(execution.masterVideoPath).toBeTruthy();

      const saved = migrateStudioProject(studioProjectManager.getProject(copy.id)!);
      expect(saved.shots.every((shot) => !shot.excludedFromRender)).toBe(true);

      const composition = buildComposition(saved, { fps: 30 });
      const timeline = buildMultitrackTimeline(saved as any).timeline;
      const v1Composition = composition.visuals.filter((clip) => clip.trackId === "v1");
      const v1Timeline = timeline.tracks.find((track) => track.id === "v1")!.clips;

      expect(v1Composition).toHaveLength(v1Timeline.length);
      v1Composition.forEach((clip, index) => {
        expect(clip.durationFrames / composition.fps).toBeCloseTo(v1Timeline[index].duration, 2);
        expect(clip.startFrame / composition.fps).toBeCloseTo(v1Timeline[index].startTime, 2);
      });
      expect(timeline.totalDurationSeconds).toBeCloseTo(composition.durationSeconds, 2);

      const master = await validateVideoFile(execution.masterVideoPath!);
      expect(master.isValid).toBe(true);
      expect(master.duration).toBeCloseTo(timeline.totalDurationSeconds, 1);

      // Container duration includes AAC frame padding (~13ms). The exported
      // video must contain exactly the composition's frame count, so editor,
      // timeline and master cannot drift by a frame.
      const videoFrames = Number(
        execFileSync(
          "ffprobe",
          [
            "-v", "error", "-select_streams", "v:0", "-count_frames",
            "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0",
            execution.masterVideoPath!,
          ],
          { encoding: "utf8" }
        ).trim()
      );
      expect(videoFrames).toBe(composition.durationFrames);
    },
    120000
  );
});
