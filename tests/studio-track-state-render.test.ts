/**
 * Timeline track state must reach the exported master, not only the preview.
 * These renders use real FFmpeg on tiny fixtures and measure the output, so a
 * lane that is muted or hidden in the editor cannot silently reappear in the
 * exported video.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { studioRenderMaster } from "../desktop/electron/services/studioService.js";
import type { StudioProject } from "../desktop/src/studio/types.js";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-track-state-"));
const fixtureVideo = path.join(tempDir, "shot.mp4");
const fixtureVoice = path.join(tempDir, "voice.mp3");

function ffmpeg(args: string[]): string {
  return execFileSync("ffmpeg", ["-hide_banner", ...args], {
    windowsHide: true,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function projectWith(trackStates: StudioProject["trackStates"]): StudioProject {
  return {
    id: "proj_track_state_render",
    title: "Track State Render",
    aspectRatio: "16:9",
    shots: [
      {
        id: "shot_state_1",
        shotNumber: 1,
        shotType: "Wide",
        characters: [],
        visualPrompt: "Bright test pattern",
        narration: "Narasi yang harus hilang saat A1 di-mute",
        durationSeconds: 1,
        trimStart: 0,
        trimEnd: 1,
        sourceDuration: 1,
        ttsAudioPath: fixtureVoice,
        videoUrl: fixtureVideo,
        status: "completed",
      } as any,
    ],
    soundtrack: undefined,
    exportSettings: { resolution: "720p", fps: 30, format: "mp4", bitrateMbps: 4 },
    trackStates,
  } as any;
}

/** FFmpeg writes filters' diagnostics to stderr, so both streams are read. */
function ffmpegReport(args: string[]): string {
  const res = spawnSync("ffmpeg", ["-hide_banner", ...args], {
    windowsHide: true,
    encoding: "utf8",
  });
  return `${res.stdout || ""}\n${res.stderr || ""}`;
}

function masterAudioDb(masterPath: string): number {
  const report = ffmpegReport([
    "-i", masterPath, "-af", "volumedetect", "-f", "null", "-",
  ]);
  const match = report.match(/mean_volume:\s*(-?[\d.]+|-inf) dB/);
  if (!match) return Number.NaN;
  return match[1] === "-inf" ? Number.NEGATIVE_INFINITY : Number(match[1]);
}

function blackStartSeconds(masterPath: string): number {
  const report = ffmpegReport([
    "-i", masterPath, "-vf", "blackdetect=d=0.05:pix_th=0.10", "-f", "null", "-",
  ]);
  const match = report.match(/black_start:([\d.]+)/);
  return match ? Number(match[1]) : Number.NaN;
}

const rendered: string[] = [];

beforeAll(() => {
  ffmpeg([
    "-f", "lavfi",
    "-i", "testsrc=duration=1:size=640x360:rate=30",
    "-f", "lavfi",
    "-i", "anullsrc=r=48000:cl=stereo",
    "-shortest",
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-y",
    fixtureVideo,
  ]);
  ffmpeg([
    "-f", "lavfi",
    "-i", "sine=frequency=440:duration=1",
    "-c:a", "libmp3lame",
    "-b:a", "128k",
    "-y",
    fixtureVoice,
  ]);
});

afterAll(() => {
  for (const file of rendered) {
    try { fs.rmSync(file, { force: true }); } catch {}
  }
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
});

describe("Export master honours timeline track state", () => {
  it("keeps muted A1 narration out of the exported audio", async () => {
    const unmuted = await studioRenderMaster({ project: projectWith({}) as any, isAutoPilot: true });
    expect(unmuted.success).toBe(true);
    rendered.push(unmuted.filePath!);
    expect(masterAudioDb(unmuted.filePath!)).toBeGreaterThan(-40);

    const muted = await studioRenderMaster({
      project: projectWith({ a1: { muted: true } }) as any,
      isAutoPilot: true,
    });
    expect(muted.success).toBe(true);
    rendered.push(muted.filePath!);
    expect(masterAudioDb(muted.filePath!)).toBeLessThan(-50);
  }, 120000);

  it("keeps an added BGM lane's bed in the mix and silences it when that lane is muted", async () => {
    const project = (muted: boolean) => {
      const base = projectWith(muted ? { a4: { muted: true } } : {}) as any;
      return {
        ...base,
        // Isolate the BGM bed: this case measures music, not narration.
        shots: base.shots.map((shot: any) => ({
          ...shot,
          narration: "",
          ttsAudioPath: undefined,
        })),
        extraTracks: [{ id: "a4", type: "audio", name: "A4 • BGM Tambahan" }],
        soundtrack: {
          prompt: "Bed tambahan",
          genreOrMood: "Ambient",
          durationSeconds: 1,
          audioUrl: fixtureVoice,
          status: "completed",
          volume: 0.8,
          trackId: "a4",
        },
      };
    };

    const live = await studioRenderMaster({ project: project(false), isAutoPilot: true });
    expect(live.success).toBe(true);
    rendered.push(live.filePath!);
    expect(masterAudioDb(live.filePath!)).toBeGreaterThan(-40);

    const muted = await studioRenderMaster({ project: project(true), isAutoPilot: true });
    expect(muted.success).toBe(true);
    rendered.push(muted.filePath!);
    expect(masterAudioDb(muted.filePath!)).toBeLessThan(-50);
  }, 120000);

  it("renders a black base picture when V1 is hidden", async () => {
    const hidden = await studioRenderMaster({
      project: projectWith({ v1: { visible: false } }) as any,
      isAutoPilot: true,
    });
    expect(hidden.success).toBe(true);
    rendered.push(hidden.filePath!);

    // The base picture is black from the very first frame (the offset is only
    // the encoder's first keyframe), while the shot keeps its timing.
    const start = blackStartSeconds(hidden.filePath!);
    expect(Number.isFinite(start)).toBe(true);
    expect(start).toBeLessThan(0.2);
  }, 120000);
});
