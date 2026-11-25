/**
 * musicAutomationController.ts
 *
 * Phase 15E: Controller for Google Flow Music / MusicFX Automation.
 * Coordinates authenticated browser sessions, prompt injection, progress monitoring,
 * audio retrieval, file validation, asset registration, and timeline assignment.
 */

import fs from "fs";
import path from "path";
import { ensureStudioDir, studioDownloadDir, studioTimestamp } from "../../studioPaths.js";
import {
  MusicGenerationState,
  MusicFXPromptPayload,
  MusicFXGenerationResult,
  MusicAutomationSurface,
} from "./musicAutomationTypes.js";
import { validateAudioFile } from "./musicValidator.js";
import { validateAudioFile as validateAudioWithFFprobe } from "../mediaValidator.js";
import { musicPageAgent } from "./musicPageAgent.js";
import { canvasWebviewRegistry } from "./canvasWebviewRegistry.js";
import { flowSessionManager } from "../flowSessionManager.js";
import { sqliteJobStore } from "../jobQueue/sqliteJobStore.js";
import { assetManager } from "../assetManager.js";
import { studioProjectManager } from "../studioProjectManager.js";

export type MusicBrowserExecutorFn = (
  payload: MusicFXPromptPayload
) => Promise<{ success: boolean; audioBuffer?: Buffer; audioFilePath?: string; audioFormat?: string; audioUrl?: string; error?: string; state?: MusicGenerationState; surface?: MusicAutomationSurface }>;

export class MusicAutomationController {
  private mockExecutor: MusicBrowserExecutorFn | null = null;

  /**
   * For testing & controlled qualification without live Google Flow/MusicFX quota consumption.
   */
  public setMockExecutor(executor: MusicBrowserExecutorFn | null): void {
    this.mockExecutor = executor;
  }

  /**
   * Generates a soundtrack using Google Flow Music / MusicFX.
   */
  public async generateMusic(
    payload: MusicFXPromptPayload
  ): Promise<MusicFXGenerationResult> {
    const now = Date.now();
    const jobId = `job_music_${now}_${Math.random().toString(36).slice(2, 7)}`;
    // Music lands next to its project: Data/Studio/Downloads/<Project>/Music/
    const musicCacheDir = ensureStudioDir(
      studioDownloadDir("music", studioProjectManager.getProject(payload.projectId)?.title)
    );

    // 1. Create persistent SQLite job record for music generation
    const job = sqliteJobStore.createJob({
      id: jobId,
      projectId: payload.projectId,
      accountProfileId: payload.profileId || payload.accountId,
      jobType: "google_flow_music",
      prompt: payload.prompt,
      durationSeconds: payload.durationSeconds || 15,
      provider: "google_flow_music",
      recoveryPolicy: "VERIFY_WITH_PROVIDER",
    });

    sqliteJobStore.addCheckpoint(jobId, "MUSIC_JOB_PREPARED", "INITIAL", {
      prompt: payload.prompt,
      genre: payload.genreOrMood,
      duration: payload.durationSeconds,
    });

    // 2. Prepare & Submit to MusicFX Interface
    sqliteJobStore.updateJobStatus(jobId, "RUNNING", {
      currentStage: "MUSIC_PROMPT_SUBMITTED",
      progress: 20,
    });

    try {
      // Execute via mock executor (if configured for test) or browser agent
      const executionResult = this.mockExecutor
        ? await this.mockExecutor(payload)
        : await this.executeBrowserMusicGeneration(payload);

      if (!executionResult.success) {
        const errorMsg = executionResult.error || "Gagal menghasilkan musik pada antarmuka MusicFX.";
        sqliteJobStore.updateJobStatus(jobId, "NEEDS_USER_ACTION", {
          lastError: errorMsg,
          recoveryPolicy: "NEEDS_USER_ACTION",
        });

        return {
          success: false,
          state: executionResult.state || "NEEDS_USER_ACTION",
          jobId,
          error: errorMsg,
        };
      }

      sqliteJobStore.addCheckpoint(jobId, "MUSIC_PROMPT_SUBMITTED", "MUSIC_EXECUTION_SURFACE", {
        surface: executionResult.surface || "mock",
      });

      // 3. Retrieve & Save Audio File
      sqliteJobStore.updateJobStatus(jobId, "RUNNING", {
        currentStage: "MUSIC_DOWNLOADING",
        progress: 60,
      });

      const audioExt = executionResult.audioFormat ? `.${executionResult.audioFormat.replace(/^\./, "")}` : ".mp3";
      let audioFilePath = path.join(
        musicCacheDir,
        `Music_${studioTimestamp()}_${jobId.slice(-5)}${audioExt}`
      );
      if (executionResult.audioBuffer) {
        fs.writeFileSync(audioFilePath, executionResult.audioBuffer);
      } else if (executionResult.audioFilePath && fs.existsSync(executionResult.audioFilePath)) {
        const srcExt = path.extname(executionResult.audioFilePath) || audioExt;
        audioFilePath = path.join(
          musicCacheDir,
          `Music_${studioTimestamp()}_${jobId.slice(-5)}${srcExt}`
        );
        fs.copyFileSync(executionResult.audioFilePath, audioFilePath);
      } else if (executionResult.audioUrl && fs.existsSync(executionResult.audioUrl)) {
        fs.copyFileSync(executionResult.audioUrl, audioFilePath);
      } else {
        const missingMsg = "Berkas audio MusicFX tidak tersedia setelah generasi selesai.";
        sqliteJobStore.updateJobStatus(jobId, "NEEDS_USER_ACTION", { lastError: missingMsg });
        return { success: false, state: "NEEDS_USER_ACTION", jobId, error: missingMsg };
      }

      // 4. Validate Audio File
      sqliteJobStore.updateJobStatus(jobId, "RUNNING", {
        currentStage: "MUSIC_VALIDATING",
        progress: 80,
      });

      const validation = await validateAudioFile(audioFilePath);
      if (!validation.isValid) {
        const valError = `Validasi audio MusicFX gagal: ${validation.error}`;
        sqliteJobStore.updateJobStatus(jobId, "FAILED", {
          lastError: valError,
          recoveryPolicy: "NEEDS_USER_ACTION",
        });

        return {
          success: false,
          state: "FAILED",
          jobId,
          error: valError,
        };
      }

      // Prefer ffprobe duration for non-MP3 containers (m4a/aac).
      let effectiveDuration = validation.durationSeconds || payload.durationSeconds || 15;
      try {
        const probe = await validateAudioWithFFprobe(audioFilePath);
        if (probe?.isValid && probe.duration && probe.duration > 0) {
          effectiveDuration = probe.duration;
        }
      } catch {}

      // 5. Register in AssetManager
      const asset = await assetManager.registerAsset({
        projectId: payload.projectId,
        jobId,
        type: "audio",
        filePath: audioFilePath,
        duration: effectiveDuration,
        provider: "google_flow_music",
      });

      // 6. Update Project Soundtrack (skipped for per-mood film-scoring cues,
      // which are stored in project.musicCues instead).
      const project = studioProjectManager.getProject(payload.projectId);
      if (project && payload.persistToSoundtrack !== false) {
        const updatedSoundtrack = {
          ...(project.soundtrack || {}),
          prompt: payload.prompt,
          genreOrMood: payload.genreOrMood || project.soundtrack?.genreOrMood,
          durationSeconds: effectiveDuration,
          audioUrl: audioFilePath,
          assetId: asset.id,
          status: "completed" as const,
          updatedAt: Date.now(),
        };
        studioProjectManager.saveProject({
          ...project,
          soundtrack: updatedSoundtrack,
        });
      }

      // 7. Complete persistent job
      sqliteJobStore.updateJobStatus(jobId, "COMPLETED", {
        currentStage: "MUSIC_COMPLETED",
        progress: 100,
        completedAt: Date.now(),
        downloadedAssetPath: audioFilePath,
      });

      sqliteJobStore.addCheckpoint(jobId, "MUSIC_ASSET_REGISTERED", "COMPLETION", {
        assetId: asset.id,
        filePath: audioFilePath,
        duration: validation.durationSeconds,
      });

      return {
        success: true,
        state: "COMPLETED",
        jobId,
        assetId: asset.id,
        audioPath: audioFilePath,
        durationSeconds: validation.durationSeconds,
        surface: executionResult.surface || "mock",
      };
    } catch (e: any) {
      const excMsg = `Kesalahan eksekusi MusicFX: ${e.message}`;
      sqliteJobStore.updateJobStatus(jobId, "FAILED", {
        lastError: excMsg,
        recoveryPolicy: "NEEDS_USER_ACTION",
      });

      return {
        success: false,
        state: "FAILED",
        jobId,
        error: excMsg,
      };
    }
  }

  /**
   * Resolves the visible Flow Music canvas node's WebContents. Returns null
   * when the node is not mounted so the caller can use the worker fallback.
   */
  private async resolveCanvasMusicSurface(accountId: string): Promise<any | null> {
    const webContents = canvasWebviewRegistry.resolve(accountId, "google_flow_music");
    if (!webContents) return null;
    try {
      if (webContents.isLoading?.()) {
        await this.waitForSurfaceReady(webContents, 15000);
      }
      const currentUrl = webContents.getURL?.() || "";
      if (!/flowmusic\.app|music-fx/i.test(currentUrl)) {
        await webContents.loadURL("https://flowmusic.app/");
        await this.waitForSurfaceReady(webContents, 15000);
      } else {
        await new Promise((r) => setTimeout(r, 1200));
      }
      return webContents;
    } catch (err: any) {
      console.warn(
        `[MusicAutomation] Canvas Flow Music surface unavailable, falling back to worker: ${err?.message || err}`
      );
      return null;
    }
  }

  private async waitForSurfaceReady(webContents: any, timeoutMs: number = 15000): Promise<void> {
    if (!webContents || webContents.isDestroyed?.()) return;
    if (typeof webContents.isLoading === "function" && !webContents.isLoading()) {
      await new Promise((r) => setTimeout(r, 1200));
      return;
    }
    await new Promise<void>((resolve) => {
      let resolved = false;
      const cleanup = () => {
        clearTimeout(timer);
        try {
          webContents.removeListener("did-finish-load", done);
          webContents.removeListener("did-stop-loading", done);
          webContents.removeListener("did-fail-load", done);
        } catch {}
      };
      const done = () => {
        if (!resolved) {
          resolved = true;
          cleanup();
          setTimeout(resolve, 1200);
        }
      };
      const timer = setTimeout(done, timeoutMs);
      try {
        webContents.once("did-finish-load", done);
        webContents.once("did-stop-loading", done);
        webContents.once("did-fail-load", done);
      } catch {
        setTimeout(done, 500);
      }
    });
  }

  /**
   * Native browser execution via MusicPageAgent. Prefers the visible Flow
   * Music canvas node, then falls back to the background worker session.
   */
  private async executeBrowserMusicGeneration(
    payload: MusicFXPromptPayload
  ): Promise<{ success: boolean; audioBuffer?: Buffer; audioFilePath?: string; audioFormat?: string; audioUrl?: string; error?: string; state?: MusicGenerationState; surface?: MusicAutomationSurface }> {
    // 1. Check if mock provider is active in MusicPageAgent
    if (musicPageAgent.isMockActive()) {
      const sub = await musicPageAgent.submitPrompt(null, payload);
      if (!sub.success) {
        return { success: false, state: "FAILED", error: sub.error };
      }
      const monitored = await musicPageAgent.monitorGeneration(null, sub.submissionId || "");
      return {
        success: monitored.success,
        audioBuffer: monitored.audioBuffer,
        audioUrl: monitored.audioUrl,
        state: monitored.state,
        error: monitored.error,
      };
    }

    // 2. Primary: the visible Flow Music canvas <webview> registered by the
    // renderer. The engine drives the same browser surface the user sees; the
    // background worker is only a fallback when the node is not mounted.
    let surface: MusicAutomationSurface = "canvas";
    let surfaceWc = await this.resolveCanvasMusicSurface(payload.accountId);

    if (!surfaceWc) {
      surface = "worker";
      let workerSession = flowSessionManager.getWorker(payload.accountId);
      if (!workerSession || !workerSession.webContents || workerSession.webContents.isDestroyed()) {
        const created = await flowSessionManager.getOrCreateWorker(payload.accountId, {
          url: "https://flowmusic.app/",
          ensureReady: true,
        });
        workerSession = created.session || undefined;
      }
      if (!workerSession || !workerSession.webContents || workerSession.webContents.isDestroyed()) {
        return {
          success: false,
          state: "SESSION_REQUIRED",
          error: "Sesi browser MusicFX memerlukan login aktif di tab Google Flow Music.",
        };
      }

      try {
        const currentUrl = workerSession.webContents.getURL?.() || "";
        if (!currentUrl.includes("flowmusic") && !currentUrl.includes("music-fx")) {
          await workerSession.webContents.loadURL("https://flowmusic.app/");
          await new Promise((r) => setTimeout(r, 4000));
        }
      } catch {}

      surfaceWc = workerSession.webContents;
    }

    const sub = await musicPageAgent.submitPrompt(surfaceWc, payload);
    if (!sub.success) {
      return { success: false, state: "FAILED", error: sub.error };
    }

    const monitored = await musicPageAgent.monitorGeneration(
      surfaceWc,
      sub.submissionId || "",
      300000,
      sub.baseline
    );
    if (!monitored.success) {
      return { success: false, state: monitored.state, error: monitored.error };
    }

    if (monitored.audioBuffer) {
      return { success: true, state: "COMPLETED", audioBuffer: monitored.audioBuffer, surface };
    }

    if (monitored.audioUrl) {
      // Flow Music chat UI returns a /song/<id> page, not a media URL. The song
      // is downloaded through its own options menu and intercepted by the session.
      const isSongPage = /\/song\//i.test(monitored.audioUrl);
      if (isSongPage) {
        // Flow Music stores finished songs as public GCS clips named by song id.
        const idMatch = monitored.audioUrl.match(/\/song\/([^/?#]+)/i);
        if (!idMatch) {
          return { success: false, state: "FAILED", error: "SONG_ID_NOT_FOUND: URL lagu tidak mengandung id." };
        }
        const songId = idMatch[1];
        const audioUrl = `https://storage.googleapis.com/producer-app-public/clips/${songId}.m4a`;
        try {
          const resp = await fetch(audioUrl);
          if (!resp.ok) {
            return { success: false, state: "FAILED", error: `DOWNLOAD_HTTP_${resp.status}: Gagal mengunduh audio lagu.` };
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          if (buf.length < 1000) {
            return { success: false, state: "FAILED", error: "AUDIO_TOO_SMALL: Berkas audio lagu tidak valid." };
          }
          return { success: true, state: "COMPLETED", audioBuffer: buf, audioFormat: "m4a", audioUrl, surface };
        } catch (err: any) {
          return { success: false, state: "FAILED", error: `Gagal mengunduh audio lagu: ${err.message}` };
        }
      }

      const dl = await musicPageAgent.downloadAudioBuffer(surfaceWc, monitored.audioUrl);
      if (!dl.success || !dl.audioBuffer) {
        return { success: false, state: "FAILED", error: dl.error || "Gagal mengunduh audio buffer dari browser." };
      }
      return { success: true, state: "COMPLETED", audioBuffer: dl.audioBuffer, audioUrl: monitored.audioUrl, surface };
    }

    return { success: false, state: "FAILED", error: "Audio URL tidak ditemukan pada halaman MusicFX." };
  }
}

export const musicAutomationController = new MusicAutomationController();
