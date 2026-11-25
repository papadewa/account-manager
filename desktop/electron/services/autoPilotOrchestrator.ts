import fs from "fs";
import crypto from "crypto";
import path from "path";
import { execFile } from "child_process";
import { getDataRoot } from "../portable.js";
import { autoPilotJobManager, AutoPilotSession, AutoPilotState } from "./autoPilotJobManager.js";
import { googleFlowService } from "./googleFlowService.js";
import { ensureStudioSession } from "./studioQuotaGate.js";
import { canvasWebviewRegistry } from "./flowAutomation/canvasWebviewRegistry.js";
import { validateVideoFile } from "./mediaValidator.js";
import { buildMultitrackTimeline } from "./studioTimelineBuilder.js";
import { studioRenderMaster } from "./studioService.js";
import { studioJobManager } from "./studioJobManager.js";
import { assetManager } from "./assetManager.js";
import { compileProjectToWorkflow } from "./workflow/projectWorkflowCompiler.js";
import { workflowValidator } from "./workflow/workflowValidator.js";
import { workflowEngine } from "./workflow/workflowEngine.js";
import { musicAutomationController } from "./flowAutomation/musicAutomationController.js";
import { buildAutomaticMusicCues } from "./filmScoringService.js";
import type { MusicCue } from "../../src/studio/types.js";
import { synthesizeVoiceover } from "./ttsService.js";
import { analyzeCanvasExecution } from "../../../shared/canvasExecution.js";
import { narrationOnly } from "../../../shared/narration.js";
import { composeShotPrompt } from "../../../shared/shotPrompt.js";
import { normalizeFlowAspectRatio } from "./flowAutomation/flowConfig.js";
import { buildCanvasOverlayClips } from "../../../shared/canvasOverlays.js";

// Helper to run executable with promise
function runCommand(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`Command failed: ${command} ${args.join(" ")}\n${stderr || error.message}`));
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

class AutoPilotOrchestrator {
  private activeSessions: Map<string, boolean> = new Map();
  private mainWindowGetter: (() => any) | null = null;
  private store: any = null;

  public init(deps: { getMainWindow: () => any; store: any }) {
    this.mainWindowGetter = deps.getMainWindow;
    this.store = deps.store;
  }

  private broadcast(channel: string, data: any) {
    if (this.mainWindowGetter) {
      const win = this.mainWindowGetter();
      if (win && !win.isDestroyed()) {
        win.webContents.send(channel, data);
      }
    }
  }

  /**
   * Starts or resumes the full 1-Click Auto-Pilot pipeline.
   */
  public async startPipeline(params: {
    project: any;
    accountId: string;
    onProgress?: (progress: any) => void;
  }): Promise<{ success: boolean; session: AutoPilotSession; error?: string }> {
    const { project, accountId } = params;
    const account = this.store?.getAccount(accountId);
    const profileId = account?.profileId || "default";

    // A project remembers the Flow account it was rendered with. Dispatching to
    // a different account would open that account's hidden worker and generate
    // outside the canvas the user is looking at.
    const boundAccountId = String(project?.targetAccountId || "");
    if (boundAccountId && accountId && boundAccountId !== accountId) {
      return {
        success: false,
        session: null as any,
        error: `AKUN_FLOW_TIDAK_COCOK: Proyek '${project.id}' terikat ke akun Google Flow '${boundAccountId}', bukan '${accountId}'. Pilih akun tersebut di Flow Canvas lalu jalankan Auto-Pilot lagi.`,
      };
    }

    // Mutual exclusion check with Workflow Engine V1
    try {
      const { workflowExecutionService } = await import("./workflow/workflowExecutionService.js");
      const activeWf = workflowExecutionService.getActiveExecution(project.id);
      if (activeWf) {
        return {
          success: false,
          session: null as any,
          error: `Proyek '${project.id}' sedang aktif dieksekusi oleh Workflow Engine V1 (${activeWf.executionId}). Eksekusi simultan ditolak.`,
        };
      }
    } catch {}

    // Studio quota gate: start/reuse a 1-hour session before running.
    const quotaGate = await ensureStudioSession();
    if (!quotaGate.allowed) {
      return { success: false, session: null as any, error: quotaGate.error || "Kuota Creative Studio tidak tersedia." };
    }

    // 1. Check or create persistent session
    let session = autoPilotJobManager.getActiveSessionForProject(project.id);
    if (!session) {
      session = autoPilotJobManager.createSession({
        projectId: project.id,
        accountId,
        profileId,
        shots: project.shots,
      });
    }

    const sessionId = session.sessionId;
    this.activeSessions.set(sessionId, true);

    const updateState = (
      state: AutoPilotState,
      progressPercent: number,
      msg: string,
      extraUpdates: Partial<AutoPilotSession> = {}
    ) => {
      const updated = autoPilotJobManager.updateSession(sessionId, {
        state,
        overallProgressPercent: progressPercent,
        currentActionMessage: msg,
        ...extraUpdates,
      });
      if (updated) {
        this.broadcast("studio:autoPilotProgress", updated);
        if (params.onProgress) params.onProgress(updated);
      }
      return updated;
    };

    try {
      // -----------------------------------------------------------------------
      // PHASE 1: VALIDATING WORKFLOW DAG & BLUEPRINT (PHASE 15D)
      // -----------------------------------------------------------------------
      const workflow = compileProjectToWorkflow(project);
      const workflowValidation = workflowValidator.validate(workflow);
      if (!workflowValidation.valid) {
        const errMsg = workflowValidation.errors.map((e) => `[${e.code}] ${e.message}`).join("; ");
        updateState("FAILED", 5, `Validasi DAG Workflow gagal: ${errMsg}`, {
          activeNodeId: "node-script",
          nodeStatuses: { "node-script": "failed" },
        });
        throw new Error(`Validasi DAG Workflow gagal: ${errMsg}`);
      }

      // Build topological execution plan
      const executionPlan = workflowEngine.buildExecutionPlan(workflow);

      const initialNodeStatuses: Record<string, string> = {
        "node-script": "running",
        "node-flow-browser": "idle",
        "node-soundtrack": "idle",
        "node-music-browser": "idle",
        "node-timeline-output": "idle",
      };
      project.shots.forEach((s: any) => {
        initialNodeStatuses[`shot-${s.id}`] = s.videoUrl ? "completed" : "idle";
      });

      updateState("VALIDATING", 5, "Memverifikasi sesi akun Google Flow & DAG Workflow...", {
        activeNodeId: "node-script",
        nodeStatuses: initialNodeStatuses,
      });

      // Auto-Pilot may only drive the Flow Canvas the user sees. Without a
      // registered canvas webview the service would fall back to a hidden
      // background worker, which can be signed into a different Google
      // identity than the account shown in the canvas.
      if (!canvasWebviewRegistry.resolve(accountId, "google_flow")) {
        throw new Error(
          "Auto-Pilot hanya berjalan melalui Tab Flow Canvas. Buka Flow Canvas untuk akun Google Flow yang dipilih, pastikan node Google Flow sudah tampil, lalu jalankan Auto-Pilot lagi."
        );
      }

      const flowCheck = await googleFlowService.checkAccountStatus(accountId);
      if (flowCheck.status === "AUTH_REQUIRED" || flowCheck.status === "AUTHENTICATING") {
        throw new Error("Akun Google Flow terpilih memerlukan login terlebih dahulu.");
      }

      if (project.shots.length === 0) {
        throw new Error("Project tidak memiliki shot untuk digenerate.");
      }

      // Canvas graph is authoritative: only shots with a directed path to the
      // Google Flow node enter the queue. The worker is single-flight, so the
      // queue is processed in shot order rather than firing all shots at once.
      const graphPlan = analyzeCanvasExecution(project);
      if (graphPlan.errors.length > 0) {
        throw new Error(`Rencana eksekusi canvas tidak valid: ${graphPlan.errors.join(" ")}`);
      }
      const queuedShotIds = new Set(graphPlan.queuedShotIds);
      const queuedShots = project.shots.filter((shot: any) => queuedShotIds.has(shot.id));
      const totalShots = queuedShots.length;
      if (totalShots === 0) {
        throw new Error("Tidak ada Shot tersambung yang dapat dijalankan oleh Google Flow.");
      }

      // -----------------------------------------------------------------------
      // PHASE 2 & 3: SHOT-BY-SHOT GENERATION & VALIDATION LOOP
      // -----------------------------------------------------------------------
      const updatedShots = [...project.shots];
      const dataRoot = getDataRoot();
      const cacheDir = path.join(dataRoot, "cache", "flow_downloads");
      fs.mkdirSync(cacheDir, { recursive: true });

      // Pre-flight check: Verify Google Flow readiness before starting shot generation
      updateState("CHECKING_PROVIDER_CAPABILITIES", 8, "Memeriksa kesiapan kanvas Google Flow...");
      const readiness = await googleFlowService.verifyGenerationReadiness(accountId);
      if (!readiness.isReady) {
        const errorMsg = `Google Flow belum siap: ${readiness.reason}`;
        updateState("FAILED", 8, errorMsg, {
          activeNodeId: "node-flow-browser",
          nodeStatuses: {
            "node-script": "completed",
            "node-flow-browser": "failed",
            "node-soundtrack": "idle",
            "node-music-browser": "idle",
            "node-timeline-output": "idle",
          },
        });
        throw new Error(errorMsg);
      }

      for (let i = 0; i < totalShots; i++) {
        if (!this.activeSessions.get(sessionId)) {
          updateState("CANCELLED", session.overallProgressPercent, "Auto-Pilot dihentikan oleh pengguna.");
          return { success: false, session: autoPilotJobManager.getSession(sessionId)! };
        }

        const shot = queuedShots[i];
        const projectShotIndex = updatedShots.findIndex((item) => item.id === shot.id);
        const shotProgressBase = Math.floor((i / totalShots) * 70);

        // Build live node statuses for this shot execution
        const liveStatuses: Record<string, string> = {
          "node-script": "completed",
          "node-flow-browser": "running",
          "node-soundtrack": "idle",
          "node-music-browser": "idle",
          "node-timeline-output": "idle",
        };
        for (const candidate of project.shots) {
          if (!queuedShotIds.has(candidate.id)) {
            liveStatuses[`shot-${candidate.id}`] = "disconnected";
          } else if (candidate.id === shot.id) {
            liveStatuses[`shot-${candidate.id}`] = "running";
          } else if (queuedShots.slice(0, i).some((done: any) => done.id === candidate.id)) {
            liveStatuses[`shot-${candidate.id}`] = "completed";
          } else {
            liveStatuses[`shot-${candidate.id}`] = "queued";
          }
        }

        // Check if shot already has a valid physical video
        if (shot.videoUrl && fs.existsSync(shot.videoUrl)) {
          const check = await validateVideoFile(shot.videoUrl);
          if (check.isValid) {
            updatedShots[projectShotIndex] = {
              ...shot,
              sourceDuration: check.duration || shot.durationSeconds || 5,
              validatedDuration: check.duration,
              status: "completed",
            };
            liveStatuses[`shot-${shot.id}`] = "completed";
            autoPilotJobManager.updateShot(sessionId, shot.id, {
              state: "READY",
              videoAssetPath: shot.videoUrl,
              mediaMetadata: {
                duration: check.duration || shot.durationSeconds || 5,
                width: check.width || 1280,
                height: check.height || 720,
                codec: check.codec || "h264",
              },
            });
            updateState(
              "GENERATING",
              shotProgressBase,
              `[Shot ${i + 1}/${totalShots}] Video sudah valid; tidak diantrikan ulang.`,
              {
                currentShotIndex: i,
                activeNodeId: `shot-${shot.id}`,
                nodeStatuses: liveStatuses,
              }
            );
            continue;
          }
        }

        // Generate Shot via Google Flow
        updateState(
          "SUBMITTING",
          shotProgressBase,
          `[Shot ${i + 1}/${totalShots}] Mengirim prompt ke Google Flow Veo...`,
          {
            currentShotIndex: i,
            activeNodeId: `shot-${shot.id}`,
            nodeStatuses: liveStatuses,
          }
        );

        autoPilotJobManager.updateShot(sessionId, shot.id, {
          state: "SUBMITTING",
          updatedAt: Date.now(),
        });

        // Characters linked to this shot (assignment or canvas edge) are part
        // of the prompt sent to Google Flow.
        const composedPrompt = composeShotPrompt({
          shot,
          characters: project.characters,
          edges: project.canvasLayout?.edges,
          canvasNodes: project.canvasNodes,
          style: project.visualStyle,
        });

        let genResult = await googleFlowService.submitGeneration({
          projectId: project.id,
          shotId: shot.id,
          nodeId: `shot-${shot.id}`,
          accountId,
          prompt: composedPrompt.prompt,
          aspectRatio: normalizeFlowAspectRatio(project.aspectRatio),
          durationSeconds: Math.max(1, Math.round(Number(shot.durationSeconds) || 8)),
          shotNumber: shot.shotNumber,
          referenceImagePath: composedPrompt.referenceImage,
          referenceImagePaths: composedPrompt.referenceImages,
        });

        if (!genResult.success || !genResult.job) {
          liveStatuses[`shot-${shot.id}`] = "failed";
          updateState("FAILED", shotProgressBase, genResult.error || `Gagal mengirim Shot #${shot.shotNumber}`, {
            activeNodeId: `shot-${shot.id}`,
            nodeStatuses: liveStatuses,
          });
          throw new Error(genResult.error || `Gagal mengirim Shot #${shot.shotNumber} ke Google Flow`);
        }

        autoPilotJobManager.updateShot(sessionId, shot.id, {
          state: "GENERATING",
          flowTaskId: genResult.job.flowTaskId,
          updatedAt: Date.now(),
        });

        // Monitor job until COMPLETED and asset downloaded
        updateState(
          "GENERATING",
          shotProgressBase,
          `[Shot ${i + 1}/${totalShots}] Google Flow sedang merender video AI...`,
          {
            activeNodeId: "node-flow-browser",
            nodeStatuses: liveStatuses,
          }
        );

        let jobCompleted = false;
        let pollAttempts = 0;
        let downloadedPath = "";

        while (!jobCompleted && pollAttempts < 240) {
          if (!this.activeSessions.get(sessionId)) break;
          pollAttempts++;
          await new Promise((r) => setTimeout(r, 2500));

          const currentJob = studioJobManager.getJob(genResult.job.jobId);
          if (currentJob?.status === "COMPLETED" && currentJob.downloadedAssetPath) {
            jobCompleted = true;
            downloadedPath = currentJob.downloadedAssetPath;
            break;
          } else if (currentJob?.status === "DOWNLOADING") {
            liveStatuses[`shot-${shot.id}`] = "downloading";
            updateState("DOWNLOADING", shotProgressBase, `[Shot ${i + 1}/${totalShots}] Mengunduh berkas video AI...`, {
              activeNodeId: `shot-${shot.id}`,
              nodeStatuses: liveStatuses,
            });
          } else if (currentJob?.status === "FAILED" || currentJob?.status === "TIMEOUT") {
            const isDownloadFail = currentJob.stage === "DOWNLOAD_FAILED" || currentJob.errorCode === "DOWNLOAD_FAILED";
            liveStatuses[`shot-${shot.id}`] = isDownloadFail ? "download_failed" : "generation_failed";
            const failMessage = currentJob.errorMessage || currentJob.error || currentJob.statusMessage || "Error tidak diketahui dari Google Flow.";
            const userMsg = isDownloadFail
              ? `Shot #${shot.shotNumber}: Render AI selesai, namun ${failMessage} (Dapat diunduh ulang tanpa render ulang).`
              : `Generasi Shot #${shot.shotNumber} gagal: ${failMessage}`;
            updateState("FAILED", shotProgressBase, userMsg, {
              activeNodeId: `shot-${shot.id}`,
              nodeStatuses: liveStatuses,
            });
            throw new Error(userMsg);
          }
        }

        // Guard against downloading the same video for multiple shots: if the
        // freshly downloaded file is byte-identical to a previous shot's file,
        // retry the download a few times before accepting it.
        const previousShotHashes = updatedShots
          .slice(0, projectShotIndex)
          .map((s: any) => s.videoUrl)
          .filter((p: string) => p && fs.existsSync(p))
          .map((p: string) => crypto.createHash("md5").update(fs.readFileSync(p)).digest("hex"));

        let downloadAttempts = 0;
        while (downloadedPath && downloadAttempts < 3) {
          downloadAttempts++;
          const currentHash = crypto.createHash("md5").update(fs.readFileSync(downloadedPath)).digest("hex");
          if (!previousShotHashes.includes(currentHash)) break;
          console.warn(`[AutoPilot] Downloaded file duplicates a previous shot; retrying download for ${shot.id}`);
          const retry = await googleFlowService.retryShotDownload(genResult.job.jobId);
          if (retry.success && retry.filePath) {
            downloadedPath = retry.filePath;
          } else {
            break;
          }
          await new Promise((r) => setTimeout(r, 2000));
        }

        if (!jobCompleted || !downloadedPath) {
          liveStatuses[`shot-${shot.id}`] = "failed";
          const timeoutMessage = `Waktu tunggu render video Shot #${shot.shotNumber} habis setelah 10 menit. Provider tidak menyelesaikan generasi.`;
          updateState("FAILED", shotProgressBase, timeoutMessage, {
            activeNodeId: `shot-${shot.id}`,
            nodeStatuses: liveStatuses,
          });
          throw new Error(timeoutMessage);
        }

        // Validate downloaded asset using FFprobe
        updateState(
          "VALIDATING_ASSET",
          shotProgressBase,
          `[Shot ${i + 1}/${totalShots}] Memvalidasi video stream & codec via ffprobe...`
        );

        const validation = await validateVideoFile(downloadedPath);
        if (!validation.isValid) {
          throw new Error(`Video Shot #${shot.shotNumber} tidak valid: ${validation.error}`);
        }

        const videoAsset = await assetManager.registerAsset({
          projectId: project.id,
          shotId: shot.id,
          type: "video",
          filePath: downloadedPath,
          provider: "google_flow",
        });

        updatedShots[projectShotIndex] = {
          ...shot,
          videoUrl: downloadedPath,
          validatedDuration: validation.duration,
          assetId: videoAsset.id,
          sourceDuration: validation.duration,
          status: "completed",
        };

        autoPilotJobManager.updateShot(sessionId, shot.id, {
          state: "READY",
          videoAssetPath: downloadedPath,
          mediaMetadata: {
            duration: validation.duration || shot.durationSeconds || 5,
            width: validation.width || 1280,
            height: validation.height || 720,
            codec: validation.codec || "h264",
          },
          updatedAt: Date.now(),
        });
      }

      // -----------------------------------------------------------------------
      // PHASE 4: NARRATION (EDGE-TTS) PER SHOT
      // -----------------------------------------------------------------------
      const ttsStatuses: Record<string, string> = {
        "node-script": "completed",
        "node-flow-browser": "completed",
        "node-soundtrack": "running",
        "node-music-browser": "idle",
        "node-timeline-output": "idle",
      };
      updatedShots.forEach((s: any) => {
        ttsStatuses[`shot-${s.id}`] = "completed";
      });

      updateState("ASSEMBLING_TIMELINE", 68, "Membuat voiceover Edge-TTS untuk teks narasi...", {
        activeNodeId: "node-soundtrack",
        nodeStatuses: ttsStatuses,
      });

      const voiceModel = project.voiceover?.voiceName || "id-ID-ArdiNeural";
      const tempAudioDir = path.join(dataRoot, "cache", "tts_audio");
      fs.mkdirSync(tempAudioDir, { recursive: true });

      for (let i = 0; i < updatedShots.length; i++) {
        const s = updatedShots[i];
        // Disconnected shots are not rendered, so they get no narration either.
        if (!queuedShotIds.has(s.id)) continue;
        // Dialogue is voiced by the video generator, so A1 stays narrator-only.
        const narratorText = narrationOnly(s.narration);
        if (narratorText) {
          const ttsFile = path.join(tempAudioDir, `tts_${s.id}_${Date.now()}.mp3`);
          try {
            await synthesizeVoiceover(voiceModel, narratorText, ttsFile);
            if (fs.existsSync(ttsFile) && fs.statSync(ttsFile).size > 100) {
              s.ttsAudioPath = ttsFile;
              // Register TTS asset centrally
              try {
                const audioAsset = await assetManager.registerAsset({
                  projectId: project.id,
                  shotId: s.id,
                  type: "audio",
                  filePath: ttsFile,
                  provider: "edge_tts",
                });
                s.ttsAssetId = audioAsset.id;
                s.ttsDuration = audioAsset.duration;
              } catch {}
            }
          } catch (ttsErr) {
            console.warn(`[AutoPilot] Edge-TTS warning for Shot #${s.shotNumber}:`, ttsErr);
          }
        }
      }

      // The canvas gate decides the timeline: shots disconnected from the Flow
      // node are excluded from the composition and master render, but stay in
      // the project so reconnecting them restores the shot.
      const renderShots = updatedShots
        .filter((shot) => queuedShotIds.has(shot.id))
        .map((shot) => ({ ...shot, excludedFromRender: false }));

      // -----------------------------------------------------------------------
      // PHASE 4B: AUTOMATIC FILM SCORING (GOOGLE FLOW MUSIC / MUSICFX)
      // -----------------------------------------------------------------------
      // One continuous cue per mood run, not one cue per shot. The library is
      // checked first so repeated moods reuse music instead of regenerating it.
      let musicCues: MusicCue[] = Array.isArray(project.musicCues) ? project.musicCues : [];
      let completedMusicCues = musicCues.filter(
        (cue) => cue.status === "completed" && Boolean(cue.audioUrl)
      );

      if (graphPlan.musicConnected) {
        updateState("ASSEMBLING_TIMELINE", 72, "Menganalisis mood setiap shot dan menyusun cue musik otomatis...", {
          activeNodeId: "node-music-browser",
          nodeStatuses: {
            ...ttsStatuses,
            "node-soundtrack": "running",
            "node-music-browser": "running",
          },
        });

        try {
          const scoring = await buildAutomaticMusicCues({
            project: { ...project, shots: renderShots },
            shots: renderShots,
            accountId,
            profileId,
            fps: project.exportSettings?.fps || 30,
            onProgress: (progress) => {
              const nodeStatuses: Record<string, string> = {
                ...ttsStatuses,
                "node-soundtrack": "running",
                "node-music-browser": "running",
              };
              updateState("ASSEMBLING_TIMELINE", 72, progress.message, {
                activeNodeId: progress.phase === "generating" ? "node-music-browser" : "node-soundtrack",
                nodeStatuses,
              });
            },
          });
          musicCues = scoring.cues;
          completedMusicCues = musicCues.filter(
            (cue) => cue.status === "completed" && Boolean(cue.audioUrl)
          );
          project.musicCues = musicCues;
          if (scoring.failed > 0) {
            console.warn(
              `[AutoPilot] Film scoring: ${scoring.generated} generated, ${scoring.reused} reused, ${scoring.failed} failed.`
            );
          }
        } catch (scoringErr) {
          console.warn("[AutoPilot] Film scoring notice:", scoringErr);
        }

        // If every cue failed, fall back to the old single-bed soundtrack so
        // the film still has music rather than silence.
        if (completedMusicCues.length === 0 && project.soundtrack?.prompt) {
          updateState("ASSEMBLING_TIMELINE", 73, "Scoring per-mood gagal; memakai satu soundtrack Flow Music sebagai fallback...", {
            activeNodeId: "node-music-browser",
            nodeStatuses: {
              ...ttsStatuses,
              "node-soundtrack": "running",
              "node-music-browser": "running",
            },
          });
          try {
            const musicRes = await musicAutomationController.generateMusic({
              projectId: project.id,
              accountId,
              profileId,
              prompt: project.soundtrack.prompt,
              genreOrMood: project.soundtrack.genreOrMood,
              durationSeconds: project.soundtrack.durationSeconds || 15,
            });

            if (musicRes.success && musicRes.audioPath) {
              project.soundtrack.audioUrl = musicRes.audioPath;
              project.soundtrack.assetId = musicRes.assetId;
              project.soundtrack.status = "completed";
              project.soundtrack.updatedAt = Date.now();
            }
          } catch (musicErr) {
            console.warn("[AutoPilot] MusicFX fallback notice:", musicErr);
          }
        }
      }

      // -----------------------------------------------------------------------
      // PHASE 5: MANDATORY MULTITRACK TIMELINE CONSTRUCTION
      // -----------------------------------------------------------------------
      const timelineStatuses = {
        ...ttsStatuses,
        "node-soundtrack": "completed",
        "node-music-browser": "completed",
        "node-timeline-output": "running",
      };

      updateState("ASSEMBLING_TIMELINE", 75, "Menyusun struktur multitrack timeline (V1, V2, A1, A2, A3)...", {
        activeNodeId: "node-timeline-output",
        nodeStatuses: timelineStatuses,
      });

      // Disconnecting Soundtrack from Flow Music removes BGM from this render
      // while keeping the generated asset in the project data.
      const renderSoundtrack = graphPlan.musicConnected
        ? { ...(project.soundtrack || {}), excludedFromRender: false }
        : { ...(project.soundtrack || {}), audioUrl: undefined, assetId: undefined, excludedFromRender: true };
      const renderMusicCues = graphPlan.musicConnected ? musicCues : [];
      // Media cards wired to a shot are composited over that shot's window.
      const canvasOverlays = buildCanvasOverlayClips({
        shots: renderShots,
        nodes: project.canvasNodes,
        edges: project.canvasLayout?.edges,
      });
      const renderOverlays = [
        ...(project.overlays || []).filter((clip: any) => !String(clip?.id || "").startsWith("ov-canvas-")),
        ...canvasOverlays,
      ];
      const { timeline, updatedShots: finalShots } = buildMultitrackTimeline({
        ...project,
        shots: renderShots,
        soundtrack: renderSoundtrack,
        musicCues: renderMusicCues,
        overlays: renderOverlays,
      });

      const finalShotById = new Map(finalShots.map((shot) => [shot.id, shot]));
      const updatedProject = {
        ...project,
        shots: updatedShots.map((shot) => ({
          ...(finalShotById.get(shot.id) || shot),
          // Keep the editor aligned with the master: skipped shots stay in the
          // canvas but are excluded from the canonical composition.
          excludedFromRender: !queuedShotIds.has(shot.id),
        })),
        overlays: renderOverlays,
        soundtrack: project.soundtrack
          ? { ...project.soundtrack, excludedFromRender: !graphPlan.musicConnected }
          : project.soundtrack,
        musicCues: graphPlan.musicConnected ? musicCues : project.musicCues,
        timeline,
        updatedAt: Date.now(),
      };

      // -----------------------------------------------------------------------
      // PHASE 6: MASTER VIDEO ASSEMBLY (FFMPEG)
      // -----------------------------------------------------------------------
      updateState("RENDERING", 82, "Menyatukan seluruh track video, audio, dan BGM via FFmpeg...", {
        activeNodeId: "node-timeline-output",
        nodeStatuses: timelineStatuses,
      });

      const renderRes = await studioRenderMaster({
        project: {
          ...updatedProject,
          shots: finalShots,
          soundtrack: renderSoundtrack,
          musicCues: renderMusicCues,
        },
        isAutoPilot: true,
      });

      if (!renderRes || !renderRes.success || !renderRes.filePath) {
        timelineStatuses["node-timeline-output"] = "failed";
        updateState("FAILED", 82, renderRes?.error || "Gagal merender master video via FFmpeg", {
          activeNodeId: "node-timeline-output",
          nodeStatuses: timelineStatuses,
        });
        throw new Error(renderRes?.error || "Gagal merender master video via FFmpeg");
      }

      // Final validation of output master MP4
      updateState("FINALIZING", 95, "Memvalidasi master video MP4 final dengan ffprobe...", {
        activeNodeId: "node-timeline-output",
        nodeStatuses: timelineStatuses,
      });

      const masterValidation = await validateVideoFile(renderRes.filePath);
      if (!masterValidation.isValid) {
        timelineStatuses["node-timeline-output"] = "failed";
        updateState("FAILED", 95, `Master video gagal divalidasi: ${masterValidation.error}`, {
          activeNodeId: "node-timeline-output",
          nodeStatuses: timelineStatuses,
        });
        throw new Error(`Master video gagal divalidasi: ${masterValidation.error}`);
      }

      // -----------------------------------------------------------------------
      // PHASE 7: SUCCESS COMPLETION
      // -----------------------------------------------------------------------
      const allDoneStatuses: Record<string, string> = {
        "node-script": "completed",
        "node-flow-browser": "completed",
        "node-soundtrack": "completed",
        "node-music-browser": "completed",
        "node-timeline-output": "completed",
      };
      finalShots.forEach((s: any) => {
        allDoneStatuses[`shot-${s.id}`] = "completed";
      });
      project.shots.forEach((s: any) => {
        if (!queuedShotIds.has(s.id)) allDoneStatuses[`shot-${s.id}`] = "disconnected";
      });

      const finalSession = updateState(
        "SUCCESS",
        100,
        "Master Video Berhasil Dibuat dari Google Flow!",
        {
          activeNodeId: "node-timeline-output",
          nodeStatuses: allDoneStatuses,
          masterVideoPath: renderRes.filePath,
          masterMetadata: {
            duration: masterValidation.duration || timeline.totalDurationSeconds,
            width: masterValidation.width || 1920,
            height: masterValidation.height || 1080,
            codec: masterValidation.codec || "h264",
            fileSizeBytes: masterValidation.sizeBytes || 0,
          },
        }
      );

      this.broadcast("studio:autoPilotCompleted", {
        session: finalSession,
        project: updatedProject,
        masterVideoPath: renderRes.filePath,
        metadata: finalSession?.masterMetadata,
      });

      return { success: true, session: finalSession! };
    } catch (err: any) {
      console.error("[AutoPilotOrchestrator] Error:", err);
      const failedSession = updateState("FAILED", session.overallProgressPercent, `Gagal: ${err.message}`, {
        error: err.message,
      });
      this.broadcast("studio:autoPilotError", {
        sessionId,
        error: err.message,
      });
      return { success: false, session: failedSession!, error: err.message };
    } finally {
      this.activeSessions.delete(sessionId);
    }
  }

  public cancelPipeline(sessionId: string) {
    if (this.activeSessions.has(sessionId)) {
      this.activeSessions.set(sessionId, false);
      autoPilotJobManager.updateSession(sessionId, {
        state: "CANCELLED",
        currentActionMessage: "Dibatalkan oleh pengguna.",
      });
    }
  }
}

export const autoPilotOrchestrator = new AutoPilotOrchestrator();
