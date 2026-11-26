import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { getDataRoot } from "../portable.js";
import { ensureStudioDir, studioExportDir, studioTimestamp, studioUniquePath } from "../studioPaths.js";
import { validateVideoFile } from "./mediaValidator.js";
import { assetManager } from "./assetManager.js";
import { synthesizeVoiceover } from "./ttsService.js";
import { reconcileTimeline } from "./studioTimelineBuilder.js";
import { buildComposition, isTrackAudible, isTrackVisible, normalizeTransition } from "../../src/studio/composition.js";
import { narrationOnly } from "../../../shared/narration.js";
import { slideFilterChain } from "../../src/studio/transitions.js";
import { buildCrossfadeStitchPlan } from "../../src/studio/crossfade.js";
import { resolveBoundaryTransitions } from "../../src/studio/transitions.js";
import { v1TransformFilters } from "../../src/studio/v1Transform.js";
import type { ClipTransition } from "../../src/studio/types.js";

const DRAWTEXT_FONT_CANDIDATES: Record<string, string[]> = {
  win32: ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/segoeuib.ttf"],
  darwin: [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
  ],
  linux: [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
  ],
};
const DRAWTEXT_REGULAR_FONT_CANDIDATES: Record<string, string[]> = {
  win32: ["C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arialbd.ttf"],
  darwin: [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
  ],
  linux: [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  ],
};

function resolveDrawtextFontFile(bold = true): string | null {
  const table = bold ? DRAWTEXT_FONT_CANDIDATES : DRAWTEXT_REGULAR_FONT_CANDIDATES;
  const candidates = table[process.platform] || table.linux;
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }
  return null;
}

/**
 * FFmpeg silently skips drawtext when it cannot resolve a font, which happens on
 * Windows builds without a fontconfig profile. The caption font file is passed
 * explicitly; an empty string keeps the legacy behaviour when none is found.
 */
function drawtextFontArg(bold = true): string {
  const file = resolveDrawtextFontFile(bold);
  if (!file) return "";
  // The caller concatenates this directly with `text=`, so the option must be
  // terminated: without the trailing colon ffmpeg reads `'...'text=` as one
  // option value and fails with "Either text, a valid file... must be provided".
  return `fontfile='${file.replace(/\\/g, "/").replace(/:/g, "\\:")}':`;
}


export interface StudioRenderSettings {
  format?: string;
  codec?: string;
  resolution?: "1080p" | "4k" | "720p" | string;
  fps?: number;
  bitrate?: number;
  burnSubtitles?: boolean;
  outputPath?: string;
  allowDraftPreview?: boolean;
}

export interface StudioRenderPayload {
  project: {
    id: string;
    title: string;
    aspectRatio?: string;
    shots: Array<{
      id: string;
      shotNumber: number;
      shotType: string;
      visualPrompt: string;
      narration?: string;
      durationSeconds: number;
      trimStart?: number;
      trimEnd?: number;
      sourceDuration?: number;
      ttsAudioPath?: string;
      videoUrl?: string;
      transitionIn?: ClipTransition;
      transitionOut?: ClipTransition;
      transform?: { x: number; y: number; scale: number; rotation: number; opacity: number };
    }>;
    soundtrack?: {
      prompt?: string;
      volume?: number;
      durationSeconds?: number;
      audioUrl?: string;
      audioPath?: string;
    };
    voiceover?: {
      voiceName?: string;
      fadeIn?: number;
      fadeOut?: number;
    };
    autoDuckingDb?: number;
    timeline?: {
      version: number;
      tracks: Array<{
        id: string;
        type: "video" | "audio" | "overlay";
        name: string;
        clips: Array<{
          id: string;
          shotId?: string;
          trackId: string;
          title: string;
          startTime: number;
          duration: number;
          sourceDuration: number;
          trimStart: number;
          trimEnd: number;
          type: "video" | "audio" | "image" | "text";
          mediaUrl?: string;
          volume?: number;
        }>;
      }>;
      totalDurationSeconds: number;
    };
  };
  settings?: StudioRenderSettings;
  isAutoPilot?: boolean;
}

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

function probeHasAudio(filePath: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      "ffprobe",
      ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type", "-of", "csv=p=0", filePath],
      { windowsHide: true },
      (error, stdout) => resolve(!error && stdout.trim().length > 0)
    );
  });
}

function probeDurationSeconds(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    execFile(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", filePath],
      { windowsHide: true },
      (error, stdout) => {
        if (error) return resolve(0);
        const seconds = Number(String(stdout).trim());
        resolve(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
      }
    );
  });
}

function sanitizeFilename(name: string): string {
  return name.replace(/[/\\?%*:|"<>]/g, "_").replace(/\s+/g, "_").trim();
}

function sanitizeDrawtext(text: string): string {
  return text.replace(/'/g, "\\'").replace(/:/g, "\\:").replace(/\n/g, " ");
}

export async function studioRenderMaster(payload: StudioRenderPayload): Promise<{
  success: boolean;
  filePath?: string;
  error?: string;
}> {
  const { project, settings = {} } = payload;

  // 1. Ensure the per-project export directory (Data/Studio/Exports/<Project>/)
  const outputDir = ensureStudioDir(studioExportDir(project.title));

  const cleanTitle = sanitizeFilename(project.title || "Studio_Project");
  const codecSetting = String(settings.codec || "").toLowerCase();
  const formatSetting = String(settings.format || "").toLowerCase();
  const isProRes = codecSetting.includes("prores") || formatSetting === "prores" || formatSetting === "mov";
  const isHevc = codecSetting.includes("hevc") || codecSetting.includes("265") || codecSetting.includes("h.265");

  let extension = settings.format || (isProRes ? "mov" : "mp4");
  if (extension.toLowerCase() === "prores") extension = "mov";
  const finalMasterPath = studioUniquePath(outputDir, `${cleanTitle}_${studioTimestamp()}`, extension);
  const finalFilename = path.basename(finalMasterPath);

  // 2. Resolve the single canonical timeline (reconciled against shots)
  const allowDraft = Boolean(settings.allowDraftPreview);
  const reconciliation = reconcileTimeline(project as any);
  if (reconciliation.rebuilt) {
    console.warn(
      "[studioService] Canonical timeline rebuilt from shots:",
      reconciliation.issues.map((i) => `${i.code}: ${i.message}`).join(" | ") || "timeline missing"
    );
  }
  const v1Track = reconciliation.timeline.tracks.find((t) => t.id === "v1");
  const timelineClips = v1Track && v1Track.clips.length > 0 ? v1Track.clips : null;

  interface RenderClipSpec {
    clipId: string;
    shotId?: string;
    shotNumber: number;
    title: string;
    videoUrl?: string;
    trimStart: number;
    duration: number;
    narrationText?: string;
    ttsAudioPath?: string;
    visualPrompt: string;
    transitionIn?: ClipTransition;
    transitionOut?: ClipTransition;
    transform?: { x: number; y: number; scale: number; rotation: number; opacity: number };
  }

  const clipsToRender: RenderClipSpec[] = [];

  if (timelineClips) {
    for (let i = 0; i < timelineClips.length; i++) {
      const c = timelineClips[i];
      const matchingShot = project.shots.find((s) => s.id === c.shotId);
      clipsToRender.push({
        clipId: c.id,
        shotId: c.shotId,
        shotNumber: i + 1,
        title: c.title,
        videoUrl: c.mediaUrl || matchingShot?.videoUrl,
        trimStart: c.trimStart || 0,
        duration: Math.max(0.5, c.duration),
        narrationText: matchingShot?.narration,
        ttsAudioPath: matchingShot?.ttsAudioPath,
        visualPrompt: matchingShot?.visualPrompt || c.title,
        transitionIn: matchingShot?.transitionIn,
        transitionOut: matchingShot?.transitionOut,
        transform: matchingShot?.transform,
      });
    }
  } else {
    for (let i = 0; i < project.shots.length; i++) {
      const s = project.shots[i];
      clipsToRender.push({
        clipId: s.id,
        shotId: s.id,
        shotNumber: s.shotNumber || i + 1,
        title: `Shot #${s.shotNumber}`,
        videoUrl: s.videoUrl,
        trimStart: s.trimStart || 0,
        duration: Math.max(0.5, s.durationSeconds || 5),
        narrationText: s.narration,
        ttsAudioPath: s.ttsAudioPath,
        visualPrompt: s.visualPrompt,
        transitionIn: s.transitionIn,
        transitionOut: s.transitionOut,
        transform: s.transform,
      });
    }
  }

  // One transition per boundary, exactly like the composition preview. Without
  // this an outgoing fade-out and the next clip's fade-in both rendered, which
  // is the mismatch between the inspector and the master.
  const boundary = resolveBoundaryTransitions(
    clipsToRender.map((clip) => ({ transitionIn: clip.transitionIn, transitionOut: clip.transitionOut }))
  );
  clipsToRender.forEach((clip, index) => {
    clip.transitionIn = boundary[index]?.in;
    clip.transitionOut = boundary[index]?.out;
  });

  // Strict Policy: In production mode, reject if clips lack real video assets
  const missing = clipsToRender.filter((c) => !c.videoUrl || !fs.existsSync(c.videoUrl));
  if (missing.length > 0 && !allowDraft) {
    return {
      success: false,
      error: `Gagal Export Master: Klip #${missing.map((m) => m.shotNumber).join(", #")} belum memiliki berkas video fisik dari Google Flow.`,
    };
  }

  // 3. Create temporary working directory in cache
  const cacheDir = path.join(getDataRoot(), "cache");
  fs.mkdirSync(cacheDir, { recursive: true });
  const tempDir = path.join(cacheDir, `studio_render_${Date.now()}`);
  fs.mkdirSync(tempDir, { recursive: true });

  try {
    const isVertical = project.aspectRatio === "9:16";
    const isSquare = project.aspectRatio === "1:1";
    const resSetting = String(settings.resolution || "1080p").toLowerCase();

    let width = 1920;
    let height = 1080;
    if (resSetting.includes("720")) {
      if (isVertical) {
        width = 720;
        height = 1280;
      } else if (isSquare) {
        width = 720;
        height = 720;
      } else {
        width = 1280;
        height = 720;
      }
    } else if (resSetting.includes("4k") || resSetting.includes("2160")) {
      if (isVertical) {
        width = 2160;
        height = 3840;
      } else if (isSquare) {
        width = 2160;
        height = 2160;
      } else {
        width = 3840;
        height = 2160;
      }
    } else {
      if (isVertical) {
        width = 1080;
        height = 1920;
      } else if (isSquare) {
        width = 1080;
        height = 1080;
      } else {
        width = 1920;
        height = 1080;
      }
    }

    let videoCodec = "libx264";
    let videoPixFmt = "yuv420p";
    let audioCodec = "aac";

    if (isProRes) {
      videoCodec = "prores_ks";
      videoPixFmt = "yuv422p10le";
      audioCodec = "pcm_s16le";
    } else if (isHevc) {
      videoCodec = "libx265";
      videoPixFmt = "yuv420p";
      audioCodec = "aac";
    }

    const defaultFps = settings.fps || 30;
    const voiceModel = project.voiceover?.voiceName || "id-ID-ArdiNeural";
    const segmentFiles: string[] = [];

    // Track state gates the master exactly like the preview: hiding V1 blacks
    // out the base picture and muting A1 keeps narration out of the segments.
    // Segments bake both in, so the check has to happen before they are built.
    const composition = buildComposition(project as any, { width, height, fps: defaultFps });
    const v1Visible = isTrackVisible(composition, "v1");
    const narrationAudible = isTrackAudible(composition, "a1");

    // 4. Process each timeline clip with accurate seek (-ss) and duration (-t)
    const segExt = isProRes ? "mov" : "mp4";
    const segVideoArgs = isProRes
      ? ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"]
      : isHevc
      ? ["-c:v", "libx265", "-pix_fmt", "yuv420p"]
      : ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
    const segAudioArgs = isProRes
      ? ["-c:a", "pcm_s16le", "-ar", "48000"]
      : ["-c:a", "aac", "-ar", "48000", "-ac", "2"];

    for (let i = 0; i < clipsToRender.length; i++) {
      const clip = clipsToRender[i];
      const segmentOut = path.join(tempDir, `segment_${i + 1}.${segExt}`);
      const voiceOut = path.join(tempDir, `voice_${i + 1}.mp3`);

      let hasVoice = false;
      // Character dialogue is not rendered here: it comes with the video audio.
      const narratorText = narrationOnly(clip.narrationText);

      // A muted/hidden A1 lane contributes no narration; the shot keeps its
      // picture and source audio.
      if (!narrationAudible) {
        // no-op: narration excluded by track state
      } else if (clip.ttsAudioPath && fs.existsSync(clip.ttsAudioPath) && fs.statSync(clip.ttsAudioPath).size > 100) {
        fs.copyFileSync(clip.ttsAudioPath, voiceOut);
        hasVoice = true;
      } else if (narratorText) {
        try {
          await synthesizeVoiceover(voiceModel, narratorText, voiceOut);
          if (fs.existsSync(voiceOut) && fs.statSync(voiceOut).size > 100) {
            hasVoice = true;
          }
        } catch (e) {
          console.warn(`[studioService] Edge-TTS warning for segment ${i + 1}:`, e);
        }
      }

      // Entering/leaving transitions share their math with the preview; the
      // fade length is capped at half the segment so both windows stay visible.
      const clipTransitionIn = normalizeTransition(clip.transitionIn);
      const clipTransitionOut = normalizeTransition(clip.transitionOut);
      const inSeconds = Math.min(clipTransitionIn.durationSeconds, clip.duration / 2);
      const outSeconds = Math.min(clipTransitionOut.durationSeconds, clip.duration / 2);
      const outStart = Math.max(0, clip.duration - outSeconds);
      const transitionFilters = [
        ...slideFilterChain("in", clipTransitionIn.type, inSeconds, clip.duration, width, height),
        // The first clip has no previous segment to blend with, so its crossfade
        // renders as a fade-in from black (same as the composition preview).
        clipTransitionIn.type === "fade" || (i === 0 && clipTransitionIn.type === "crossfade")
          ? `fade=t=in:st=0:d=${inSeconds.toFixed(3)}`
          : "",
        ...slideFilterChain("out", clipTransitionOut.type, outSeconds, clip.duration, width, height),
        clipTransitionOut.type === "fade" ? `fade=t=out:st=${outStart.toFixed(3)}:d=${outSeconds.toFixed(3)}` : "",
      ].filter(Boolean);
      const transitionFilter = transitionFilters.length > 0 ? `,${transitionFilters.join(",")}` : "";

      if (clip.videoUrl && fs.existsSync(clip.videoUrl)) {
        // Validate source video with ffprobe
        const val = await validateVideoFile(clip.videoUrl);
        if (!val.isValid) {
          throw new Error(`Klip video pada #${clip.shotNumber} tidak valid: ${val.error}`);
        }

        // Scale and pad to aspect ratio
        // Container duration can exceed the video stream (audio tail), e.g. an
        // 8.00s/24fps stream in an 8.04s container. Without tpad the encoder
        // stops at 480 frames while the composition plans 482. Clone the last
        // frame and let -t/-frames cut precisely at the planned duration.
        // Hiding V1 means no base picture, matching the preview; the lane keeps
        // its timing and audio so overlays and sound stay in place.
        const hiddenV1 = v1Visible ? "" : "lutrgb=r=0:g=0:b=0,";
        const shotTransform = clip.transform;
        const transformFilter = v1TransformFilters(shotTransform, width, height);
        const transformSuffix = transformFilter ? `,${transformFilter}` : "";
        const scaleFilter = `${hiddenV1}scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2${transformSuffix},setsar=1,tpad=stop_mode=clone:stop=-1${transitionFilter}`;
        
        // All inputs must precede output options. Source audio is preserved; narration is
        // mixed WITH the source (never replacing it); a silent base is added only when the
        // source has no audio stream so every segment carries audio for concat.
        const dur = clip.duration;
        // `-t 8.0333` can drop the frame sitting exactly on 8.0333s, yielding
        // 240 frames instead of the 241 the canonical composition expects. Pin
        // the frame count so editor, timeline and master stay frame-identical.
        const segmentFrames = Math.max(1, Math.round(dur * Number(defaultFps)));
        const sourceHasAudio = await probeHasAudio(clip.videoUrl);
        const inputArgs: string[] = ["-ss", clip.trimStart.toString(), "-i", clip.videoUrl];
        let audioMap = "0:a:0";
        let filterComplex = "";

        if (hasVoice) {
          inputArgs.push("-i", voiceOut);
          // Narration fade envelope from the project (clamped to the audible
          // voice and to half the segment, same rule as the composition).
          const voiceSeconds = Math.min(dur, (await probeDurationSeconds(voiceOut)) || dur);
          const fadeIn = Math.min(voiceSeconds / 2, Math.max(0, Number(project.voiceover?.fadeIn) || 0));
          const fadeOut = Math.min(voiceSeconds / 2, Math.max(0, Number(project.voiceover?.fadeOut) || 0));
          const voiceFades = [
            fadeIn > 0 ? `afade=t=in:st=0:d=${fadeIn.toFixed(3)}` : "",
            fadeOut > 0
              ? `afade=t=out:st=${Math.max(0, voiceSeconds - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`
              : "",
          ]
            .filter(Boolean)
            .join(",");
          const voiceFadeSuffix = voiceFades ? `,${voiceFades}` : "";
          const parts: string[] = [];
          if (sourceHasAudio) {
            parts.push(`[0:a]atrim=0:${dur},aresample=48000,volume=1[a0]`);
            parts.push(`[1:a]aresample=48000,apad,atrim=0:${dur},volume=1${voiceFadeSuffix}[a1]`);
            parts.push(`[a0][a1]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`);
          } else {
            parts.push(`[1:a]aresample=48000,apad,atrim=0:${dur},volume=1${voiceFadeSuffix},alimiter=limit=0.95[aout]`);
          }
          filterComplex = `[0:v]${scaleFilter}[vout];` + parts.join(";");
          audioMap = "[aout]";
        } else if (!sourceHasAudio) {
          inputArgs.push("-f", "lavfi", "-t", String(dur), "-i", "anullsrc=r=48000:cl=stereo");
          audioMap = "1:a:0";
        }

        const args = filterComplex
          ? [
              ...inputArgs,
              "-t", String(dur),
              "-frames:v", String(segmentFrames),
              "-filter_complex", filterComplex,
              "-map", "[vout]",
              "-map", audioMap,
              ...segVideoArgs,
              "-r", defaultFps.toString(),
              ...segAudioArgs,
              "-y",
              segmentOut,
            ]
          : [
              ...inputArgs,
              "-t", String(dur),
              "-frames:v", String(segmentFrames),
              "-vf", scaleFilter,
              "-map", "0:v:0",
              "-map", audioMap,
              ...segVideoArgs,
              "-r", defaultFps.toString(),
              ...segAudioArgs,
              "-y",
              segmentOut,
            ];

        await runCommand("ffmpeg", args);
      } else if (allowDraft) {
        // Render Draft Card
        const safeTitle = sanitizeDrawtext(`[DRAFT] ${clip.title}`);
        const safePrompt = sanitizeDrawtext(clip.visualPrompt.slice(0, 80));
        const draftWarning = sanitizeDrawtext("DRAFT PREVIEW - NO AI VIDEO");

        const drawTextFilter = [
          `drawtext=text='${safeTitle}':fontsize=36:fontcolor=0xD4AF37:x=(w-text_w)/2:y=${isVertical ? "380" : "180"}`,
          `drawtext=text='${draftWarning}':fontsize=20:fontcolor=0xE53E3E:x=(w-text_w)/2:y=${isVertical ? "440" : "240"}`,
          `drawtext=text='${safePrompt}':fontsize=22:fontcolor=white:x=(w-text_w)/2:y=${isVertical ? "500" : "300"}`,
        ].join(",");

        const videoSource = `color=c=0x12141a:s=${width}x${height}:d=${clip.duration}`;
        const args = [
          "-f", "lavfi", "-i", videoSource,
          ...(hasVoice ? ["-i", voiceOut] : ["-f", "lavfi", "-i", `anullsrc=r=44100:cl=stereo`]),
          "-vf", `${drawTextFilter}${transitionFilter}`,
          "-t", clip.duration.toString(),
          ...segVideoArgs,
          "-r", defaultFps.toString(),
          ...segAudioArgs,
          "-y",
          segmentOut,
        ];
        await runCommand("ffmpeg", args);
      } else {
        throw new Error(`Klip #${clip.shotNumber} tidak memiliki berkas video.`);
      }

      if (fs.existsSync(segmentOut)) {
        segmentFiles.push(segmentOut);
      }
    }

    if (segmentFiles.length === 0) {
      throw new Error("Tidak ada segmen klip yang dapat dirangkai.");
    }

    // 5. Stitch the rendered segments. A crossfade boundary is a real overlap, so
    //    those joins use xfade/acrossfade (which consume the overlap and shorten
    //    the program) while plain cuts keep the fast concat-demuxer path.
    const compositionV1 = composition.visuals
      .filter((clip) => clip.trackId === "v1")
      .sort((a, b) => a.startFrame - b.startFrame);
    const compositionByShot = new Map(
      compositionV1.filter((clip) => clip.shotId).map((clip) => [clip.shotId as string, clip])
    );
    const stitchPlan = buildCrossfadeStitchPlan(
      clipsToRender.map((clip, index) => {
        const composed = (clip.shotId ? compositionByShot.get(clip.shotId) : undefined) || compositionV1[index];
        return {
          durationSeconds: clip.duration,
          crossfadeSeconds:
            composed?.transitionInType === "crossfade"
              ? (composed.transitionInFrames ?? 0) / composition.fps
              : 0,
        };
      }),
      composition.fps
    );

    const tempConcatVideo = path.join(tempDir, `temp_concat.${segExt}`);
    if (!stitchPlan.hasCrossfade) {
      const concatListPath = path.join(tempDir, "concat.txt");
      const concatContent = segmentFiles.map((file) => `file '${file.replace(/\\/g, "/")}'`).join("\n");
      fs.writeFileSync(concatListPath, concatContent, "utf-8");
      await runCommand("ffmpeg", [
        "-f", "concat",
        "-safe", "0",
        "-i", concatListPath,
        "-c", "copy",
        "-y",
        tempConcatVideo,
      ]);
    } else {
      const stitchArgs: string[] = [];
      for (const file of segmentFiles) stitchArgs.push("-i", file);
      await runCommand("ffmpeg", [
        ...stitchArgs,
        "-filter_complex",
        stitchPlan.parts.join(";"),
        "-map",
        `[${stitchPlan.videoLabel}]`,
        "-map",
        `[${stitchPlan.audioLabel}]`,
        ...segVideoArgs,
        "-r",
        defaultFps.toString(),
        ...segAudioArgs,
        "-y",
        tempConcatVideo,
      ]);
    }

    // 6. Final composition pass: V2 overlays + A2 SFX + A3 BGM + ducking.
    //    All timing comes from the shared frame-based composition model so the
    //    editor, preview and export cannot disagree.
    const videoDuration = stitchPlan.hasCrossfade
      ? Number(stitchPlan.durationSeconds.toFixed(3))
      : Number(clipsToRender.reduce((acc, c) => acc + c.duration, 0).toFixed(3));
    const videoFrames = stitchPlan.hasCrossfade
      ? Math.max(1, Math.round(videoDuration * composition.fps))
      : clipsToRender.reduce((acc, c) => acc + Math.max(1, Math.round(c.duration * composition.fps)), 0);
    // A BGM/SFX strip may intentionally run past the last picture cut. The
    // editor and preview already use the longer composition, so the master
    // must keep that tail instead of truncating it back to the video length.
    const totalDuration = Math.max(videoDuration, composition.durationSeconds);
    const totalFrames = Math.max(videoFrames, Math.round(totalDuration * composition.fps));
    const extraVideoDuration = Math.max(0, totalDuration - videoDuration);
    const fps = composition.fps;
    // Captions follow their own T1 visibility so hiding text never removes V2
    // media overlays (and vice versa).
    const overlayClips = composition.visuals.filter((v) => {
      if (!v.enabled) return false;
      if (v.kind === "text") {
        return isTrackVisible(composition, v.trackId) && Boolean(v.text && v.text.trim());
      }
      // V1 is the base picture; every other visual lane is an overlay.
      return v.trackId !== "v1" && isTrackVisible(composition, v.trackId) && Boolean(v.mediaPath && fs.existsSync(v.mediaPath));
    });
    // A2 plus every optional audio lane; narration and the main BGM are
    // handled by their dedicated paths below.
    const sfxClips = composition.audios.filter(
      (a) =>
        a.kind !== "narration" &&
        a.kind !== "bgm" &&
        a.enabled &&
        isTrackAudible(composition, a.trackId) &&
        Boolean(a.mediaPath && fs.existsSync(a.mediaPath))
    );
    // A3 can contain several mood cues rather than one full-length bed. Each
    // cue is trimmed/looped to its own window and placed at its own start time.
    // Every BGM bed follows its own lane, so a cue moved to an added BGM track
    // is still mixed (and muted with that lane).
    const bgmClips = composition.audios.filter(
      (a) =>
        a.kind === "bgm" &&
        a.enabled &&
        isTrackAudible(composition, a.trackId) &&
        Boolean(a.mediaPath && fs.existsSync(a.mediaPath))
    );
    const hasNarration =
      narrationAudible &&
      (clipsToRender.some((c) => Boolean((c.narrationText && c.narrationText.trim()) || c.ttsAudioPath)) ||
        composition.audios.some((a) => a.trackId === "a1"));

    const inputArgs: string[] = ["-i", tempConcatVideo];
    let inputCursor = 1;

    const overlayInputs = overlayClips
      .filter((v) => v.kind !== "text")
      .map((v) => {
        const durationSec = v.durationFrames / fps;
        const sourceInSec = v.sourceInFrame / fps;
        if (v.kind === "image") {
          inputArgs.push("-loop", "1", "-t", String(durationSec), "-i", v.mediaPath!);
        } else {
          inputArgs.push("-ss", String(sourceInSec), "-t", String(durationSec), "-i", v.mediaPath!);
        }
        return { clip: v, inputIndex: inputCursor++ };
      });

    // Rotated captions need a transparent layer that can be rotated as a whole;
    // drawtext itself cannot rotate text.
    const rotatedTextInputs = overlayClips
      .filter((v) => v.kind === "text" && Math.abs(v.transform.rotation) > 0.01)
      .map((v) => {
        const durationSec = Number((v.durationFrames / fps).toFixed(4));
        inputArgs.push(
          "-f",
          "lavfi",
          "-i",
          `color=c=black@0.0:s=${width}x${height}:r=${fps}:d=${durationSec},format=rgba`
        );
        return { clip: v, inputIndex: inputCursor++ };
      });

    const sfxInputs = sfxClips.map((a) => {
      inputArgs.push("-i", a.mediaPath!);
      return { clip: a, inputIndex: inputCursor++ };
    });

    const bgmInputs = bgmClips.map((clip) => {
      inputArgs.push("-i", clip.mediaPath!);
      return { clip, inputIndex: inputCursor++ };
    });

    const filterParts: string[] = [];
    let videoLabel = "0:v";
    let overlayCount = 0;

    for (const v of overlayClips) {
      const startSec = Number((v.startFrame / fps).toFixed(4));
      const endSec = Number(((v.startFrame + v.durationFrames) / fps).toFixed(4));
      const opacity = Number(v.transform.opacity.toFixed(3));
      const outLabel = `vb${overlayCount}`;

      if (v.kind === "text") {
        const st = v.textStyle;
        const fontScale = st?.fontScale ?? 0.055;
        const color = (st?.color ?? "#FFFFFF").replace("#", "0x");
        const outlineColor = (st?.outlineColor ?? "#000000").replace("#", "0x");
        const outlineWidth = st?.outlineWidth ?? 2;
        const align = st?.align ?? "center";
        const bgColor = (st?.background ?? "#000000").replace("#", "0x");
        const bgOpacity = st?.backgroundOpacity ?? 0;
        const fontSize = Math.max(12, Math.round(height * fontScale * v.transform.scale));
        const xPx = Math.round(v.transform.x * width);
        const yPx = Math.round(v.transform.y * height);
        const xExpr =
          align === "left" ? "w*0.08" : align === "right" ? "w-text_w-w*0.08" : "(w-text_w)/2";
        const boxArg =
          bgOpacity > 0
            ? `:box=1:boxcolor=${bgColor}@${bgOpacity.toFixed(2)}:boxborderw=10`
            : "";
        const fontArg = drawtextFontArg(st?.bold !== false);
        const drawtext =
          `drawtext=${fontArg}text='${sanitizeDrawtext(v.text || "")}':fontsize=${fontSize}:fontcolor=${color}@${opacity}` +
          `:borderw=${outlineWidth}:bordercolor=${outlineColor}@0.6:x=${xExpr}+${xPx}:y=(h-text_h)/2+${yPx}${boxArg}`;
        const rotation = Number(v.transform.rotation.toFixed(2));
        if (Math.abs(rotation) > 0.01) {
          // Draw the caption on a transparent layer, rotate that layer and
          // overlay it, so preview rotation and export rotation agree.
          const entry = rotatedTextInputs.find((o) => o.clip.id === v.id)!;
          filterParts.push(`[${entry.inputIndex}:v]${drawtext}[tx${overlayCount}]`);
          filterParts.push(
            `[tx${overlayCount}]rotate=${rotation}*PI/180:ow=iw:oh=ih:fillcolor=black@0[rx${overlayCount}]`
          );
          filterParts.push(
            `[${videoLabel}][rx${overlayCount}]overlay=0:0:enable='between(t,${startSec},${endSec})'[${outLabel}]`
          );
        } else {
          filterParts.push(
            `[${videoLabel}]${drawtext}:enable='between(t,${startSec},${endSec})'[${outLabel}]`
          );
        }
      } else {
        const entry = overlayInputs.find((o) => o.clip.id === v.id)!;
        const scale = Math.max(0.02, v.transform.scale);
        const rotate = v.transform.rotation ? `,rotate=${v.transform.rotation}*PI/180:fillcolor=black@0` : "";
        filterParts.push(
          `[${entry.inputIndex}:v]scale=trunc(iw*${scale}/2)*2:trunc(ih*${scale}/2)*2${rotate},format=rgba,colorchannelmixer=aa=${opacity},setpts=PTS-STARTPTS+${startSec}/TB[ov${overlayCount}]`
        );
        const xExpr = `(W-w)/2+${Number(v.transform.x.toFixed(4))}*W`;
        const yExpr = `(H-h)/2+${Number(v.transform.y.toFixed(4))}*H`;
        filterParts.push(
          `[${videoLabel}][ov${overlayCount}]overlay=x=${xExpr}:y=${yExpr}:enable='between(t,${startSec},${endSec})':eof_action=pass[${outLabel}]`
        );
      }
      videoLabel = outLabel;
      overlayCount++;
    }

    // Hold the final picture over any audio-only tail so the video stream
    // reaches the same end time as the extended mix.
    if (extraVideoDuration > 0.001 && overlayCount > 0) {
      filterParts.push(
        `[${videoLabel}]tpad=stop_mode=add:stop_duration=${extraVideoDuration}:color=black[vpadded]`
      );
      videoLabel = "vpadded";
    }

    // Program audio = source audio + narration already mixed per segment.
    const hasVisualWork = overlayCount > 0;
    let audioLabel = "mainMix";
    // Muting V1 removes its source audio without muting the A1/A2/A3 mix.
    const v1Gain = isTrackAudible(composition, "v1") ? composition.tracks.v1.volume : 0;
    filterParts.push(
      `[0:a]aresample=48000,aformat=channel_layouts=stereo,volume=${v1Gain},apad,atrim=0:${totalDuration}[mainMix]`
    );

    const sfxMixLabels = ["[mainMix]"];
    sfxInputs.forEach((entry, index) => {
      const clip = entry.clip;
      const startSec = clip.startFrame / fps;
      const durationSec = clip.durationFrames / fps;
      const sourceIn = clip.sourceInFrame / fps;
      const delayMs = Math.round(startSec * 1000);
      const trackGain = composition.tracks[clip.trackId]?.volume ?? 1;
      const fades: string[] = [];
      if (clip.fadeInSeconds > 0) fades.push(`afade=t=in:st=0:d=${clip.fadeInSeconds}`);
      if (clip.fadeOutSeconds > 0) {
        fades.push(`afade=t=out:st=${Math.max(0, durationSec - clip.fadeOutSeconds)}:d=${clip.fadeOutSeconds}`);
      }
      filterParts.push(
        `[${entry.inputIndex}:a]atrim=${sourceIn}:${sourceIn + durationSec},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=${clip.gain * trackGain}${fades.map((f) => "," + f).join("")},adelay=${delayMs}|${delayMs}[sfx${index}]`
      );
      sfxMixLabels.push(`[sfx${index}]`);
    });

    if (sfxMixLabels.length > 1) {
      filterParts.push(
        `${sfxMixLabels.join("")}amix=inputs=${sfxMixLabels.length}:duration=first:dropout_transition=0:normalize=0[program]`
      );
      audioLabel = "program";
    }

    const duckingDb = project.autoDuckingDb ?? -18;
    const shouldDuck = Boolean(
      bgmClips.length > 0 && bgmClips.some((clip) => clip.duck) && hasNarration && duckingDb !== 0
    );
    const ratio = Math.max(2, Math.min(20, Math.round(Math.abs(duckingDb) / 2)));
    let audioProcessed = sfxMixLabels.length > 1;

    if (bgmClips.length > 0) {
      const bgmLabels: string[] = [];
      bgmInputs.forEach((entry, index) => {
        const clip = entry.clip;
        const durationSec = Math.max(0.05, clip.durationFrames / fps);
        const startSec = clip.startFrame / fps;
        // A music crossfade may legitimately use up to half of each cue; the
        // composition already capped it, so the export must not shorten it to
        // a quarter and turn an audible blend into a late cut.
        const fadeIn = Math.min(clip.fadeInSeconds, durationSec / 2);
        const fadeOut = Math.min(clip.fadeOutSeconds, durationSec / 2);
        const delayMs = Math.max(0, Math.round(startSec * 1000));
        const trackGain = composition.tracks[clip.trackId]?.volume ?? 1;
        // A split cue starts from its own in-point, so the bed continues where
        // the previous half stopped instead of replaying from the top.
        const cueIn = Math.max(0, clip.sourceInFrame / fps);
        filterParts.push(
          `[${entry.inputIndex}:a]aloop=loop=-1:size=2e+09,atrim=${cueIn}:${cueIn + durationSec},asetpts=PTS-STARTPTS,volume=${clip.gain * trackGain},afade=t=in:st=0:d=${fadeIn},afade=t=out:st=${Math.max(0, durationSec - fadeOut)}:d=${fadeOut},aresample=48000,aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs}[bgm${index}]`
        );
        bgmLabels.push(`[bgm${index}]`);
      });

      let bgmLabel = "bgm0";
      if (bgmLabels.length > 1) {
        filterParts.push(
          `${bgmLabels.join("")}amix=inputs=${bgmLabels.length}:duration=longest:dropout_transition=0:normalize=0[bgm]`
        );
        bgmLabel = "bgm";
      }

      if (shouldDuck) {
        filterParts.push(`[${audioLabel}]asplit=2[progKey][progMix]`);
        filterParts.push(
          `[${bgmLabel}][progKey]sidechaincompress=threshold=0.05:ratio=${ratio}:attack=20:release=400:level_sc=1[bgmduck]`
        );
        filterParts.push(
          `[progMix][bgmduck]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[aout]`
        );
      } else {
        filterParts.push(
          `[${audioLabel}][${bgmLabel}]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[aout]`
        );
      }
      audioProcessed = true;
    } else if (audioProcessed) {
      filterParts.push(`[${audioLabel}]alimiter=limit=0.95[aout]`);
    } else if (hasVisualWork) {
      // A V2 overlay with no BGM/SFX still forces filter_complex. Terminate the
      // program-audio chain explicitly so ffmpeg does not reject the graph with
      // "Filter 'volume:default' has output 1 (mainMix) unconnected".
      filterParts.push(`[${audioLabel}]anull[aout]`);
      audioProcessed = true;
    }

    if (!hasVisualWork && !audioProcessed) {
      fs.copyFileSync(tempConcatVideo, finalMasterPath);
    } else {
      const finalArgs: string[] = [
        ...inputArgs,
        "-filter_complex",
        filterParts.join(";"),
        "-map",
        hasVisualWork ? `[${videoLabel}]` : "0:v:0",
        "-map",
        audioProcessed ? "[aout]" : "0:a:0",
        "-t",
        String(totalDuration),
      ];
      if (hasVisualWork) {
        finalArgs.push(
          "-frames:v",
          String(totalFrames),
          "-c:v",
          videoCodec,
          "-pix_fmt",
          videoPixFmt,
          "-r",
          String(defaultFps)
        );
        if (isProRes) finalArgs.push("-profile:v", "3");
      } else {
        finalArgs.push("-c:v", "copy");
      }
      if (audioProcessed) {
        finalArgs.push("-c:a", audioCodec);
        if (!isProRes) {
          finalArgs.push("-ar", "48000", "-ac", "2", "-b:a", "192k");
        } else {
          finalArgs.push("-ar", "48000");
        }
      } else {
        finalArgs.push("-c:a", "copy");
      }
      finalArgs.push("-y", finalMasterPath);
      await runCommand("ffmpeg", finalArgs);
    }

    // 7. Final Validation with FFprobe
    const masterValidation = await validateVideoFile(finalMasterPath);
    if (!masterValidation.isValid) {
      throw new Error(`Master output validation failed: ${masterValidation.error}`);
    }

    // 8. Register master asset
    await assetManager.registerAsset({
      projectId: project.id,
      type: "video",
      filePath: finalMasterPath,
      provider: "ffmpeg_master",
    });

    // Cleanup temporary directory
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}

    return {
      success: true,
      filePath: finalMasterPath,
    };
  } catch (err: any) {
    console.error("[studioService] Render Master failed:", err);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
    return {
      success: false,
      error: err.message || "Rendering gagal.",
    };
  }
}
