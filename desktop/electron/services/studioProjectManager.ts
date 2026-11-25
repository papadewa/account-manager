import fs from "fs";
import path from "path";
import { getDataRoot } from "../portable.js";
import type { StudioProject } from "../../src/studio/types.js";

function hasPlayableMedia(videoUrl?: string): boolean {
  if (!videoUrl || !videoUrl.trim()) return false;
  if (/^https?:\/\//i.test(videoUrl)) return true;
  try {
    return fs.existsSync(videoUrl);
  } catch {
    return false;
  }
}

class StudioProjectManager {
  private projects: Map<string, StudioProject> = new Map();
  private filePath: string;

  constructor() {
    const dataRoot = getDataRoot();
    const dbDir = path.join(dataRoot, "database");
    fs.mkdirSync(dbDir, { recursive: true });
    this.filePath = path.join(dbDir, "studio_projects.json");
    this.init();
  }

  /** Re-reads projects from disk after an on-disk migration. */
  public reload(): void {
    this.projects.clear();
    this.init();
  }

  private init() {
    try {
      const fileExists = fs.existsSync(this.filePath);
      if (fileExists) {
        const raw = fs.readFileSync(this.filePath, "utf-8");
        const list: StudioProject[] = JSON.parse(raw);
        for (const p of list) {
          if (p.id) {
            this.projects.set(p.id, p);
          }
        }
      }

      // If no file exists at all (first-time fresh install), initialize default project proj_default_viral.
      // If the file already exists (even if empty because user deleted all flows), do NOT recreate it.
      if (!fileExists) {
        const defaultProj: StudioProject = {
          schemaVersion: 2,
          id: "proj_default_viral",
          title: "Viral TikTok / Reels Hook (Sample)",
          createdAt: Date.now() - 3600000,
          updatedAt: Date.now() - 600000,
          aspectRatio: "9:16",
          targetAccountId: "",
          directorPreset: "cinematic",
          scriptPayload: "Sebuah video hook visual yang dramatis untuk media sosial dengan pencahayaan neon sinematik.",
          characters: [],
          shots: [
            {
              id: "shot-1",
              shotNumber: 1,
              shotType: "Close-up",
              characters: [],
              visualPrompt: "Close-up shot of a smartphone glowing in the dark, cinematic neon lighting, futuristic UI floating above screen, 8k",
              durationSeconds: 4,
              status: "idle",
            },
            {
              id: "shot-2",
              shotNumber: 2,
              shotType: "Wide",
              characters: [],
              visualPrompt: "Wide drone shot overlooking a cyberpunk city at night with flying vehicles and glowing holographic billboards",
              durationSeconds: 5,
              status: "idle",
            },
            {
              id: "shot-3",
              shotNumber: 3,
              shotType: "Medium",
              characters: [],
              visualPrompt: "Medium shot of a digital content creator smiling as their viral video counter explodes with views and likes",
              durationSeconds: 4,
              status: "idle",
            },
          ],
          soundtrack: {
            prompt: "Upbeat energetic future bass with punchy drops",
            genreOrMood: "Electronic / Future Bass",
            durationSeconds: 15,
            volume: 0.8,
            status: "idle",
          },
          voiceover: {
            voiceName: "id-ID-ArdiNeural",
            volume: 1.0,
            status: "idle",
          },
          autoDuckingDb: -18,
          burnSubtitles: true,
          exportSettings: {
            format: "mp4",
            resolution: "1080p",
            fps: 30,
            bitrateMbps: 12,
          },
        };
        this.projects.set(defaultProj.id, defaultProj);
        this.persist();
      }
    } catch (e) {
      console.warn("[StudioProjectManager] Failed to init projects:", e);
    }
  }

  private persist() {
    try {
      const list = Array.from(this.projects.values());
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf-8");
      fs.renameSync(tmp, this.filePath);
    } catch (e) {
      console.warn("[StudioProjectManager] Failed to persist studio projects:", e);
    }
  }

  public listProjects(): StudioProject[] {
    return Array.from(this.projects.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  public getProject(id: string): StudioProject | undefined {
    return this.projects.get(id);
  }

  public saveProject(project: StudioProject, options: { bumpRevision?: boolean } = {}): StudioProject {
    if (!project || !project.id) {
      throw new Error("Invalid studio project: ID is required");
    }

    const previous = this.projects.get(project.id);

    // A completed shot is a promise that a playable artifact exists. Legacy
    // projects (and placeholder actions) may contain completed shots without
    // media; downgrade them instead of letting preview/export trust the flag.
    const shots = Array.isArray(project.shots)
      ? project.shots.map((shot) => {
          if (shot.status === "completed" && !hasPlayableMedia(shot.videoUrl)) {
            console.warn(
              `[StudioProjectManager] Downgrading completed shot ${shot.id} without playable media`
            );
            return { ...shot, status: "idle" as const, progressPercent: 0 };
          }
          return shot;
        })
      : [];

    const previousAssetHistory = Array.isArray(previous?.assetHistory) ? previous!.assetHistory : [];
    const incomingAssetHistory = Array.isArray(project.assetHistory) ? project.assetHistory : [];
    const mergedAssetHistory = [
      ...previousAssetHistory,
      ...incomingAssetHistory.filter(
        (item) => !previousAssetHistory.some((existing) => existing.id === item.id)
      ),
    ];
    const incomingTimelineRevision = project.timelineRevision || 0;
    const previousTimelineRevision = previous?.timelineRevision || 0;
    const keepPreviousTimeline =
      Boolean(previous?.timeline) && incomingTimelineRevision < previousTimelineRevision;
    const incomingRender = project.renderState;
    const previousRender = previous?.renderState;
    // A late renderer save can carry the pre-render "outdated" flag for the same
    // master and the same timeline revision. Do not let it overwrite a newer
    // completed render from the execution that just finished.
    const staleOutdatedOverwrite =
      incomingRender?.status === "outdated" &&
      previousRender?.status === "completed" &&
      incomingRender.masterVideoPath === previousRender.masterVideoPath &&
      (incomingRender.renderedAt || 0) <= (previousRender.renderedAt || 0) &&
      incomingTimelineRevision <= previousTimelineRevision;
    const keepPreviousRender =
      Boolean(previousRender) &&
      ((previousRender?.renderedAt || 0) > (incomingRender?.renderedAt || 0) || staleOutdatedOverwrite);

    const updated: StudioProject = {
      ...project,
      shots,
      timeline: keepPreviousTimeline ? previous!.timeline : project.timeline,
      timelineRevision: keepPreviousTimeline ? previousTimelineRevision : incomingTimelineRevision,
      assetHistory: mergedAssetHistory,
      renderState: keepPreviousRender ? previousRender : incomingRender || previousRender,
      activeExecutionId: Object.prototype.hasOwnProperty.call(project, "activeExecutionId")
        ? project.activeExecutionId
        : previous?.activeExecutionId,
      revision:
        options.bumpRevision === false
          ? Math.max(previous?.revision || 0, project.revision || 0)
          : Math.max(previous?.revision || 0, project.revision || 0) + 1,
      updatedAt: Date.now(),
      createdAt: project.createdAt || Date.now(),
    };
    this.projects.set(project.id, updated);
    this.persist();
    return updated;
  }

  /**
   * Read-modify-write update used by workflow executors. The updater receives
   * the latest persisted project, so a long-running execution never writes a
   * stale snapshot over newer manual edits. The revision is bumped once.
   */
  public updateProject(
    projectId: string,
    updater: (current: StudioProject) => StudioProject,
    expectedRevision?: number
  ): StudioProject | null {
    const current = this.projects.get(projectId);
    if (!current) return null;
    if (typeof expectedRevision === "number" && (current.revision || 0) !== expectedRevision) {
      throw new Error(
        `PROJECT_REVISION_CONFLICT: expected ${expectedRevision}, found ${current.revision || 0}`
      );
    }
    const next = updater(current);
    return this.saveProject(
      { ...next, id: projectId, revision: (current.revision || 0) + 1 },
      { bumpRevision: false }
    );
  }

  public updateShotMedia(
    projectId: string,
    shotId: string,
    media: { videoUrl: string; assetId?: string; duration?: number }
  ): StudioProject | null {
    const project = this.projects.get(projectId);
    if (!project) return null;
    const shotIndex = project.shots.findIndex((s) => s.id === shotId);
    if (shotIndex === -1) return null;
    const previous = project.shots[shotIndex];
    const durationSeconds = previous.durationSeconds || media.duration || 4;
    const effectiveDuration = media.duration
      ? Math.min(durationSeconds, media.duration)
      : durationSeconds;
    const trimStart = previous.trimStart || 0;
    project.shots[shotIndex] = {
      ...previous,
      status: "completed",
      videoUrl: media.videoUrl,
      durationSeconds,
      // A generated clip can be shorter than the requested duration. Keep the
      // requested duration for the next generation, but clamp the trim window
      // to the footage that actually exists.
      trimEnd: trimStart + effectiveDuration,
      sourceDuration: media.duration || previous.sourceDuration || durationSeconds,
      validatedDuration: media.duration || previous.validatedDuration,
      assetId: media.assetId,
      progressPercent: 100,
    };
    return this.saveProject(project);
  }

  public deleteProject(id: string): boolean {
    const deleted = this.projects.delete(id);
    if (deleted) {
      this.persist();
    }
    return deleted;
  }
}

export const studioProjectManager = new StudioProjectManager();
