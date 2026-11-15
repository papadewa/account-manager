import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { getDataRoot } from "../../portable.js";
import { googleFlowService } from "../googleFlowService.js";
import { studioJobManager } from "../studioJobManager.js";
import { studioProjectManager } from "../studioProjectManager.js";
import { assetManager } from "../assetManager.js";
import { validateVideoFile } from "../mediaValidator.js";
import { musicAutomationController } from "../flowAutomation/musicAutomationController.js";
import { normalizeFlowAspectRatio, resolveFlowDuration } from "../flowAutomation/flowConfig.js";
import { buildMultitrackTimeline, reconcileTimeline } from "../studioTimelineBuilder.js";
import { studioRenderMaster } from "../studioService.js";
import { applyValidatedShotReplacement, markTimelineRevision } from "./projectMutations.js";
import type { WorkflowNode, WorkflowExecutionContext } from "./workflowTypes.js";
import type { ExecutionNodeStatus } from "../../../../shared/studioExecution.js";
import { composeShotPrompt } from "../../../../shared/shotPrompt.js";
import { analyzeCanvasExecution } from "../../../../shared/canvasExecution.js";
import { buildCanvasOverlayClips } from "../../../../shared/canvasOverlays.js";

function runCommand(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(`Command failed: ${command} ${args.join(" ")}\n${stderr || error.message}`));
      else resolve({ stdout, stderr });
    });
  });
}

class AsyncMutex {
  private tail: Promise<void> = Promise.resolve();

  public run<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    return previous.then(async () => {
      try {
        return await fn();
      } finally {
        release();
      }
    });
  }
}

export interface ExecutionProgress {
  status: ExecutionNodeStatus;
  progressPercent?: number;
  message: string;
  jobId?: string;
}

export interface ExecutorHooks {
  executionId: string;
  projectId: string;
  queuedShotIds: string[];
  accountId: string;
  profileId: string;
  onProgress: (nodeId: string, progress: ExecutionProgress) => void;
}

/**
 * Real adapters around existing provider/services. Every project write is a
 * read-modify-write against studioProjectManager, keyed by the execution's own
 * projectId, so a user switching projects cannot redirect the output.
 */
export class WorkflowExecutors {
  private flowMutex = new AsyncMutex();
  private readinessByAccount = new Map<string, Promise<{ isReady: boolean; reason: string }>>();

  public async run(
    node: WorkflowNode,
    inputs: Record<string, any>,
    context: WorkflowExecutionContext,
    hooks: ExecutorHooks
  ): Promise<{ outputs: Record<string, any>; externalAssetPath?: string }> {
    switch (node.kind) {
      case "script":
        return { outputs: { script_out: node.config?.prompt || "", text: node.config?.prompt || "" } };
      case "google_flow_video":
        return this.executeShot(node, context, hooks);
      case "musicfx":
        return this.executeMusic(node, context, hooks);
      case "voiceover_tts":
        return this.executeVoiceover(node, context, hooks);
      case "timeline_composition":
        return this.executeTimeline(node, context, hooks);
      case "ffmpeg_export":
        return this.executeRender(node, context, hooks);
      default:
        throw new Error(`UNSUPPORTED_NODE_KIND: ${node.kind}`);
    }
  }

  private ensureProject(projectId: string): any {
    const project = studioProjectManager.getProject(projectId);
    if (!project) throw new Error(`PROJECT_NOT_FOUND: ${projectId}`);
    return project;
  }

  private updateProject(projectId: string, updater: (project: any) => any): any {
    const updated = studioProjectManager.updateProject(projectId, (current) => updater(current));
    if (!updated) throw new Error(`PROJECT_NOT_FOUND: ${projectId}`);
    return updated;
  }

  private async ensureFlowReady(accountId: string): Promise<void> {
    let pending = this.readinessByAccount.get(accountId);
    if (!pending) {
      pending = googleFlowService.verifyGenerationReadiness(accountId);
      this.readinessByAccount.set(accountId, pending);
    }
    const readiness = await pending;
    if (!readiness.isReady) {
      this.readinessByAccount.delete(accountId);
      throw new Error(`GOOGLE_FLOW_NOT_READY: ${readiness.reason}`);
    }
  }

  private async executeShot(node: WorkflowNode, context: WorkflowExecutionContext, hooks: ExecutorHooks) {
    const project = this.ensureProject(hooks.projectId);
    const shotId = String(node.config?.shotId || "");
    const shot = project.shots?.find((item: any) => item.id === shotId);
    if (!shot) throw new Error(`SHOT_NOT_FOUND: ${shotId}`);

    if (shot.videoUrl && fs.existsSync(shot.videoUrl)) {
      const existing = await validateVideoFile(shot.videoUrl);
      const requestedDuration = Number(shot.durationSeconds || 0);
      const targetAspect = normalizeFlowAspectRatio(project.aspectRatio);
      const durationMatches =
        !requestedDuration || (existing.duration || 0) + 0.25 >= requestedDuration;
      const aspectMatches =
        !existing.width ||
        !existing.height ||
        (targetAspect === "9:16"
          ? existing.height > existing.width
          : targetAspect === "1:1"
            ? Math.abs(existing.width / existing.height - 1) < 0.05
            : existing.width >= existing.height);
      if (existing.isValid && durationMatches && aspectMatches) {
        hooks.onProgress(node.id, {
          status: "completed",
          progressPercent: 100,
          message: `Shot #${shot.shotNumber} sudah memiliki footage valid; hasil lama dipakai.`,
        });
        return { outputs: { video_out: shot.videoUrl }, externalAssetPath: shot.videoUrl };
      }
      if (existing.isValid) {
        hooks.onProgress(node.id, {
          status: "running",
          message: `Footage Shot #${shot.shotNumber} tidak sesuai target (${existing.duration?.toFixed(2) || "?"}s / ${existing.width}x${existing.height}); generate ulang ${requestedDuration}s ${targetAspect}.`,
        });
      }
    }

    return this.flowMutex.run(async () => {
      await this.ensureFlowReady(hooks.accountId);
      if (context.abortSignal?.aborted) throw new Error("EXECUTION_CANCELLED");

      hooks.onProgress(node.id, {
        status: "submitting",
        message: `Mengirim Shot #${shot.shotNumber} ke Google Flow...`,
      });

      // Compose again from live project data: the shot may have been edited or
      // re-linked to a Character node after the workflow was compiled.
      const composedPrompt = composeShotPrompt({
        shot,
        characters: project.characters,
        edges: project.canvasLayout?.edges,
        canvasNodes: project.canvasNodes,
        style: project.visualStyle,
      });

      const result = await googleFlowService.submitGeneration({
        projectId: hooks.projectId,
        shotId,
        nodeId: node.id,
        accountId: hooks.accountId,
        prompt: composedPrompt.prompt || node.config?.prompt || "",
        aspectRatio: normalizeFlowAspectRatio(project.aspectRatio),
        durationSeconds: resolveFlowDuration(shot.durationSeconds || node.config?.durationSeconds || 4),
        shotNumber: shot.shotNumber,
      });
      if (!result.success || !result.job) {
        throw new Error(result.error || `SUBMISSION_FAILED: Shot #${shot.shotNumber}`);
      }

      const jobId = result.job.jobId;
      hooks.onProgress(node.id, {
        status: "running",
        message: `Google Flow sedang merender Shot #${shot.shotNumber}...`,
        jobId,
      });

      let downloadedPath = "";
      for (let attempt = 0; attempt < 240; attempt += 1) {
        if (context.abortSignal?.aborted) {
          googleFlowService.cancelJob(jobId);
          throw new Error("EXECUTION_CANCELLED");
        }
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const job = studioJobManager.getJob(jobId);
        if (!job) continue;
        if (job.status === "COMPLETED" && job.downloadedAssetPath) {
          downloadedPath = job.downloadedAssetPath;
          break;
        }
        if (job.status === "DOWNLOADING") {
          hooks.onProgress(node.id, {
            status: "downloading",
            message: `Mengunduh footage Shot #${shot.shotNumber}...`,
            jobId,
          });
        }
        if (job.status === "FAILED" || job.status === "CANCELLED" || job.status === "TIMEOUT") {
          throw new Error(job.errorMessage || job.error || `GENERATION_FAILED: Shot #${shot.shotNumber}`);
        }
      }

      if (!downloadedPath || !fs.existsSync(downloadedPath)) {
        throw new Error(`ASSET_NOT_DOWNLOADED: Shot #${shot.shotNumber}`);
      }
      const validation = await validateVideoFile(downloadedPath);
      if (!validation.isValid) throw new Error(`ASSET_INVALID: ${validation.error}`);

      const asset = await assetManager.registerAsset({
        projectId: hooks.projectId,
        executionId: hooks.executionId,
        nodeId: node.id,
        shotId,
        type: "video",
        filePath: downloadedPath,
        provider: "google_flow",
        providerMediaId: result.job.flowTaskId,
        jobId,
        accountId: hooks.accountId,
        validationStatus: "valid",
      });

      this.updateProject(hooks.projectId, (current) => {
        return applyValidatedShotReplacement(current, {
          projectId: hooks.projectId,
          executionId: hooks.executionId,
          nodeId: node.id,
          shotId,
          filePath: downloadedPath,
          assetId: asset.id,
          validatedDuration: validation.duration,
        });
      });

      hooks.onProgress(node.id, {
        status: "completed",
        progressPercent: 100,
        message: `Shot #${shot.shotNumber} selesai dan tervalidasi.`,
        jobId,
      });
      return { outputs: { video_out: downloadedPath, assetId: asset.id }, externalAssetPath: downloadedPath };
    });
  }

  private async executeMusic(node: WorkflowNode, context: WorkflowExecutionContext, hooks: ExecutorHooks) {
    const project = this.ensureProject(hooks.projectId);
    if (!project.soundtrack?.prompt) return { outputs: { audio_out: null } };
    if (project.soundtrack.audioUrl && fs.existsSync(project.soundtrack.audioUrl)) {
      return { outputs: { audio_out: project.soundtrack.audioUrl }, externalAssetPath: project.soundtrack.audioUrl };
    }
    if (context.abortSignal?.aborted) throw new Error("EXECUTION_CANCELLED");

    hooks.onProgress(node.id, { status: "running", message: "Membuat soundtrack via Google Flow Music..." });
    const result = await musicAutomationController.generateMusic({
      projectId: hooks.projectId,
      accountId: hooks.accountId,
      profileId: hooks.profileId,
      prompt: project.soundtrack.prompt,
      genreOrMood: project.soundtrack.genreOrMood,
      durationSeconds: project.soundtrack.durationSeconds || 15,
    });
    if (!result.success || !result.audioPath) {
      // MusicFX is an optional layer. A provider/session failure must not block
      // the validated shots and the final master render.
      hooks.onProgress(node.id, {
        status: "completed",
        progressPercent: 100,
        message: `Soundtrack dilewati: ${result.error || "MusicFX tidak tersedia"}. Render lanjut tanpa musik.`,
      });
      return { outputs: { audio_out: null } };
    }

    const asset = await assetManager.registerAsset({
      projectId: hooks.projectId,
      executionId: hooks.executionId,
      nodeId: node.id,
      type: "audio",
      filePath: result.audioPath,
      provider: "flow_music",
    });
    this.updateProject(hooks.projectId, (current) => ({
      ...current,
      soundtrack: {
        ...current.soundtrack,
        audioUrl: result.audioPath,
        assetId: asset.id,
        status: "completed",
      },
    }));
    hooks.onProgress(node.id, { status: "completed", progressPercent: 100, message: "Soundtrack selesai." });
    return { outputs: { audio_out: result.audioPath, assetId: asset.id }, externalAssetPath: result.audioPath };
  }

  private async executeVoiceover(node: WorkflowNode, context: WorkflowExecutionContext, hooks: ExecutorHooks) {
    const project = this.ensureProject(hooks.projectId);
    const voice = project.voiceover?.voiceName || "id-ID-ArdiNeural";
    const queuedIds = new Set(hooks.queuedShotIds);
    const tempDir = path.join(getDataRoot(), "cache", "tts_audio");
    fs.mkdirSync(tempDir, { recursive: true });
    let produced = 0;

    for (const shot of project.shots || []) {
      if (!queuedIds.has(shot.id)) continue;
      if (!shot.narration || !shot.narration.trim()) continue;
      if (shot.ttsAudioPath && fs.existsSync(shot.ttsAudioPath)) continue;
      if (context.abortSignal?.aborted) throw new Error("EXECUTION_CANCELLED");
      hooks.onProgress(node.id, {
        status: "running",
        message: `Membuat voiceover Shot #${shot.shotNumber}...`,
      });
      const filePath = path.join(tempDir, `tts_${hooks.executionId}_${shot.id}.mp3`);
      await runCommand("edge-tts", ["--voice", voice, "--text", shot.narration.trim(), "--write-media", filePath]);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).size <= 100) {
        throw new Error(`TTS_FAILED: Shot #${shot.shotNumber}`);
      }
      const asset = await assetManager.registerAsset({
        projectId: hooks.projectId,
        executionId: hooks.executionId,
        nodeId: node.id,
        shotId: shot.id,
        type: "audio",
        filePath,
        provider: "edge_tts",
      });
      this.updateProject(hooks.projectId, (current) => ({
        ...current,
        shots: current.shots.map((item: any) =>
          item.id === shot.id
            ? { ...item, ttsAudioPath: filePath, ttsAssetId: asset.id, ttsDuration: asset.duration }
            : item
        ),
      }));
      produced += 1;
    }

    hooks.onProgress(node.id, { status: "completed", progressPercent: 100, message: `Voiceover selesai (${produced} klip).` });
    return { outputs: { audio_out: produced > 0 ? "tts_generated" : null } };
  }

  private async executeTimeline(node: WorkflowNode, context: WorkflowExecutionContext, hooks: ExecutorHooks) {
    if (context.abortSignal?.aborted) throw new Error("EXECUTION_CANCELLED");
    const project = this.ensureProject(hooks.projectId);
    const queuedIds = new Set(hooks.queuedShotIds);
    const graphPlan = analyzeCanvasExecution(project);
    const renderShots = project.shots
      .filter((shot: any) => queuedIds.has(shot.id))
      .map((shot: any) => ({ ...shot, excludedFromRender: false }));
    const canvasOverlays = buildCanvasOverlayClips({
      shots: renderShots,
      nodes: project.canvasNodes,
      edges: project.canvasLayout?.edges,
    });
    const compositionProject = {
      ...project,
      shots: renderShots,
      overlays: [
        ...(project.overlays || []).filter((clip: any) => !String(clip?.id || "").startsWith("ov-canvas-")),
        ...canvasOverlays,
      ],
      // A Soundtrack node disconnected from Flow Music contributes no BGM. The
      // flag is written explicitly so a stale exclusion cannot leak into a run
      // where the node has been reconnected.
      soundtrack: project.soundtrack
        ? {
            ...project.soundtrack,
            excludedFromRender: !graphPlan.musicConnected,
            ...(graphPlan.musicConnected ? {} : { audioUrl: undefined, assetId: undefined }),
          }
        : project.soundtrack,
    };
    const reconciliation = reconcileTimeline(compositionProject as any);
    const timeline = reconciliation.rebuilt
      ? buildMultitrackTimeline(compositionProject as any).timeline
      : reconciliation.timeline;
    const revision = reconciliation.rebuilt
      ? (project.timelineRevision || 0) + 1
      : project.timelineRevision || 0;
    // Persist the *rendered* plan, not just the timeline: canvas media overlays,
    // disconnected shots and a gated soundtrack must be visible in the Studio
    // Editor so it reproduces the master instead of the pre-run canvas state.
    this.updateProject(hooks.projectId, (current: any) => {
      const withTimeline = markTimelineRevision(current, timeline, revision);
      return {
        ...withTimeline,
        overlays: compositionProject.overlays,
        shots: (withTimeline.shots || []).map((shot: any) => ({
          ...shot,
          excludedFromRender: !queuedIds.has(shot.id),
        })),
        soundtrack: withTimeline.soundtrack
          ? { ...withTimeline.soundtrack, excludedFromRender: !graphPlan.musicConnected }
          : withTimeline.soundtrack,
      };
    });
    hooks.onProgress(node.id, {
      status: "completed",
      progressPercent: 100,
      message: reconciliation.rebuilt ? `Timeline disusun ulang (revisi ${revision}).` : "Timeline manual dipertahankan.",
    });
    return { outputs: { composition_out: { timeline, revision } } };
  }

  private async executeRender(node: WorkflowNode, context: WorkflowExecutionContext, hooks: ExecutorHooks) {
    if (context.abortSignal?.aborted) throw new Error("EXECUTION_CANCELLED");
    const project = this.ensureProject(hooks.projectId);
    const timelineRevision = project.timelineRevision || 0;
    const queuedIds = new Set(hooks.queuedShotIds);
    const graphPlan = analyzeCanvasExecution(project);
    const renderShots = project.shots
      .filter((shot: any) => queuedIds.has(shot.id))
      .map((shot: any) => ({ ...shot, excludedFromRender: false }));
    const canvasOverlays = buildCanvasOverlayClips({
      shots: renderShots,
      nodes: project.canvasNodes,
      edges: project.canvasLayout?.edges,
    });
    const compositionProject = {
      ...project,
      shots: renderShots,
      overlays: [
        ...(project.overlays || []).filter((clip: any) => !String(clip?.id || "").startsWith("ov-canvas-")),
        ...canvasOverlays,
      ],
      // A Soundtrack node disconnected from Flow Music contributes no BGM. The
      // flag is written explicitly so a stale exclusion cannot leak into a run
      // where the node has been reconnected.
      soundtrack: project.soundtrack
        ? {
            ...project.soundtrack,
            excludedFromRender: !graphPlan.musicConnected,
            ...(graphPlan.musicConnected ? {} : { audioUrl: undefined, assetId: undefined }),
          }
        : project.soundtrack,
    };
    hooks.onProgress(node.id, { status: "running", message: "Merender master video dari timeline canonical..." });

    const result = await studioRenderMaster({
      project: compositionProject as any,
      isAutoPilot: true,
      settings: {
        format: project.exportSettings?.format || "mp4",
        resolution: project.exportSettings?.resolution || "1080p",
        fps: project.exportSettings?.fps || 30,
        bitrate: project.exportSettings?.bitrateMbps,
      },
    });
    if (!result.success || !result.filePath) throw new Error(result.error || "RENDER_FAILED");
    const validation = await validateVideoFile(result.filePath);
    if (!validation.isValid) throw new Error(`RENDER_OUTPUT_INVALID: ${validation.error}`);

    await assetManager.registerAsset({
      projectId: hooks.projectId,
      executionId: hooks.executionId,
      nodeId: node.id,
      type: "video",
      filePath: result.filePath,
      provider: "ffmpeg_master",
      validationStatus: "valid",
    });

    this.updateProject(hooks.projectId, (current) => {
      const history = Array.isArray(current.renderState?.history) ? current.renderState.history : [];
      return {
        ...current,
        renderState: {
          status: "completed",
          masterVideoPath: result.filePath,
          timelineRevision,
          executionId: hooks.executionId,
          renderedAt: Date.now(),
          history: [
            ...history,
            {
              executionId: hooks.executionId,
              path: result.filePath!,
              timelineRevision,
              renderedAt: Date.now(),
              valid: true,
            },
          ],
        },
      };
    });

    hooks.onProgress(node.id, { status: "completed", progressPercent: 100, message: "Master video selesai dan tervalidasi." });
    return { outputs: { master_out: result.filePath }, externalAssetPath: result.filePath };
  }
}

export const workflowExecutors = new WorkflowExecutors();