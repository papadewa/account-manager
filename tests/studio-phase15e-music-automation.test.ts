import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { validateAudioFile } from "../desktop/electron/services/flowAutomation/musicValidator.js";
import { MusicAutomationController } from "../desktop/electron/services/flowAutomation/musicAutomationController.js";
import { SqliteJobStore } from "../desktop/electron/services/jobQueue/sqliteJobStore.js";
import { studioProjectManager } from "../desktop/electron/services/studioProjectManager.js";
import { assetManager } from "../desktop/electron/services/assetManager.js";

describe("Phase 15E — Google Flow Music / MusicFX Automation Suite", () => {
  let tempDir: string;
  let musicController: MusicAutomationController;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-phase15e-test-"));
    musicController = new MusicAutomationController();
  });

  afterEach(() => {
    musicController.setMockExecutor(null);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
    vi.restoreAllMocks();
  });

  // 1. Audio validation: Rejection of nonexistent or empty files
  it("1. Audio validation: Menolak file yang tidak ada atau berukuran 0 byte", async () => {
    const nonExistent = path.join(tempDir, "missing.mp3");
    const check1 = await validateAudioFile(nonExistent);
    expect(check1.isValid).toBe(false);
    expect(check1.error).toContain("tidak ditemukan");

    const emptyFile = path.join(tempDir, "empty.mp3");
    fs.writeFileSync(emptyFile, Buffer.alloc(0));
    const check2 = await validateAudioFile(emptyFile);
    expect(check2.isValid).toBe(false);
    expect(check2.error).toContain("terlalu kecil");
  });

  // 2. Audio validation: Rejection of unsupported or fake extensions
  it("2. Audio validation: Menolak file dengan ekstensi tidak valid atau stream korup", async () => {
    const textFile = path.join(tempDir, "fake.txt");
    fs.writeFileSync(textFile, Buffer.alloc(2000, "A"));
    const check1 = await validateAudioFile(textFile);
    expect(check1.isValid).toBe(false);
    expect(check1.error).toContain("tidak didukung");

    const corruptMp3 = path.join(tempDir, "corrupt.mp3");
    fs.writeFileSync(corruptMp3, Buffer.alloc(2000, 0x00)); // All zeroes, no audio header
    const check2 = await validateAudioFile(corruptMp3);
    expect(check2.isValid).toBe(false);
    expect(check2.error).toContain("Stream header audio tidak valid");
  });

  // 3. Audio validation: Valid MP3 stream with MPEG sync word
  it("3. Audio validation: Mengonfirmasi file audio MP3 valid dengan sync word MPEG", async () => {
    const validMp3 = path.join(tempDir, "valid_track.mp3");
    const mp3Header = Buffer.from([0xff, 0xfb, 0x90, 0x64]); // MPEG Audio Layer III
    const audioPayload = Buffer.alloc(32000, 0x55);
    fs.writeFileSync(validMp3, Buffer.concat([mp3Header, audioPayload]));

    const check = await validateAudioFile(validMp3);
    expect(check.isValid).toBe(true);
    expect(check.format).toBe("mp3");
    expect(check.durationSeconds).toBeGreaterThan(0);
  });

  // 4. End-to-end MusicFX Generation Pipeline
  it("4. MusicFX Generation: Menghasilkan musik, memvalidasi audio, dan mendaftarkan aset persisten", async () => {
    // Setup sample project
    const projId = "proj_music_01";
    studioProjectManager.saveProject({
      schemaVersion: 2,
      id: projId,
      title: "MusicFX Test Project",
      shots: [],
      soundtrack: {
        prompt: "Energetic Future Bass with punchy synth drops",
        genreOrMood: "Future Bass",
        durationSeconds: 15,
        status: "idle",
      },
    } as any);

    // Mock executor providing valid audio buffer
    musicController.setMockExecutor(async (payload) => {
      const mp3Header = Buffer.from([0xff, 0xfb, 0x90, 0x64]);
      const body = Buffer.alloc(32000, 0xaa);
      return {
        success: true,
        audioBuffer: Buffer.concat([mp3Header, body]),
      };
    });

    const res = await musicController.generateMusic({
      projectId: projId,
      accountId: "acc_test",
      profileId: "prof_test",
      prompt: "Energetic Future Bass",
      genreOrMood: "Future Bass",
      durationSeconds: 15,
    });

    expect(res.success).toBe(true);
    expect(res.state).toBe("COMPLETED");
    expect(res.audioPath).toBeDefined();
    expect(fs.existsSync(res.audioPath!)).toBe(true);
    expect(res.assetId).toBeDefined();

    // Verify asset manager registration
    const asset = assetManager.getAsset(res.assetId!);
    expect(asset).toBeDefined();
    expect(asset?.type).toBe("audio");

    // Verify project soundtrack updated
    const updatedProj = studioProjectManager.getProject(projId);
    expect(updatedProj?.soundtrack?.status).toBe("completed");
    expect(updatedProj?.soundtrack?.audioUrl).toBe(res.audioPath);
  });

  // 5. Unauthenticated session handling
  it("5. Session required: Mengembalikan SESSION_REQUIRED saat sesi Google Flow Music belum login", async () => {
    // When no mock executor is set, default browser execution checks session
    const res = await musicController.generateMusic({
      projectId: "proj_no_auth",
      accountId: "acc_guest",
      profileId: "prof_guest",
      prompt: "Epic orchestral soundtrack",
    });

    expect(res.success).toBe(false);
    expect(res.state).toBe("SESSION_REQUIRED");
    expect(res.error).toContain("memerlukan login");
  });

  // 6. Anti-duplication guarantee on generation failure
  it("6. Anti-duplication guarantee: Kegagalan generasi tidak melakukan auto-submit duplikat", async () => {
    let callCount = 0;
    musicController.setMockExecutor(async () => {
      callCount += 1;
      return {
        success: false,
        state: "FAILED",
        error: "MusicFX GPU generation limit exceeded",
      };
    });

    const res = await musicController.generateMusic({
      projectId: "proj_fail",
      accountId: "acc_test",
      profileId: "prof_test",
      prompt: "Jazz soundtrack",
    });

    expect(res.success).toBe(false);
    expect(res.state).toBe("FAILED");
    // Ensure only 1 attempt was made, never auto-retried blind
    expect(callCount).toBe(1);
  });
});
