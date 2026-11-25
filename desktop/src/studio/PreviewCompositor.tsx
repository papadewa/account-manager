import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Composition, CompositionVisualClip } from "./composition";
import { evaluateComposition } from "./composition";
import { PreviewAudioEngine, toMediaUrl } from "./previewAudio";
import { crossfadeProgress, transitionInOffset, transitionOutOffset } from "./transitions";

interface PreviewCompositorProps {
  composition: Composition;
  currentTime: number;
  isPlaying: boolean;
  muted: boolean;
  /** Mute only the picture track's source audio, not the A1/A2/A3 mixer. */
  v1Muted?: boolean;
  volume: number;
  onTimeUpdate: (time: number) => void;
  onEnded?: () => void;
  /** Optional in/out loop range in seconds. */
  loopRange?: { start: number; end: number };
  /** Interactive transform: selected overlay id in the preview. */
  selectedOverlayId?: string | null;
  onSelectOverlay?: (id: string | null) => void;
  onOverlayTransform?: (id: string, patch: { x?: number; y?: number; scale?: number }) => void;
  /** On-canvas V1 transform, enabled while the Transform inspector is open. */
  v1TransformEnabled?: boolean;
  v1TransformShotId?: string | null;
  onV1Transform?: (id: string, patch: { x?: number; y?: number; scale?: number }) => void;
  /** Increment to request a snapshot of the currently visible frame. */
  snapshotRequest?: number;
  onSnapshot?: (dataUrl: string) => void;
}

function layerStyle(clip: CompositionVisualClip, composition: Composition): React.CSSProperties {
  const { x, y, scale, rotation, opacity } = clip.transform;
  return {
    position: "absolute",
    left: `${50 + x * 100}%`,
    top: `${50 + y * 100}%`,
    width: `${Math.max(1, scale * 100)}%`,
    maxHeight: "100%",
    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
    opacity,
    zIndex: clip.zIndex + 1,
    objectFit: "contain",
    pointerEvents: "none",
  };
}

export function PreviewCompositor({
  composition,
  currentTime,
  isPlaying,
  muted,
  v1Muted = false,
  volume,
  onTimeUpdate,
  onEnded,
  loopRange,
  selectedOverlayId,
  onSelectOverlay,
  onOverlayTransform,
  v1TransformEnabled = false,
  v1TransformShotId = null,
  onV1Transform,
  snapshotRequest,
  onSnapshot,
}: PreviewCompositorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    id: string;
    mode: "move" | "scale" | "v1-move" | "v1-scale";
    startX: number;
    startY: number;
    startVals: { x: number; y: number; scale: number };
    rect: DOMRect;
  } | null>(null);
  const perfRef = useRef<{ last: number; frames: number; sum: number; dropped: number }>({
    last: 0,
    frames: 0,
    sum: 0,
    dropped: 0,
  });
  const v1VideoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const overlayVideoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  // Scrubbing can outpace the decoder. Keep only the newest target instead of
  // queueing a seek per mouse event, which is what made the picture stall.
  const pendingV1SeekRef = useRef<Map<string, number>>(new Map());
  const pendingOverlaySeekRef = useRef<Map<string, number>>(new Map());
  const audioRef = useRef<PreviewAudioEngine | null>(null);
  const timeRef = useRef(currentTime);
  timeRef.current = currentTime;
  // Captions are rendered in CSS pixels, so their size must follow the displayed
  // canvas rather than the composition resolution to match the exported frame.
  const [stageHeight, setStageHeight] = useState(0);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setStageHeight(el.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { visuals } = useMemo(() => evaluateComposition(composition, currentTime), [composition, currentTime]);
  // A crossfade boundary makes two V1 clips active at once; they are stacked in
  // start order so the incoming layer paints over the outgoing one.
  const v1All = useMemo(
    () =>
      composition.visuals
        .filter((clip) => clip.trackId === "v1")
        .sort((a, b) => a.startFrame - b.startFrame),
    [composition]
  );
  const v1Active = visuals.filter((v) => v.trackId === "v1");
  const v1 = v1Active[v1Active.length - 1];
  // Keep the neighbouring V1 clips mounted too. Only the active clip is
  // painted, but the next/previous decoded frame is already available at a hard
  // cut, so switching clips no longer shows a black frame while it loads.
  const v1Render = useMemo(() => {
    if (v1All.length === 0) return [];
    const activeIds = new Set(v1Active.map((clip) => clip.id));
    const first = v1All.findIndex((clip) => activeIds.has(clip.id));
    if (first < 0) return v1Active;
    let last = first;
    for (let index = first; index < v1All.length; index += 1) {
      if (activeIds.has(v1All[index].id)) last = index;
    }
    const ids = new Set(v1Active.map((clip) => clip.id));
    if (first > 0) ids.add(v1All[first - 1].id);
    if (last + 1 < v1All.length) ids.add(v1All[last + 1].id);
    return v1All.filter((clip) => ids.has(clip.id));
  }, [v1All, v1Active]);
  // Every non-V1 visual lane (default V2/T1 plus optional extra tracks) is
  // drawn above V1 in composition z-order.
  const overlays = visuals.filter((v) => v.trackId !== "v1");
  const activeFrame = Math.round(currentTime * composition.fps);

  interface V1LayerState {
    opacity: number;
    translateX: number;
    translateY: number;
    veil: number;
    gain: number;
  }
  const v1Layers = new Map<string, V1LayerState>();
  for (const clip of v1Active) {
    const inFrames = clip.transitionInFrames ?? 0;
    const inProgress =
      clip.transitionInType === "crossfade" || inFrames <= 0
        ? 1
        : Math.max(0, Math.min(1, (activeFrame - clip.startFrame) / inFrames));
    const inOffset = transitionInOffset(clip.transitionInType, inProgress);
    const outFrames = clip.transitionOutFrames ?? 0;
    const outRemaining = clip.startFrame + clip.durationFrames - activeFrame;
    const outProgress = outFrames > 0 ? Math.max(0, Math.min(1, 1 - outRemaining / outFrames)) : 0;
    const outOffset = transitionOutOffset(clip.transitionOutType, outProgress);
    // Audio follows the picture crossfade so the preview does not double up on
    // the two source tracks during the overlap.
    let gain = crossfadeProgress(clip, activeFrame);
    const index = v1All.findIndex((candidate) => candidate.id === clip.id);
    const next = index >= 0 ? v1All[index + 1] : undefined;
    if (next && next.transitionInType === "crossfade" && activeFrame >= next.startFrame) {
      gain *= 1 - crossfadeProgress(next, activeFrame);
    }
    v1Layers.set(clip.id, {
      opacity: Math.max(0, Math.min(1, crossfadeProgress(clip, activeFrame) * clip.transform.opacity)),
      translateX: inOffset.translateX + outOffset.translateX,
      translateY: inOffset.translateY + outOffset.translateY,
      veil: Math.max(inOffset.veil, outOffset.veil),
      gain: Math.max(0, Math.min(1, gain)),
    });
  }
  const topLayer = v1 ? v1Layers.get(v1.id) : undefined;
  const transitionVeil = Math.max(0, ...v1Active.map((clip) => v1Layers.get(clip.id)?.veil ?? 0));
  const transitionX = topLayer?.translateX ?? 0;
  const transitionY = topLayer?.translateY ?? 0;
  // Composition edits (a new crossfade, a retrim) move clip start frames without
  // moving the playhead, so the media sync must also key on the layout itself.
  const v1LayoutSignature = v1Active.map((clip) => `${clip.id}@${clip.startFrame}+${clip.durationFrames}`).join("|");
  const layerSignature = v1Active
    .map((clip) => {
      const layer = v1Layers.get(clip.id);
      return `${clip.id}:${layer ? layer.opacity.toFixed(3) : "1"}:${layer ? layer.gain.toFixed(3) : "1"}`;
    })
    .join("|");

  // Audio engine lifecycle.
  useEffect(() => {
    const engine = new PreviewAudioEngine();
    audioRef.current = engine;
    engine.setComposition(composition);
    engine.setMasterVolume(volume, muted);
    return () => {
      engine.dispose();
      audioRef.current = null;
    };
    // composition identity changes only when the project changes
  }, [composition]);

  useEffect(() => {
    audioRef.current?.setComposition(composition);
    audioRef.current?.setMasterVolume(volume, muted);
  }, [composition, volume, muted]);

  // Master clock: timeline time advances with wall time while playing.
  useEffect(() => {
    if (!isPlaying) return;
    const loopActive = Boolean(loopRange && loopRange.end > loopRange.start);
    let startWall = performance.now();
    let startTime = loopActive
      ? timeRef.current >= loopRange!.end || timeRef.current < loopRange!.start
        ? loopRange!.start
        : timeRef.current
      : timeRef.current >= composition.durationSeconds
        ? 0
        : timeRef.current;
    perfRef.current = { last: 0, frames: 0, sum: 0, dropped: 0 };
    let raf = 0;
    let lastEmitted = -1;
    const tick = () => {
      const elapsed = (performance.now() - startWall) / 1000;
      const t = startTime + elapsed;
      if (loopActive && t >= loopRange!.end) {
        startWall = performance.now();
        startTime = loopRange!.start;
        lastEmitted = -1;
        onTimeUpdate(loopRange!.start);
        audioRef.current?.setTime(loopRange!.start, true);
        raf = requestAnimationFrame(tick);
        return;
      }
      if (t >= composition.durationSeconds) {
        onTimeUpdate(composition.durationSeconds);
        audioRef.current?.setTime(composition.durationSeconds, false);
        if (onEnded) onEnded();
        else onTimeUpdate(0);
        return;
      }
      if (Math.abs(t - lastEmitted) >= 0.03) {
        lastEmitted = t;
        onTimeUpdate(t);
      }
      // Frame-pacing evidence for the monitor badge. It measures the browser's
      // callback cadence, which is what a dropped preview frame shows up as.
      const now = performance.now();
      const perf = perfRef.current;
      if (perf.last > 0) {
        const delta = now - perf.last;
        perf.sum += delta;
        perf.frames += 1;
        if (delta > 34) perf.dropped += 1;
        if (perf.frames % 30 === 0) {
          (window as any).__studioPreviewPerf = {
            avgMs: Number((perf.sum / perf.frames).toFixed(1)),
            dropped: perf.dropped,
          };
        }
      }
      perf.last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // currentTime intentionally not a dep: playback starts from its value at play time.
  }, [isPlaying, composition.durationSeconds, loopRange?.start, loopRange?.end]);

  const requestVideoSeek = (
    id: string,
    video: HTMLVideoElement | undefined,
    desired: number,
    threshold: number,
    pending: Map<string, number>
  ) => {
    if (!video) return;
    if (video.seeking) {
      pending.set(id, desired);
      return;
    }
    if (Math.abs(video.currentTime - desired) <= threshold) {
      pending.delete(id);
      return;
    }
    pending.delete(id);
    try {
      video.currentTime = Math.max(0, desired);
    } catch {}
  };

  const flushPendingVideoSeek = (
    id: string,
    video: HTMLVideoElement,
    pending: Map<string, number>
  ) => {
    const desired = pending.get(id);
    if (desired === undefined) return;
    pending.delete(id);
    if (Math.abs(video.currentTime - desired) <= 0.01) return;
    try {
      video.currentTime = Math.max(0, desired);
    } catch {}
  };

  // Keep media elements and the audio mixer in sync with the playhead.
  useEffect(() => {
    // While paused (scrubbing), follow the playhead closely so the preview
    // image tracks the ruler. While playing, keep the looser threshold to
    // avoid constant seek churn.
    const seekThreshold = isPlaying ? 0.3 : 0.04;
    const frame = Math.round(currentTime * composition.fps);
    for (const clip of v1Render) {
      const video = v1VideoRefs.current.get(clip.id);
      if (!video) continue;
      const active = v1Active.some((candidate) => candidate.id === clip.id);
      if (!active) {
        // A preloaded neighbour must never contribute its own audio track or
        // keep decoding in the background.
        video.muted = true;
        if (!video.paused) video.pause();
        continue;
      }
      const desired = (clip.sourceInFrame + (frame - clip.startFrame)) / composition.fps;
      const layer = v1Layers.get(clip.id);
      // V1 mute belongs to this source only; the A1/A2/A3 mixer stays audible.
      video.muted = muted || v1Muted;
      video.volume = Math.max(
        0,
        Math.min(1, volume * (layer ? layer.gain : 1) * (composition.tracks.v1?.volume ?? 1))
      );
      requestVideoSeek(clip.id, video, desired, seekThreshold, pendingV1SeekRef.current);
      if (isPlaying) {
        if (video.paused) {
          const p = video.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
      } else if (!video.paused) {
        video.pause();
      }
    }

    for (const [id, el] of overlayVideoRefs.current) {
      const clip = overlays.find((o) => o.id === id);
      if (!clip) continue;
      const target = (clip.sourceInFrame + (Math.round(currentTime * composition.fps) - clip.startFrame)) / composition.fps;
      requestVideoSeek(id, el, target, seekThreshold, pendingOverlaySeekRef.current);
      if (isPlaying) {
        if (el.paused) {
          const p = el.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
      } else if (!el.paused) {
        el.pause();
      }
    }

    audioRef.current?.setTime(currentTime, isPlaying);

    const topVideo = v1 ? v1VideoRefs.current.get(v1.id) : undefined;
    (window as any).__studioPreviewDebug = {
      compositionFrames: composition.durationFrames,
      fps: composition.fps,
      time: Number(currentTime.toFixed(3)),
      playing: isPlaying,
      activeV1: v1?.id || null,
      activeV1Layers: v1Active.map((clip) => {
        const layer = v1Layers.get(clip.id);
        return { id: clip.id, opacity: layer ? Number(layer.opacity.toFixed(3)) : 1, gain: layer ? Number(layer.gain.toFixed(3)) : 1 };
      }),
      transitionType: v1?.transitionInType || "cut",
      transitionOutType: v1?.transitionOutType || "cut",
      transitionTranslateX: Number(transitionX.toFixed(2)),
      transitionTranslateY: Number(transitionY.toFixed(2)),
      crossfadeOverlapFrames: v1Active.length > 1 ? v1Active[v1Active.length - 1]?.transitionInFrames ?? 0 : 0,
      v1ReadyState: topVideo ? topVideo.readyState : null,
      v1Paused: topVideo ? topVideo.paused : null,
      v1Time: topVideo ? Number(topVideo.currentTime.toFixed(2)) : null,
      audio: audioRef.current?.snapshot() || null,
    };
  }, [
    currentTime,
    isPlaying,
    v1?.id,
    v1?.transitionInType,
    v1?.transitionOutType,
    transitionVeil,
    transitionX,
    transitionY,
    layerSignature,
    v1LayoutSignature,
    composition.durationFrames,
    v1Render.map((clip) => clip.id).join("|"),
    overlays.map((o) => o.id).join("|"),
    muted,
    v1Muted,
    volume,
  ]);

  // Snapshot: compose the same active layers the monitor shows into a PNG, so
  // the file carries the real frame (including overlays and caption styling).
  useEffect(() => {
    if (!snapshotRequest || !onSnapshot) return;
    let cancelled = false;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, composition.width);
    canvas.height = Math.max(2, composition.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const run = async () => {
      for (const clip of v1Active) {
        const video = v1VideoRefs.current.get(clip.id);
        if (!video || video.readyState < 2 || !video.videoWidth) continue;
        const layer = v1Layers.get(clip.id);
        const fit = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
        const w = video.videoWidth * fit;
        const h = video.videoHeight * fit;
        const tf = clip.transform;
        ctx.save();
        ctx.globalAlpha = (layer ? layer.opacity : 1) * tf.opacity;
        ctx.translate(
          canvas.width / 2 + tf.x * canvas.width + ((layer?.translateX ?? 0) / 100) * canvas.width,
          canvas.height / 2 + tf.y * canvas.height + ((layer?.translateY ?? 0) / 100) * canvas.height
        );
        ctx.rotate((tf.rotation * Math.PI) / 180);
        ctx.scale(tf.scale, tf.scale);
        ctx.drawImage(video, -w / 2, -h / 2, w, h);
        ctx.restore();
      }
      if (transitionVeil > 0) {
        ctx.globalAlpha = transitionVeil;
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.globalAlpha = 1;
      }
      for (const clip of overlays) {
        const left = (0.5 + clip.transform.x) * canvas.width - (clip.transform.scale * canvas.width) / 2;
        const centerY = (0.5 + clip.transform.y) * canvas.height;
        ctx.save();
        ctx.globalAlpha = clip.transform.opacity;
        if (clip.kind === "text") {
          const st = clip.textStyle;
          const fontSize = Math.max(
            8,
            Math.round(canvas.height * (st?.fontScale ?? 0.055) * clip.transform.scale)
          );
          ctx.font = `${st?.bold === false ? 400 : 700} ${fontSize}px Inter, system-ui, sans-serif`;
          ctx.textBaseline = "middle";
          ctx.fillStyle = st?.color ?? "#FFFFFF";
          ctx.strokeStyle = st?.outlineColor ?? "#000000";
          ctx.lineWidth = (st?.outlineWidth ?? 2) * (canvas.height / Math.max(1, composition.height));
          const words = String(clip.text || "").split(/\s+/).filter(Boolean);
          const lines: string[] = [];
          let line = "";
          for (const word of words) {
            const next = line ? `${line} ${word}` : word;
            if (line && ctx.measureText(next).width > canvas.width * 0.9) {
              lines.push(line);
              line = word;
            } else {
              line = next;
            }
          }
          if (line) lines.push(line);
          const lineHeight = fontSize * 1.25;
          const startY = centerY - ((lines.length - 1) * lineHeight) / 2;
          lines.forEach((text, index) => {
            const y = startY + index * lineHeight;
            if (ctx.lineWidth > 0) ctx.strokeText(text, left, y);
            ctx.fillText(text, left, y);
          });
        } else {
          let media: CanvasImageSource | null = null;
          if (clip.kind === "image" && clip.mediaPath) {
            const image = await new Promise<HTMLImageElement | null>((resolve) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = () => resolve(null);
              el.src = toMediaUrl(clip.mediaPath) || "";
            });
            media = image;
          } else if (clip.kind === "video") {
            const el = overlayVideoRefs.current.get(clip.id);
            if (el && el.readyState >= 2) media = el;
          }
          if (media) {
            const w = canvas.width * clip.transform.scale;
            const h = canvas.height * clip.transform.scale;
            ctx.drawImage(media, left, centerY - h / 2, w, h);
          }
        }
        ctx.restore();
      }
      if (!cancelled) onSnapshot(canvas.toDataURL("image/png"));
    };
    void run().catch(() => {
      if (!cancelled) onSnapshot(canvas.toDataURL("image/png"));
    });
    return () => {
      cancelled = true;
    };
    // Layers are read at request time; re-running per frame would be wasteful.
  }, [snapshotRequest]);

  // Global drag handler for interactive preview transform.
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const st = dragStateRef.current;
      if (!st) return;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      if (st.mode === "move" && onOverlayTransform) {
        const nx = st.startVals.x + dx / Math.max(1, st.rect.width);
        const ny = st.startVals.y + dy / Math.max(1, st.rect.height);
        onOverlayTransform(st.id, {
          x: Math.max(-1, Math.min(1, Number(nx.toFixed(3)))),
          y: Math.max(-1, Math.min(1, Number(ny.toFixed(3)))),
        });
      } else if (st.mode === "scale" && onOverlayTransform) {
        const ns = st.startVals.scale + dx / Math.max(1, st.rect.width);
        onOverlayTransform(st.id, { scale: Math.max(0.1, Math.min(4, Number(ns.toFixed(3)))) });
      } else if (st.mode === "v1-move" && onV1Transform) {
        const nx = st.startVals.x + dx / Math.max(1, st.rect.width);
        const ny = st.startVals.y + dy / Math.max(1, st.rect.height);
        onV1Transform(st.id, {
          x: Math.max(-0.45, Math.min(0.45, Number(nx.toFixed(3)))),
          y: Math.max(-0.45, Math.min(0.45, Number(ny.toFixed(3)))),
        });
      } else if (st.mode === "v1-scale" && onV1Transform) {
        const ns = st.startVals.scale + dx / Math.max(1, st.rect.width);
        onV1Transform(st.id, { scale: Math.max(0.05, Math.min(2, Number(ns.toFixed(3)))) });
      }
    };
    const onUp = () => {
      dragStateRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [onOverlayTransform, onV1Transform]);

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden bg-black" data-testid="composition-preview" onClick={() => onSelectOverlay?.(null)}>
      {v1Active.some((clip) => Boolean(clip.mediaPath)) ? (
        v1Render.map((clip) => {
          const isActive = v1Active.some((candidate) => candidate.id === clip.id);
          const layer = isActive ? v1Layers.get(clip.id) : undefined;
          const tf = clip.transform;
          const opacity = (layer ? layer.opacity : 1) * tf.opacity;
          const translateX = layer ? layer.translateX : 0;
          const translateY = layer ? layer.translateY : 0;
          return (
            <video
              key={clip.id}
              data-v1-clip={clip.id}
              data-v1-active={isActive ? "true" : "false"}
              ref={(el) => {
                if (el) v1VideoRefs.current.set(clip.id, el);
                else v1VideoRefs.current.delete(clip.id);
              }}
              src={clip.mediaPath ? toMediaUrl(clip.mediaPath) : undefined}
              className="absolute inset-0 w-full h-full object-contain"
              style={{
                opacity,
                visibility: isActive ? "visible" : "hidden",
                transform: `translate(${translateX.toFixed(2)}%, ${translateY.toFixed(2)}%) translate(${(tf.x * 100).toFixed(2)}%, ${(tf.y * 100).toFixed(2)}%) scale(${tf.scale}) rotate(${tf.rotation}deg)`,
                willChange: "transform, opacity",
              }}
              playsInline
              onLoadedMetadata={() => {
                const el = v1VideoRefs.current.get(clip.id);
                if (!el) return;
                // Inactive neighbours park on their first frame so the decoder
                // has the picture ready before the playhead reaches them.
                const target = isActive
                  ? (clip.sourceInFrame + (Math.round(timeRef.current * composition.fps) - clip.startFrame)) /
                    composition.fps
                  : clip.sourceInFrame / composition.fps;
                try {
                  el.currentTime = Math.max(0, target);
                } catch {}
                if (isActive && isPlaying) {
                  const p = el.play();
                  if (p && typeof p.catch === "function") p.catch(() => {});
                }
              }}
              onCanPlay={() => {
                const el = v1VideoRefs.current.get(clip.id);
                if (!el || !isPlaying) return;
                if (el.paused) {
                  const p = el.play();
                  if (p && typeof p.catch === "function") p.catch(() => {});
                }
              }}
              onSeeked={(e) => flushPendingVideoSeek(clip.id, e.currentTarget, pendingV1SeekRef.current)}
              onError={() => {
                (window as any).__studioPreviewError = `V1 media failed: ${clip.mediaPath}`;
              }}
            />
          );
        })
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-center p-6">
          <div className="text-xs text-amber-400 bg-amber-400/10 border border-amber-400/20 px-3 py-2 rounded-lg">
            Tidak ada klip video pada posisi ini.
          </div>
        </div>
      )}

      {/* On-canvas V1 transform. Only mounted while the Transform inspector is
          open, so it never steals clicks from overlays or monitor panning. */}
      {v1 && v1TransformEnabled && v1TransformShotId && v1.shotId === v1TransformShotId && (
        <div
          data-v1-transform-surface="true"
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            const rect = containerRef.current?.getBoundingClientRect();
            if (!rect) return;
            e.preventDefault();
            e.stopPropagation();
            dragStateRef.current = {
              id: v1.shotId!,
              mode: "v1-move",
              startX: e.clientX,
              startY: e.clientY,
              startVals: {
                x: v1.transform.x,
                y: v1.transform.y,
                scale: v1.transform.scale,
              },
              rect,
            };
          }}
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 2,
            pointerEvents: "auto",
            cursor: "move",
            outline: "1px dashed rgba(212,175,55,0.75)",
            outlineOffset: -3,
          }}
          title="Tarik untuk menggeser V1 • tarik handle kanan bawah untuk skala"
        >
          <span
            style={{
              position: "absolute",
              left: 8,
              top: 8,
              padding: "2px 6px",
              borderRadius: 4,
              background: "rgba(0,0,0,0.55)",
              color: "#D4AF37",
              fontSize: 10,
              fontFamily: "monospace",
              pointerEvents: "none",
            }}
          >
            Transform V1 • {Math.round(v1.transform.x * 100)}%, {Math.round(v1.transform.y * 100)}%
          </span>
          <div
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              const rect = containerRef.current?.getBoundingClientRect();
              if (!rect) return;
              e.preventDefault();
              e.stopPropagation();
              dragStateRef.current = {
                id: v1.shotId!,
                mode: "v1-scale",
                startX: e.clientX,
                startY: e.clientY,
                startVals: { x: v1.transform.x, y: v1.transform.y, scale: v1.transform.scale },
                rect,
              };
            }}
            style={{
              position: "absolute",
              right: 8,
              bottom: 8,
              width: 14,
              height: 14,
              background: "#D4AF37",
              border: "2px solid #fff",
              borderRadius: 2,
              cursor: "nwse-resize",
              pointerEvents: "auto",
            }}
            title="Skala V1"
          />
        </div>
      )}

      {transitionVeil > 0 && (
        <div
          className="absolute inset-0 bg-black pointer-events-none"
          style={{ zIndex: 1, opacity: transitionVeil }}
        />
      )}

      {overlays.map((clip) => {
        const isSelected = selectedOverlayId === clip.id;
        const wrapperStyle: React.CSSProperties = {
          ...layerStyle(clip, composition),
          pointerEvents: "auto",
          cursor: "move",
          outline: isSelected ? "2px solid #38BDF8" : "none",
          outlineOffset: "2px",
          boxSizing: "border-box",
        };
        const inner =
          clip.kind === "image" && clip.mediaPath ? (
            <img
              src={toMediaUrl(clip.mediaPath)}
              style={{ width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none" }}
              alt={clip.title}
              onError={() => {
                (window as any).__studioPreviewAssetErrors = [
                  ...(((window as any).__studioPreviewAssetErrors as string[]) || []),
                  `overlay ${clip.id}: ${clip.mediaPath}`,
                ];
              }}
            />
          ) : clip.kind === "video" && clip.mediaPath ? (
            <video
              ref={(el) => {
                if (el) overlayVideoRefs.current.set(clip.id, el);
                else overlayVideoRefs.current.delete(clip.id);
              }}
              src={toMediaUrl(clip.mediaPath)}
              style={{ width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none" }}
              muted
              playsInline
              onLoadedMetadata={() => {
                const el = overlayVideoRefs.current.get(clip.id);
                if (el) el.currentTime = clip.sourceInFrame / composition.fps;
              }}
              onSeeked={(e) =>
                flushPendingVideoSeek(clip.id, e.currentTarget, pendingOverlaySeekRef.current)
              }
            />
          ) : (
            <div
              style={(() => {
                const st = clip.textStyle;
                const fontScale = st?.fontScale ?? 0.055;
                const color = st?.color ?? "#FFFFFF";
                const outlineColor = st?.outlineColor ?? "#000000";
                // Outline width is authored in composition pixels, exactly like
                // the FFmpeg borderw, so it scales with the preview canvas.
                const canvasHeight = stageHeight || composition.height;
                const outlineWidth = (st?.outlineWidth ?? 2) * (canvasHeight / composition.height);
                const align = st?.align ?? "center";
                const bg = st?.background ?? "#000000";
                const bgOpacity = st?.backgroundOpacity ?? 0;
                const hexToRgb = (hex: string) => {
                  const clean = hex.replace("#", "");
                  return [
                    parseInt(clean.slice(0, 2), 16),
                    parseInt(clean.slice(2, 4), 16),
                    parseInt(clean.slice(4, 6), 16),
                  ].join(",");
                };
                return {
                  width: "100%",
                  height: "100%",
                  color,
                  fontFamily: "Inter, system-ui, sans-serif",
                  fontWeight: st?.bold === false ? 400 : 700,
                  fontSize: `${Math.max(6, Math.round((stageHeight || composition.height) * fontScale * clip.transform.scale))}px`,
                  textAlign: align,
                  textShadow: "0 2px 8px rgba(0,0,0,0.75)",
                  WebkitTextStroke: outlineWidth > 0 ? `${outlineWidth}px ${outlineColor}` : undefined,
                  background: bgOpacity > 0 ? `rgba(${hexToRgb(bg)},${bgOpacity})` : "transparent",
                  padding: bgOpacity > 0 ? "0.15em 0.35em" : undefined,
                  borderRadius: bgOpacity > 0 ? 6 : undefined,
                  boxSizing: "border-box" as const,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center",
                  pointerEvents: "none",
                };
              })()}
            >
              {clip.text}
            </div>
          );
        return (
          <div
            key={clip.id}
            style={wrapperStyle}
            onClick={(e) => {
              e.stopPropagation();
              onSelectOverlay?.(clip.id);
            }}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              const rect = containerRef.current?.getBoundingClientRect();
              if (!rect) return;
              e.preventDefault();
              e.stopPropagation();
              onSelectOverlay?.(clip.id);
              dragStateRef.current = {
                id: clip.id,
                mode: "move",
                startX: e.clientX,
                startY: e.clientY,
                startVals: { x: clip.transform.x, y: clip.transform.y, scale: clip.transform.scale },
                rect,
              };
            }}
          >
            {inner}
            {isSelected && (
              <div
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  const rect = containerRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  e.preventDefault();
                  e.stopPropagation();
                  dragStateRef.current = {
                    id: clip.id,
                    mode: "scale",
                    startX: e.clientX,
                    startY: e.clientY,
                    startVals: { x: clip.transform.x, y: clip.transform.y, scale: clip.transform.scale },
                    rect,
                  };
                }}
                style={{
                  position: "absolute",
                  right: -6,
                  bottom: -6,
                  width: 12,
                  height: 12,
                  background: "#38BDF8",
                  border: "2px solid #fff",
                  borderRadius: 2,
                  cursor: "nwse-resize",
                  zIndex: 50,
                  pointerEvents: "auto",
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
