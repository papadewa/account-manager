import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import {
  ensureStudioDir,
  studioDownloadDir,
  studioSiblingDownloadDir,
  studioTimestamp,
} from "../studioPaths.js";

/**
 * Character consistency evidence.
 *
 * A local 8x8 structural hash + colour histogram was measured against this
 * project's own renders: shots that visibly contained the attached character
 * still scored 0.41-0.51, so thresholding it would have flagged correct output
 * and trained users to ignore the warning. Until a vision model verifies
 * identity, Auto-Pilot records evidence a human can judge in one glance: the
 * reference image next to real frames of the generated shot.
 */
export interface CharacterReferenceSheet {
  path: string;
  /** Seconds of the video sampled for the sheet. */
  frames: number[];
  createdAt: number;
}

const SHEET_FRAME_FRACTIONS = [0.25, 0.75];
const TILE_SIZE = 360;

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("ffmpeg", args, { windowsHide: true }, (error, stderr) => {
      if (error) reject(new Error(String(stderr || error.message || error)));
      else resolve();
    });
  });
}

function tileFilter(index: number): string {
  return (
    `[${index}:v]scale=${TILE_SIZE}:${TILE_SIZE}:force_original_aspect_ratio=decrease,` +
    `pad=${TILE_SIZE}:${TILE_SIZE}:(ow-iw)/2:(oh-ih)/2:color=black[v${index}]`
  );
}

/**
 * Builds `reference | early frame | late frame` as one PNG next to the job, so
 * a finished render can be judged against the character image that was actually
 * attached. Returns null when ffmpeg cannot produce the sheet.
 */
export async function buildCharacterReferenceSheet(params: {
  jobId: string;
  videoPath: string;
  referencePath: string;
  durationSeconds?: number;
}): Promise<CharacterReferenceSheet | null> {
  const duration =
    Number.isFinite(params.durationSeconds) && Number(params.durationSeconds) > 0
      ? Number(params.durationSeconds)
      : 0;
  if (!duration) return null;

  const frames = SHEET_FRAME_FRACTIONS.map((fraction) =>
    Number((duration * fraction).toFixed(2))
  );

  const outputDir = ensureStudioDir(
    studioSiblingDownloadDir(params.videoPath, "reference") || studioDownloadDir("reference")
  );
  const outputPath = path.join(
    outputDir,
    `${studioTimestamp()}_${params.jobId.replace(/[^a-z0-9_-]/gi, "_")}.png`
  );

  const args = ["-v", "error", "-y", "-i", params.referencePath];
  for (const at of frames) args.push("-ss", String(at), "-i", params.videoPath);
  args.push(
    "-filter_complex",
    [tileFilter(0), tileFilter(1), tileFilter(2), "[v0][v1][v2]hstack=inputs=3[out]"].join(";"),
    "-map",
    "[out]",
    "-frames:v",
    "1",
    outputPath
  );

  try {
    await runFfmpeg(args);
  } catch (err: any) {
    console.warn(
      `[CharacterConsistency] Reference sheet warning for ${params.jobId}:`,
      err?.message || err
    );
    return null;
  }

  if (!fs.existsSync(outputPath)) return null;
  return { path: outputPath, frames, createdAt: Date.now() };
}
