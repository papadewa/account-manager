import React, { useEffect, useState } from "react";
import { toMediaUrl } from "./previewAudio";

/**
 * Additive timeline visuals. Nothing here touches the canonical composition or
 * export path: thumbnails and waveforms are presentation-only and gracefully
 * disappear when a media file cannot be decoded.
 */

const THUMB_CACHE = new Map<string, string[]>();
// Media that cannot be drawn into a canvas (missing file, unsupported codec).
// Kept so a failing clip does not retry a multi-second seek loop on every render.
const THUMB_FAILED = new Set<string>();
const WAVE_CACHE = new Map<string, number[]>();
const MAX_CACHE_ENTRIES = 40;

function remember<T>(cache: Map<string, T>, key: string, value: T) {
  cache.set(key, value);
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

/** Extract a handful of frames with one hidden video element. */
export function ClipThumbnailStrip({
  mediaPath,
  duration,
  className = "",
}: {
  mediaPath?: string;
  duration?: number;
  className?: string;
}) {
  const [frames, setFrames] = useState<string[]>(() =>
    mediaPath ? THUMB_CACHE.get(mediaPath) || [] : []
  );
  // Canvas extraction can fail (tainted canvas / unsupported codec). When it
  // does, poster frames are rendered with <video src="...#t=1.2"> instead so the
  // strip is still visible instead of silently rendering nothing.
  const [failed, setFailed] = useState<boolean>(() =>
    Boolean(mediaPath && THUMB_FAILED.has(mediaPath))
  );

  useEffect(() => {
    if (!mediaPath) {
      setFrames([]);
      setFailed(false);
      return;
    }
    const cached = THUMB_CACHE.get(mediaPath);
    if (cached && cached.length) {
      setFrames(cached);
      setFailed(false);
      return;
    }
    if (THUMB_FAILED.has(mediaPath)) {
      setFrames([]);
      setFailed(true);
      return;
    }

    let cancelled = false;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    // Needed so the decoded frame can be read back from the canvas: the media
    // protocol replies with Access-Control-Allow-Origin for this to work.
    video.crossOrigin = "anonymous";
    const src = toMediaUrl(mediaPath);
    if (!src) return;
    video.src = src;

    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const run = async () => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("metadata timeout")), 8000);
        video.onloadedmetadata = () => {
          clearTimeout(timer);
          resolve();
        };
        video.onerror = () => {
          clearTimeout(timer);
          reject(new Error("video load failed"));
        };
        try {
          video.load();
        } catch (err) {
          clearTimeout(timer);
          reject(err);
        }
      });

      const sourceDuration = Number(video.duration);
      const total = Math.max(
        0.1,
        Math.min(
          Number(duration) || sourceDuration || 1,
          Number.isFinite(sourceDuration) && sourceDuration > 0 ? sourceDuration : Number(duration) || 1
        )
      );
      const count = 6;
      const urls: string[] = [];

      for (let i = 0; i < count; i++) {
        const t = Math.min(
          Math.max(0, total * ((i + 0.5) / count)),
          Math.max(0, (Number.isFinite(sourceDuration) ? sourceDuration : total) - 0.05)
        );
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            video.removeEventListener("seeked", finish);
            resolve();
          };
          video.addEventListener("seeked", finish);
          setTimeout(finish, 1500);
          try {
            video.currentTime = t;
          } catch {
            finish();
          }
        });
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          urls.push(canvas.toDataURL("image/jpeg", 0.55));
        } catch {
          // Canvas can be tainted by a custom protocol; silently skip.
          break;
        }
      }

      if (urls.length) remember(THUMB_CACHE, mediaPath, urls);
      if (!cancelled) setFrames(urls);
      if (!urls.length && !cancelled) {
        THUMB_FAILED.add(mediaPath);
        setFailed(true);
      }
    };

    run().catch(() => {
      THUMB_FAILED.add(mediaPath);
      if (!cancelled) {
        setFrames([]);
        setFailed(true);
      }
    });

    return () => {
      cancelled = true;
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      try {
        video.load();
      } catch {}
    };
  }, [mediaPath, duration]);

  if (frames.length) {
    return (
      <div className={`absolute inset-0 flex overflow-hidden pointer-events-none ${className}`} aria-hidden>
        {frames.map((src, index) => (
          <img
            key={index}
            src={src}
            alt=""
            draggable={false}
            className="h-full flex-1 min-w-0 object-cover opacity-75"
          />
        ))}
        <div className="absolute inset-0 bg-gradient-to-r from-black/55 via-black/20 to-black/55" />
      </div>
    );
  }

  if (failed && mediaPath) {
    const total = Math.max(0.4, Number(duration) || 1);
    const posters = [0, 1, 2, 3];
    return (
      <div className={`absolute inset-0 flex overflow-hidden pointer-events-none ${className}`} aria-hidden>
        {posters.map((index) => (
          <video
            key={index}
            src={`${toMediaUrl(mediaPath)}#t=${(total * ((index + 0.5) / posters.length)).toFixed(2)}`}
            muted
            playsInline
            preload="metadata"
            disablePictureInPicture
            className="h-full flex-1 min-w-0 object-cover opacity-75"
          />
        ))}
        <div className="absolute inset-0 bg-gradient-to-r from-black/55 via-black/20 to-black/55" />
      </div>
    );
  }

  return null;
}

// One shared context keeps repeated decodes cheap. Decoding is best-effort.
let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioContext) sharedAudioContext = new Ctor();
  return sharedAudioContext;
}

function fallbackPeaks(seed: string, bars: number): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return Array.from({ length: bars }, (_, i) => {
    const v = Math.abs(Math.sin(i * 0.37 + h * 0.0001) * Math.cos(i * 0.11));
    return 0.18 + v * 0.72;
  });
}

/** Draw a real waveform when possible, with a deterministic fallback. */
export function ClipWaveform({
  mediaPath,
  className = "",
}: {
  mediaPath?: string;
  className?: string;
}) {
  const [peaks, setPeaks] = useState<number[]>(() =>
    mediaPath ? WAVE_CACHE.get(mediaPath) || [] : []
  );

  useEffect(() => {
    if (!mediaPath) return;
    const cached = WAVE_CACHE.get(mediaPath);
    if (cached && cached.length) {
      setPeaks(cached);
      return;
    }

    let cancelled = false;
    const run = async () => {
      const src = toMediaUrl(mediaPath);
      if (!src) throw new Error("no media url");
      const response = await fetch(src);
      if (!response.ok) throw new Error(`fetch ${response.status}`);
      const buffer = await response.arrayBuffer();
      const ctx = getAudioContext();
      if (!ctx) throw new Error("no audio context");
      const audio = await ctx.decodeAudioData(buffer.slice(0));
      const channel = audio.getChannelData(0);
      const bars = 64;
      const block = Math.max(1, Math.floor(channel.length / bars));
      const values: number[] = [];
      for (let i = 0; i < bars; i++) {
        const start = i * block;
        const end = Math.min(channel.length, start + block);
        const stride = Math.max(1, Math.floor((end - start) / 200));
        let sum = 0;
        let count = 0;
        for (let j = start; j < end; j += stride) {
          sum += Math.abs(channel[j]);
          count++;
        }
        values.push(Math.min(1, (sum / Math.max(1, count)) * 7));
      }
      remember(WAVE_CACHE, mediaPath, values);
      if (!cancelled) setPeaks(values);
    };

    run().catch(() => {
      const values = fallbackPeaks(mediaPath, 64);
      remember(WAVE_CACHE, mediaPath, values);
      if (!cancelled) setPeaks(values);
    });

    return () => {
      cancelled = true;
    };
  }, [mediaPath]);

  if (!peaks.length) return null;
  return (
    <div
      className={`absolute inset-x-1 bottom-1 top-1 flex items-center gap-[1px] opacity-40 pointer-events-none ${className}`}
      aria-hidden
    >
      {peaks.map((peak, index) => (
        <span
          key={index}
          className="flex-1 min-w-[1px] rounded-sm bg-current"
          style={{ height: `${Math.max(6, peak * 100)}%` }}
        />
      ))}
    </div>
  );
}
