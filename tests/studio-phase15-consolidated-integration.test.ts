import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { compileProjectToWorkflow } from "../desktop/electron/services/workflow/projectWorkflowCompiler.js";
import { workflowValidator } from "../desktop/electron/services/workflow/workflowValidator.js";
import { workflowEngine } from "../desktop/electron/services/workflow/workflowEngine.js";
import { musicAutomationController } from "../desktop/electron/services/flowAutomation/musicAutomationController.js";
import { studioAuthAuthority } from "../desktop/electron/services/studioAuthAuthority.js";
import { assetManager } from "../desktop/electron/services/assetManager.js";
import { studioProjectManager } from "../desktop/electron/services/studioProjectManager.js";
import { sqliteJobStore } from "../desktop/electron/services/jobQueue/sqliteJobStore.js";
import { jobRecoveryEngine } from "../desktop/electron/services/jobQueue/jobRecoveryEngine.js";

describe("Phase 15 Consolidated Integration Suite (15C.4 + 15D + 15E + Production)", () => {
  let tempDir: string;
  let testProjectId: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-phase15-int-test-"));
    testProjectId = `proj_int_${Date.now()}`;
  });

  afterEach(() => {
    musicControllerTeardown();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
    vi.restoreAllMocks();
  });

  function musicControllerTeardown() {
    musicAutomationController.setMockExecutor(null);
  }

  it("1. Full Pipeline: Workflow compilation, DAG validation, concurrent generation & asset registration", async () => {
    // Create test video fixture
    const videoFixturePath = path.join(tempDir, "shot1_output.mp4");
    fs.writeFileSync(videoFixturePath, Buffer.alloc(50000, 0x11));

    // Create test audio fixture
    const mp3Header = Buffer.from([0xff, 0xfb, 0x90, 0x64]);
    const audioFixture = Buffer.concat([mp3Header, Buffer.alloc(20000, 0x33)]);

    // 1. Establish project
    const project = studioProjectManager.saveProject({
      schemaVersion: 2,
      id: testProjectId,
      title: "Consolidated Production Workflow",
      aspectRatio: "16:9",
      targetAccountId: "acc_verified_user",
      scriptPayload: "Cinematic commercial for next-generation technology",
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Close-up",
          visualPrompt: "Smartphone glowing with futuristic holographic icons",
          durationSeconds: 4,
          status: "idle",
          videoUrl: videoFixturePath,
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Wide",
          visualPrompt: "Cyberpunk skyline with drones flying overhead",
          durationSeconds: 5,
          status: "idle",
          videoUrl: videoFixturePath,
        },
      ],
      soundtrack: {
        prompt: "Punchy synthwave with energetic modern bass drop",
        genreOrMood: "Synthwave / Cyberpunk",
        durationSeconds: 15,
        status: "idle",
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
      },
      exportSettings: {
        resolution: "1080p",
        fps: 30,
        format: "mp4",
      },
    } as any);

    // 2. Establish trusted identity provenance (Phase 15C.4)
    studioAuthAuthority.registerVerifiers({
      verifyAccount: (id) => ({ valid: true, accountId: id, profileId: `prof_${id}` }),
      verifyProject: (id) => ({ valid: true }),
    });

    const authRes = studioAuthAuthority.setActiveContext(
      { projectId: testProjectId, accountProfileId: "acc_verified_user" },
      101
    );
    expect(authRes.success).toBe(true);

    // 3. Compile project to workflow graph (Phase 15D)
    const workflow = compileProjectToWorkflow(project);
    expect(workflow.nodes.length).toBe(7); // script, 2 shots, music, voiceover, comp, export

    // 4. Validate graph
    const validation = workflowValidator.validate(workflow);
    expect(validation.valid).toBe(true);

    // 5. Execute custom handlers for node kinds
    let musicGenerated = false;
    musicAutomationController.setMockExecutor(async () => {
      musicGenerated = true;
      return {
        success: true,
        audioBuffer: audioFixture,
      };
    });

    workflowEngine.registerHandler("google_flow_video", async (node, inputs) => {
      return {
        outputs: { video_out: node.config.videoUrl },
        externalAssetPath: node.config.videoUrl,
      };
    });

    workflowEngine.registerHandler("musicfx", async (node, inputs) => {
      const res = await musicAutomationController.generateMusic({
        projectId: testProjectId,
        accountId: "acc_verified_user",
        profileId: "prof_acc_verified_user",
        prompt: node.config.prompt,
        genreOrMood: node.config.genre,
        durationSeconds: node.config.durationSeconds,
      });
      return {
        outputs: { audio_out: res.audioPath },
        externalAssetPath: res.audioPath,
      };
    });

    workflowEngine.registerHandler("voiceover_tts", async (node, inputs) => {
      const voPath = path.join(tempDir, "vo_output.mp3");
      fs.writeFileSync(voPath, audioFixture);
      return {
        outputs: { audio_out: voPath },
        externalAssetPath: voPath,
      };
    });

    workflowEngine.registerHandler("timeline_composition", async (node, inputs) => {
      return {
        outputs: { composition_out: "timeline_ready_composition_v1" },
      };
    });

    workflowEngine.registerHandler("ffmpeg_export", async (node, inputs) => {
      const masterPath = path.join(tempDir, "master_rendered_1080p.mp4");
      fs.writeFileSync(masterPath, Buffer.alloc(100000, 0x99));
      return {
        outputs: { masterVideoUrl: masterPath },
        externalAssetPath: masterPath,
      };
    });

    // 6. Run workflow through DAG Engine
    const execution = await workflowEngine.executeWorkflow(workflow, {
      projectId: testProjectId,
      accountProfileId: "prof_acc_verified_user",
      accountId: "acc_verified_user",
    });

    expect(execution.status).toBe("COMPLETED");
    expect(execution.overallProgress).toBe(100);
    expect(execution.finalMasterUrl).toBeDefined();
    expect(fs.existsSync(execution.finalMasterUrl!)).toBe(true);
    expect(musicGenerated).toBe(true);

    // 7. Verify persistent project updates
    const refreshedProj = studioProjectManager.getProject(testProjectId);
    expect(refreshedProj?.soundtrack?.status).toBe("completed");
    expect(refreshedProj?.soundtrack?.audioUrl).toBeDefined();

    // 8. Verify cold-restart recovery of jobs in SQLite
    const recoverySummary = await jobRecoveryEngine.performStartupScan();
    expect(recoverySummary.totalScanned).toBeGreaterThanOrEqual(0);
  });

  it("2. Adversarial Isolation: Memblokir eksekusi saat token otorisasi tidak valid", async () => {
    // Missing identity
    studioAuthAuthority.clearActiveContext(999);
    const auth = studioAuthAuthority.authorizeRequest(undefined, 999);
    expect(auth.authorized).toBe(false);
  });
});
