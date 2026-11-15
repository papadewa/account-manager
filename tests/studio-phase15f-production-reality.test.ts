import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { execFileSync } from "child_process";
import { compileProjectToWorkflow, StudioProject } from "../desktop/electron/services/workflow/projectWorkflowCompiler.js";
import { workflowValidator } from "../desktop/electron/services/workflow/workflowValidator.js";
import { workflowEngine } from "../desktop/electron/services/workflow/workflowEngine.js";
import { studioProjectManager } from "../desktop/electron/services/studioProjectManager.js";
import { musicPageAgent } from "../desktop/electron/services/flowAutomation/musicPageAgent.js";
import { musicAutomationController } from "../desktop/electron/services/flowAutomation/musicAutomationController.js";
import { validateAudioFile, validateVideoFile } from "../desktop/electron/services/mediaValidator.js";
import { SqliteJobStore } from "../desktop/electron/services/jobQueue/sqliteJobStore.js";
import { JobRecoveryEngine } from "../desktop/electron/services/jobQueue/jobRecoveryEngine.js";
import { assetManager } from "../desktop/electron/services/assetManager.js";
import { buildMultitrackTimeline } from "../desktop/electron/services/studioTimelineBuilder.js";
import { studioRenderMaster } from "../desktop/electron/services/studioService.js";

describe("Phase 15F — Production Reality Audit & End-to-End Qualification Suite", () => {
  let tempDir: string;
  let testDbPath: string;
  let jobStore: SqliteJobStore;
  let recoveryEngine: JobRecoveryEngine;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-phase15f-test-"));
    testDbPath = path.join(tempDir, "studio_jobs_phase15f.db");
    jobStore = new SqliteJobStore(testDbPath);
    recoveryEngine = new JobRecoveryEngine(jobStore);
  });

  afterEach(() => {
    try {
      jobStore.close();
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Windows file unlock delay
    }
  });

  // =========================================================================
  // WORKSTREAM 1: CANVAS REAL GRAPH EXECUTION EXPERIMENTS (A to F)
  // =========================================================================
  describe("Workstream 1: Canvas Real Graph Execution Experiments", () => {
    it("Experiment A: Dua node video independen terhubung paralel ke node composition dijadwalkan bersamaan", () => {
      const project: StudioProject = {
        id: "proj_exp_a",
        title: "Experiment A Project",
        shots: [
          { id: "shot_1", shotNumber: 1, visualPrompt: "Shot 1 prompt" },
          { id: "shot_2", shotNumber: 2, visualPrompt: "Shot 2 prompt" },
        ],
        canvasLayout: {
          version: 1,
          positions: {
            "node-script": { x: 50, y: 100 },
            "shot-shot_1": { x: 400, y: 50 },
            "shot-shot_2": { x: 400, y: 250 },
            "node-timeline-composition": { x: 800, y: 150 },
            "node-export-master": { x: 1100, y: 150 },
          },
          edges: [
            { id: "e1", source: "node-script", target: "shot-shot_1" },
            { id: "e2", source: "node-script", target: "shot-shot_2" },
            { id: "e3", source: "shot-shot_1", target: "node-timeline-composition" },
            { id: "e4", source: "shot-shot_2", target: "node-timeline-composition" },
            { id: "e5", source: "node-timeline-composition", target: "node-export-master" },
          ],
        },
      };

      const wf = compileProjectToWorkflow(project);
      const validation = workflowValidator.validate(wf);
      expect(validation.valid).toBe(true);

      const plan = workflowEngine.buildExecutionPlan(wf);
      expect(plan.stages.length).toBe(4);

      // Stage 0: Script
      expect(plan.stages[0]).toEqual(["node-script"]);

      // Stage 1: BOTH video shots scheduled concurrently in parallel!
      expect(plan.stages[1]).toContain("node-shot-shot_1");
      expect(plan.stages[1]).toContain("node-shot-shot_2");
      expect(plan.stages[1].length).toBe(2);

      // Stage 2: Composition
      expect(plan.stages[2]).toEqual(["node-timeline-composition"]);

      // Stage 3: Export Master
      expect(plan.stages[3]).toEqual(["node-export-master"]);
    });

    it("Experiment B: Mengubah koneksi menjadi serial shot_1 -> shot_2 mengubah execution plan menjadi bertingkat", () => {
      const project: StudioProject = {
        id: "proj_exp_b",
        title: "Experiment B Serialized",
        shots: [
          { id: "shot_1", shotNumber: 1, visualPrompt: "Shot 1 prompt" },
          { id: "shot_2", shotNumber: 2, visualPrompt: "Shot 2 prompt" },
        ],
        canvasLayout: {
          version: 1,
          edges: [
            { id: "e1", source: "node-script", target: "shot-shot_1" },
            { id: "e2", source: "shot-shot_1", target: "shot-shot_2" }, // Serialized dependency!
            { id: "e3", source: "shot-shot_2", target: "node-timeline-composition" },
            { id: "e4", source: "node-timeline-composition", target: "node-export-master" },
          ],
        },
      };

      const wf = compileProjectToWorkflow(project);
      const plan = workflowEngine.buildExecutionPlan(wf);

      // Now shot_1 and shot_2 CANNOT run in the same stage because shot_2 depends on shot_1
      expect(plan.stages.length).toBe(5);
      expect(plan.stages[0]).toEqual(["node-script"]);
      expect(plan.stages[1]).toEqual(["node-shot-shot_1"]);
      expect(plan.stages[2]).toEqual(["node-shot-shot_2"]);
      expect(plan.stages[3]).toEqual(["node-timeline-composition"]);
      expect(plan.stages[4]).toEqual(["node-export-master"]);
    });

    it("Experiment C: Memutus input wajib pada node shot ditolak oleh validator (MISSING_REQUIRED_INPUT)", () => {
      const project: StudioProject = {
        id: "proj_exp_c",
        title: "Experiment C Severed Input",
        shots: [
          { id: "shot_orphan", shotNumber: 1, visualPrompt: "Orphan shot prompt" },
        ],
        canvasLayout: {
          version: 1,
          edges: [
            // Severed! No edge from node-script to shot_orphan!
            { id: "e1", source: "shot-shot_orphan", target: "node-timeline-composition" },
            { id: "e2", source: "node-timeline-composition", target: "node-export-master" },
          ],
        },
      };

      const wf = compileProjectToWorkflow(project);
      const validation = workflowValidator.validate(wf);
      expect(validation.valid).toBe(false);
      expect(validation.errors.some((e) => e.code === "MISSING_REQUIRED_INPUT")).toBe(true);
      expect(validation.errors.find((e) => e.code === "MISSING_REQUIRED_INPUT")?.nodeId).toBe("node-shot-shot_orphan");
    });

    it("Experiment D: Menghapus node dari project shots memastikan node tersebut tidak dikompilasi atau dieksekusi", () => {
      const project: StudioProject = {
        id: "proj_exp_d",
        title: "Experiment D Removed Node",
        shots: [
          { id: "shot_keep", shotNumber: 1, visualPrompt: "Keep this" },
          // shot_deleted was removed!
        ],
        canvasLayout: {
          version: 1,
          edges: [
            { id: "e1", source: "node-script", target: "shot-shot_keep" },
            { id: "e2", source: "shot-shot_keep", target: "node-timeline-composition" },
            { id: "e3", source: "node-timeline-composition", target: "node-export-master" },
          ],
        },
      };

      const wf = compileProjectToWorkflow(project);
      const nodeIds = wf.nodes.map((n) => n.id);
      expect(nodeIds).toContain("node-shot-shot_keep");
      expect(nodeIds).not.toContain("node-shot-shot_deleted");
    });

    it("Experiment E: Memasukkan circular dependency (A -> B -> A) ditolak oleh 3-color cycle detection (CIRCULAR_DEPENDENCY)", () => {
      const project: StudioProject = {
        id: "proj_exp_e",
        title: "Experiment E Circular",
        shots: [
          { id: "shot_alpha", shotNumber: 1 },
          { id: "shot_bravo", shotNumber: 2 },
        ],
        canvasLayout: {
          version: 1,
          edges: [
            { id: "e1", source: "node-script", target: "shot-shot_alpha" },
            { id: "e2", source: "shot-shot_alpha", target: "shot-shot_bravo" },
            { id: "e3", source: "shot-shot_bravo", target: "shot-shot_alpha" }, // Cycle!
          ],
        },
      };

      const wf = compileProjectToWorkflow(project);
      const validation = workflowValidator.validate(wf);
      expect(validation.valid).toBe(false);
      expect(validation.errors.some((e) => e.code === "CIRCULAR_DEPENDENCY")).toBe(true);
    });

    it("Experiment F: Menyimpan canvas graph ke StudioProjectManager dan membuka ulang mempertahankan struktur graph dan eksekusi", () => {
      const project: StudioProject = {
        id: "proj_exp_f_persist",
        title: "Persisted Graph Project",
        shots: [
          { id: "shot_p1", shotNumber: 1, visualPrompt: "Persisted shot 1" },
        ],
        canvasLayout: {
          version: 1,
          positions: {
            "node-script": { x: 10, y: 10 },
            "shot-shot_p1": { x: 200, y: 200 },
          },
          edges: [
            { id: "edge_persisted_1", source: "node-script", target: "shot-shot_p1" },
            { id: "edge_persisted_2", source: "shot-shot_p1", target: "node-timeline-composition" },
            { id: "edge_persisted_3", source: "node-timeline-composition", target: "node-export-master" },
          ],
        },
      };

      // Save via project manager
      studioProjectManager.saveProject(project as any);

      // Reopen project
      const reloaded = studioProjectManager.getProject("proj_exp_f_persist");
      expect(reloaded).toBeDefined();
      expect(reloaded?.canvasLayout?.edges?.length).toBe(3);
      expect(reloaded?.canvasLayout?.edges?.[0].id).toBe("edge_persisted_1");

      // Recompile workflow from reloaded project
      const wf = compileProjectToWorkflow(reloaded as any);
      expect(wf.edges.length).toBe(3);
      expect(wf.edges.map((e) => e.sourceNodeId)).toContain("node-script");
      expect(wf.edges.map((e) => e.targetNodeId)).toContain("node-shot-shot_p1");
    });
  });

  // =========================================================================
  // WORKSTREAM 2: MUSICFX BROWSER AUTOMATION & CONTROLLER
  // =========================================================================
  describe("Workstream 2: MusicFX Browser Automation & Page Agent", () => {
    it("MusicPageAgent: submitPrompt, monitorGeneration, dan downloadAudioBuffer berfungsi melalui mock provider", async () => {
      const dummyMp3 = Buffer.concat([
        Buffer.from([0xff, 0xfb, 0x90, 0x64]),
        Buffer.alloc(8000, 0x77),
      ]);

      musicPageAgent.setMockProvider(async (payload) => {
        return { success: true, audioBuffer: dummyMp3 };
      });

      expect(musicPageAgent.isMockActive()).toBe(true);

      const sub = await musicPageAgent.submitPrompt(null, {
        projectId: "p1",
        accountId: "a1",
        profileId: "prof1",
        prompt: "Cyberpunk synthwave",
      });
      expect(sub.success).toBe(true);
      expect(sub.submissionId).toBeDefined();

      const monitor = await musicPageAgent.monitorGeneration(null, sub.submissionId || "");
      expect(monitor.success).toBe(true);
      expect(monitor.state).toBe("COMPLETED");
      expect(monitor.audioBuffer).toBeDefined();

      // Reset mock provider
      musicPageAgent.setMockProvider(null);
      expect(musicPageAgent.isMockActive()).toBe(false);
    });

    it("MusicAutomationController: Mengembalikan SESSION_REQUIRED jika worker session belum aktif", async () => {
      // In standalone test without live electron WebContents, live call yields SESSION_REQUIRED
      const res = await musicAutomationController.generateMusic({
        projectId: "proj_music_live_check",
        accountId: "acc_unopened",
        profileId: "prof_unopened",
        prompt: "Epic orchestral horns",
      });

      expect(res.success).toBe(false);
      expect(res.state).toBe("SESSION_REQUIRED");
      expect(res.error).toContain("login aktif");
    });
  });

  // =========================================================================
  // WORKSTREAM 3: AUDIO VALIDATION (FFPROBE + MAGIC BYTES)
  // =========================================================================
  describe("Workstream 3: Audio Media Qualification (FFprobe + Signatures)", () => {
    it("validateAudioFile: Memvalidasi berkas MP3 nyata menggunakan FFprobe", async () => {
      const audioPath = path.join(tempDir, "real_audio.mp3");
      // Generate real 1-second sine wave MP3 via ffmpeg
      execFileSync("ffmpeg", [
        "-f", "lavfi",
        "-i", "sine=frequency=440:duration=1",
        "-c:a", "libmp3lame",
        "-b:a", "128k",
        "-y",
        audioPath,
      ], { windowsHide: true });

      const res = await validateAudioFile(audioPath);
      expect(res.isValid).toBe(true);
      expect(res.codec).toBe("mp3");
      expect(res.duration).toBeGreaterThan(0.8);
      expect(res.sizeBytes).toBeGreaterThan(0);
    });

    it("validateAudioFile: Memvalidasi berkas WAV nyata menggunakan FFprobe", async () => {
      const wavPath = path.join(tempDir, "real_audio.wav");
      // Generate real 1-second sine wave WAV via ffmpeg
      execFileSync("ffmpeg", [
        "-f", "lavfi",
        "-i", "sine=frequency=880:duration=1",
        "-c:a", "pcm_s16le",
        "-y",
        wavPath,
      ], { windowsHide: true });

      const res = await validateAudioFile(wavPath);
      expect(res.isValid).toBe(true);
      expect(res.codec).toBe("pcm_s16le");
      expect(res.duration).toBeGreaterThan(0.8);
    });

    it("validateAudioFile: Menolak halaman HTML error (HTML_DOCUMENT)", async () => {
      const htmlPath = path.join(tempDir, "error_403.html");
      fs.writeFileSync(htmlPath, "<!DOCTYPE html><html><body><h1>403 Forbidden Access</h1></body></html>");

      const res = await validateAudioFile(htmlPath);
      expect(res.isValid).toBe(false);
      expect(res.classification).toBe("HTML_DOCUMENT");
      expect(res.error).toContain("dokumen HTML/Error");
    });

    it("validateAudioFile: Menolak berkas kosong 0 bytes (EMPTY_FILE)", async () => {
      const emptyPath = path.join(tempDir, "empty.mp3");
      fs.writeFileSync(emptyPath, Buffer.alloc(0));

      const res = await validateAudioFile(emptyPath);
      expect(res.isValid).toBe(false);
      expect(res.classification).toBe("EMPTY_FILE");
      expect(res.error).toContain("0 bytes");
    });

    it("validateAudioFile: Menolak berkas korup yang tidak dapat di-decode oleh ffprobe", async () => {
      const corruptPath = path.join(tempDir, "corrupt.mp3");
      fs.writeFileSync(corruptPath, Buffer.from("THIS_IS_NOT_AUDIO_DATA_RANDOM_GARBAGE_BYTES_CORRUPTED"));

      const res = await validateAudioFile(corruptPath);
      expect(res.isValid).toBe(false);
      expect(res.error).toBeDefined();
    });
  });

  // =========================================================================
  // WORKSTREAM 4: COLD-RESTART PERSISTENCE & INTERRUPTION RECOVERY
  // =========================================================================
  describe("Workstream 4: Persistence & Interruption Recovery Across Checkpoints", () => {
    it("JobRecoveryEngine: Mengklasifikasikan tahapan eksekusi secara tepat saat cold-restart dan tidak memutasi COMPLETED", async () => {
      // 1. In-flight Video Job at FLOW_GENERATION_SUBMITTED -> VERIFY_WITH_PROVIDER
      jobStore.createJob({
        id: "job_int_video_submitted",
        projectId: "proj_rec",
        accountProfileId: "acc_rec",
        jobType: "google_flow_video",
        currentStage: "FLOW_GENERATION_SUBMITTED",
      });
      jobStore.updateJobStatus("job_int_video_submitted", "PREPARING");
      jobStore.updateJobStatus("job_int_video_submitted", "RUNNING", {
        currentStage: "FLOW_GENERATION_SUBMITTED",
      });
      jobStore.addCheckpoint("job_int_video_submitted", "FLOW_GENERATION_SUBMITTED", "PROVIDER_SUBMISSION", { prompt: "test" });

      // 2. In-flight Music Job at MUSIC_PROMPT_SUBMITTED -> VERIFY_WITH_PROVIDER
      jobStore.createJob({
        id: "job_int_music_submitted",
        projectId: "proj_rec",
        accountProfileId: "acc_rec",
        jobType: "google_flow_music",
        currentStage: "MUSIC_PROMPT_SUBMITTED",
      });
      jobStore.updateJobStatus("job_int_music_submitted", "PREPARING");
      jobStore.updateJobStatus("job_int_music_submitted", "RUNNING", {
        currentStage: "MUSIC_PROMPT_SUBMITTED",
      });
      jobStore.addCheckpoint("job_int_music_submitted", "MUSIC_PROMPT_SUBMITTED", "PROVIDER_SUBMISSION", { prompt: "test" });

      // 3. In-flight Video Job at VIDEO_DOWNLOADED -> SAFE_TO_RESUME
      jobStore.createJob({
        id: "job_int_downloaded",
        projectId: "proj_rec",
        accountProfileId: "acc_rec",
        jobType: "google_flow_video",
        currentStage: "VIDEO_DOWNLOADED",
      });
      jobStore.updateJobStatus("job_int_downloaded", "PREPARING");
      jobStore.updateJobStatus("job_int_downloaded", "RUNNING", {
        currentStage: "VIDEO_DOWNLOADED",
      });
      jobStore.addCheckpoint("job_int_downloaded", "VIDEO_DOWNLOADED", "ASSET_DOWNLOAD", { path: "test.mp4" });

      // 4. Completed Job -> IMMUTABLE
      jobStore.createJob({
        id: "job_completed_safe",
        projectId: "proj_rec",
        accountProfileId: "acc_rec",
        jobType: "google_flow_video",
        currentStage: "SHOT_ASSIGNED",
      });
      jobStore.updateJobStatus("job_completed_safe", "PREPARING");
      jobStore.updateJobStatus("job_completed_safe", "RUNNING");
      jobStore.updateJobStatus("job_completed_safe", "COMPLETED", {
        progress: 100,
        completedAt: Date.now() - 50000,
      });

      // Run recovery scan
      const scan = await recoveryEngine.performStartupScan();

      expect(scan.totalScanned).toBe(3); // 3 in-flight jobs scanned (completed excluded)
      expect(scan.verifyWithProvider.map((j) => j.id)).toContain("job_int_video_submitted");
      expect(scan.verifyWithProvider.map((j) => j.id)).toContain("job_int_music_submitted");
      expect(scan.safeToResume.map((j) => j.id)).toContain("job_int_downloaded");

      // Verify COMPLETED job remains intact
      const compJob = jobStore.getJob("job_completed_safe");
      expect(compJob?.status).toBe("COMPLETED");
      expect(compJob?.progress).toBe(100);
    });
  });

  // =========================================================================
  // WORKSTREAM 5: FINAL END-TO-END VIDEO PRODUCTION (REAL MP4 & FFPROBE)
  // =========================================================================
  describe("Workstream 5: End-to-End Production Qualification (Real MP4 & FFprobe)", () => {
    it("Menghasilkan berkas master MP4 nyata menggunakan FFmpeg, divalidasi penuh dengan FFprobe", async () => {
      // 1. Generate real deterministic media fixtures in tempDir
      const fixtureVideo1 = path.join(tempDir, "shot1_fixture.mp4");
      const fixtureAudio = path.join(tempDir, "soundtrack_fixture.mp3");

      // Create 1-second video clip 1280x720 30fps
      execFileSync("ffmpeg", [
        "-f", "lavfi",
        "-i", "testsrc=duration=1:size=1280x720:rate=30",
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-y",
        fixtureVideo1,
      ], { windowsHide: true });

      // Create 1-second audio clip 44100Hz 128kbps
      execFileSync("ffmpeg", [
        "-f", "lavfi",
        "-i", "sine=frequency=523:duration=1",
        "-c:a", "libmp3lame",
        "-b:a", "128k",
        "-y",
        fixtureAudio,
      ], { windowsHide: true });

      expect(fs.existsSync(fixtureVideo1)).toBe(true);
      expect(fs.existsSync(fixtureAudio)).toBe(true);

      // 2. Setup project with shot and soundtrack
      const prodProject: StudioProject = {
        id: "proj_e2e_real_master",
        title: "E2E Real Master Production",
        aspectRatio: "16:9",
        shots: [
          {
            id: "shot_real_1",
            shotNumber: 1,
            shotType: "Wide Cinematic",
            visualPrompt: "Futuristic metropolis skyline",
            durationSeconds: 1,
            videoUrl: fixtureVideo1,
            status: "completed",
          },
        ],
        soundtrack: {
          prompt: "Futuristic ambient synth",
          genreOrMood: "Synthwave",
          durationSeconds: 1,
          audioUrl: fixtureAudio,
          status: "completed",
        },
        exportSettings: {
          resolution: "720p",
          fps: 30,
          format: "mp4",
          bitrateMbps: 8,
        },
      };

      // 3. Render master MP4 using studioRenderMaster (calls real ffmpeg)
      const renderRes = await studioRenderMaster({
        project: prodProject as any,
        isAutoPilot: true,
      });

      expect(renderRes.success).toBe(true);
      expect(renderRes.filePath).toBeDefined();
      const actualMasterPath = renderRes.filePath!;
      expect(fs.existsSync(actualMasterPath)).toBe(true);

      // 4. Validate output MP4 using validateVideoFile (FFprobe inspection)
      const probeRes = await validateVideoFile(actualMasterPath);
      expect(probeRes.isValid).toBe(true);
      expect(probeRes.classification).toBe("VIDEO_BINARY");
      expect(probeRes.codec).toBe("h264");
      expect(probeRes.duration).toBeGreaterThan(0.8);
      expect(probeRes.width).toBe(1920);
      expect(probeRes.height).toBe(1080);
      expect(probeRes.sizeBytes).toBeGreaterThan(1000);

      // Also validate that master MP4 contains valid audio stream
      const audioProbeRes = await validateAudioFile(actualMasterPath);
      expect(audioProbeRes.isValid).toBe(true);
      expect(audioProbeRes.codec).toBe("aac");
      expect(audioProbeRes.duration).toBeGreaterThan(0.8);

      const evidenceDir = path.resolve(process.cwd(), "desktop", "audits", "phase15f-evidence");
      fs.mkdirSync(evidenceDir, { recursive: true });
      const evidencePath = path.join(evidenceDir, "local-fixture-master.mp4");
      fs.copyFileSync(actualMasterPath, evidencePath);
      fs.writeFileSync(
        path.join(evidenceDir, "local-fixture-master.ffprobe.json"),
        JSON.stringify({ video: probeRes, audio: audioProbeRes }, null, 2),
        "utf8"
      );

      console.log(`[E2E Qualification Evidence] Master MP4: ${actualMasterPath}, Size: ${probeRes.sizeBytes} bytes, Video: ${probeRes.codec} ${probeRes.width}x${probeRes.height}, Audio: ${audioProbeRes.codec}, Duration: ${probeRes.duration?.toFixed(2)}s`);
    });
  });
});
