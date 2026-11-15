/**
 * Export-side crossfade stitching.
 *
 * Every V1 clip is rendered to its own segment file (trim, scale, narration
 * mix). A boundary whose incoming clip has a `crossfade` transition must then be
 * joined with FFmpeg's `xfade`/`acrossfade` instead of a plain concat, because
 * the two clips really do overlap in the composition timeline.
 *
 * The plan keeps a single [v][a] pair so the rest of the export graph (V2
 * overlays, SFX, BGM, ducking) still works on one program stream.
 */

export interface StitchSegment {
  durationSeconds: number;
  /** Overlap with the previous segment, in seconds (0 = hard cut). */
  crossfadeSeconds?: number;
}

export interface CrossfadeStitchPlan {
  /** filter_complex fragments, already ordered. */
  parts: string[];
  videoLabel: string;
  audioLabel: string;
  /** Final program duration after overlaps are removed. */
  durationSeconds: number;
  hasCrossfade: boolean;
}

export function buildCrossfadeStitchPlan(segments: StitchSegment[], fps: number): CrossfadeStitchPlan {
  const frameSeconds = 1 / Math.max(1, fps);
  if (segments.length === 0) {
    return { parts: [], videoLabel: "0:v", audioLabel: "0:a", durationSeconds: 0, hasCrossfade: false };
  }

  let videoLabel = "0:v";
  let audioLabel = "0:a";
  let duration = segments[0].durationSeconds;
  let hasCrossfade = false;
  const parts: string[] = [];
  const pad = (value: number) => Number(value.toFixed(4));

  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i];
    // Never fade through an entire clip: keep at least one usable frame on each
    // side of the join.
    const requested = Math.max(0, segment.crossfadeSeconds || 0);
    const crossfade = Math.min(requested, Math.max(0, duration - frameSeconds), Math.max(0, segment.durationSeconds - frameSeconds));

    if (crossfade > frameSeconds + 1e-6) {
      hasCrossfade = true;
      const offset = Math.max(0, duration - crossfade);
      parts.push(
        `[${videoLabel}]settb=AVTB,setpts=PTS-STARTPTS[vx${i}]`
      );
      parts.push(`[${i}:v]settb=AVTB,setpts=PTS-STARTPTS[vy${i}]`);
      parts.push(
        `[vx${i}][vy${i}]xfade=transition=fade:duration=${pad(crossfade)}:offset=${pad(offset)}[v${i}]`
      );
      parts.push(
        `[${audioLabel}][${i}:a]acrossfade=d=${pad(crossfade)}:c1=tri:c2=tri:overlap=1[a${i}]`
      );
      duration = duration + segment.durationSeconds - crossfade;
    } else {
      parts.push(`[${videoLabel}][${audioLabel}][${i}:v][${i}:a]concat=n=2:v=1:a=1[v${i}][a${i}]`);
      duration += segment.durationSeconds;
    }

    videoLabel = `v${i}`;
    audioLabel = `a${i}`;
  }

  return { parts, videoLabel, audioLabel, durationSeconds: duration, hasCrossfade };
}
