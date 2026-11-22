import type { Composition, CompositionAudioClip } from "./composition";
import { isTrackAudible } from "./composition";

export function toMediaUrl(filePath?: string): string | undefined {
  if (!filePath) return undefined;
  if (/^(data:|https?:|media:)/i.test(filePath)) return filePath;
  return `media:///${filePath.replace(/\\/g, "/")}`;
}

function detectLeadingSilence(buffer: AudioBuffer, threshold = 0.002): number {
  const frames = Math.min(buffer.length, Math.ceil(buffer.sampleRate * 8));
  if (frames <= 0) return 0;
  for (let frame = 0; frame < frames; frame += 1) {
    let peak = 0;
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const value = Math.abs(buffer.getChannelData(channel)[frame]);
      if (value > peak) peak = value;
    }
    if (peak > threshold) return frame / buffer.sampleRate;
  }
  return 0;
}

/**
 * Preview audio mixer. Plays A1 narration, A2 SFX and A3 BGM on the WebAudio
 * timeline, with BGM ducking during narration. V1 source audio is played by the
 * preview video element itself (never duplicated here).
 */
export class PreviewAudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private meterBuf: Float32Array<ArrayBuffer> | null = null;
  private sources: AudioBufferSourceNode[] = [];
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<AudioBuffer | null>>();
  /** Leading silence per decoded file, so generated BGM starts on its first
   *  audible sample instead of sounding delayed after Play. */
  private leadSilence = new Map<string, number>();
  private composition: Composition | null = null;
  private playing = false;
  private anchorTime = -1;
  private anchorWall = -1;
  private scheduling = false;
  private masterVolume = 0.85;
  private muted = false;

  public debug = {
    state: "idle" as "idle" | "running" | "suspended" | "error",
    scheduledSources: 0,
    duckGain: 1,
    tracks: [] as string[],
    error: "",
    scheduleRuns: 0,
    lastScheduledCount: 0,
  };

  setComposition(composition: Composition) {
    this.composition = composition;
    // Drop buffers that are no longer referenced to bound memory.
    const used = new Set(composition.audios.map((a) => a.mediaPath).filter(Boolean) as string[]);
    for (const key of [...this.buffers.keys()]) {
      if (!used.has(key)) this.buffers.delete(key);
    }
    for (const key of [...this.leadSilence.keys()]) {
      if (!used.has(key)) this.leadSilence.delete(key);
    }
    // Decode A3/A2/A1 while the editor is idle. Without this the first Play had
    // to fetch and decode the BGM before it could be scheduled, so the music
    // started noticeably after the picture.
    void this.preload(composition);
  }

  private async preload(composition: Composition) {
    const paths = new Set(
      composition.audios.map((clip) => clip.mediaPath).filter(Boolean) as string[]
    );
    if (paths.size === 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    await Promise.all([...paths].map((filePath) => this.loadBuffer(filePath)));
  }

  setMasterVolume(volume: number, muted: boolean) {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    this.muted = muted;
    const master = this.master;
    const ctx = this.ctx;
    if (master && ctx) {
      master.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, ctx.currentTime, 0.02);
    }
  }

  async setTime(timeSeconds: number, playing: boolean) {
    if (!this.composition) return;
    if (!playing) {
      if (this.playing) this.stop();
      this.playing = false;
      this.anchorTime = -1;
      this.anchorWall = -1;
      return;
    }

    // Compare against where the audio clock should be, not against the seek
    // origin, otherwise normal playback looks like a seek every 400ms and the
    // mixer restarts its sources continuously.
    const expected =
      this.anchorTime >= 0 && this.anchorWall >= 0 && this.ctx
        ? this.anchorTime + (this.ctx.currentTime - this.anchorWall)
        : NaN;
    const seeking =
      !this.playing || !Number.isFinite(expected) || Math.abs(timeSeconds - expected) > 0.35;
    if (!seeking || this.scheduling) return;

    this.playing = true;
    this.scheduling = true;
    try {
      // schedule() advances the origin by the decode/load time so the first
      // source starts at the picture's current position, not several hundred
      // milliseconds behind it.
      const scheduledFrom = await this.schedule(timeSeconds);
      this.anchorTime = scheduledFrom ?? timeSeconds;
      this.anchorWall = this.ctx ? this.ctx.currentTime : -1;
    } finally {
      this.scheduling = false;
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) {
        this.debug.state = "error";
        this.debug.error = "AudioContext unavailable";
        return null;
      }
      const ctx = new Ctor();
      const master = ctx.createGain();
      this.ctx = ctx;
      this.master = master;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      this.analyser = analyser;
      this.meterBuf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      master.gain.value = this.muted ? 0 : this.masterVolume;
      master.connect(analyser);
      analyser.connect(ctx.destination);
      this.debug.state = ctx.state === "running" ? "running" : "suspended";
      return ctx;
    } catch (e: any) {
      this.debug.state = "error";
      this.debug.error = String(e?.message || e);
      return null;
    }
  }

  private async loadBuffer(filePath: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(filePath);
    if (cached) return cached;
    const inflight = this.loading.get(filePath);
    if (inflight) return inflight;
    const ctx = this.ctx;
    if (!ctx) return null;
    const task = (async () => {
      try {
        const res = await fetch(toMediaUrl(filePath)!);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = await res.arrayBuffer();
        const buffer = await ctx.decodeAudioData(bytes.slice(0));
        this.buffers.set(filePath, buffer);
        this.leadSilence.set(filePath, detectLeadingSilence(buffer));
        return buffer;
      } catch (e: any) {
        this.debug.error = `decode failed: ${String(e?.message || e)}`;
        return null;
      } finally {
        this.loading.delete(filePath);
      }
    })();
    this.loading.set(filePath, task);
    return task;
  }

  /** Live view of the mixer for runtime evidence (RMS is measured post-master). */
  snapshot() {
    let rms = 0;
    if (this.analyser && this.meterBuf && this.ctx && this.ctx.state === "running") {
      this.analyser.getFloatTimeDomainData(this.meterBuf);
      let sum = 0;
      for (let i = 0; i < this.meterBuf.length; i++) sum += this.meterBuf[i] * this.meterBuf[i];
      rms = Math.sqrt(sum / this.meterBuf.length);
    }
    return { ...this.debug, scheduledSources: this.sources.length, rms: Number(rms.toFixed(5)) };
  }

  private stop() {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {}
      try {
        source.disconnect();
      } catch {}
    }
    this.sources = [];
    this.debug.scheduledSources = 0;
  }

    private async schedule(fromTime: number): Promise<number | null> {
    this.debug.scheduleRuns += 1;
    const comp = this.composition;
    const ctx = this.ensureContext();
    if (!comp || !ctx || !this.master) return null;
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {}
    }

    this.debug.state = ctx.state === "running" ? "running" : "suspended";
    this.stop();
    const scheduleWall = ctx.currentTime;

    const clips = comp.audios.filter(
      (clip) =>
        clip.enabled &&
        isTrackAudible(comp, clip.trackId) &&
        clip.mediaPath &&
        clip.startFrame / comp.fps + clip.durationFrames / comp.fps > fromTime
    );
    if (clips.length === 0) return null;

    const buffers = new Map<string, AudioBuffer | null>();
    for (const clip of clips) {
      if (!buffers.has(clip.mediaPath!)) buffers.set(clip.mediaPath!, await this.loadBuffer(clip.mediaPath!));
    }

    // Loading/decoding is asynchronous while the picture clock keeps running.
    // Shift the origin by that elapsed audio time so A3 joins the picture at
    // the frame currently on screen instead of replaying from the old playhead.
    const loadElapsed = Math.max(0, ctx.currentTime - scheduleWall);
    const effectiveFromTime = Math.min(
      Math.max(fromTime, 0) + loadElapsed,
      Math.max(0, comp.durationSeconds - 0.01)
    );

    const narrationIntervals = comp.audios
      .filter((c) => c.trackId === "a1" && c.enabled && isTrackAudible(comp, "a1"))
      .map((c) => [c.startFrame / comp.fps, (c.startFrame + c.durationFrames) / comp.fps] as [number, number]);

    const duckDb = comp.duckDb ?? -18;
    const duckGain = duckDb === 0 ? 1 : Math.pow(10, duckDb / 20);
    this.debug.duckGain = duckGain;
    this.debug.tracks = [];

    for (const clip of clips) {
      const buffer = buffers.get(clip.mediaPath!);
      if (!buffer) continue;
      const startSec = clip.startFrame / comp.fps;
      const durationSec = clip.durationFrames / comp.fps;
      const endSec = startSec + durationSec;
      const when = ctx.currentTime + Math.max(0, startSec - effectiveFromTime);
      // Generated music often carries a short silent lead-in. Skip it only when
      // starting at the clip's own in-point, so seeking mid-clip stays accurate.
      const lead = clip.trackId === "a3" ? this.leadSilence.get(clip.mediaPath!) || 0 : 0;
      const skippingLead =
        lead > 0.05 && clip.sourceInFrame === 0 && effectiveFromTime <= startSec + 0.01;
      const offset =
        clip.sourceInFrame / comp.fps +
        Math.max(0, effectiveFromTime - startSec) +
        (skippingLead ? lead : 0);
      // Keep the full window length: looped A3 sources wrap back to loopStart,
      // so skipping the silent lead does not shorten the music bed.
      const remaining = Math.max(0.05, endSec - Math.max(effectiveFromTime, startSec));
      if (remaining <= 0.02) continue;

      const gain = ctx.createGain();
      gain.connect(this.master);
      // Apply the track fader as well as the clip gain. A3 keeps its fader at
      // unity in the composition because its level is baked into the BGM clip.
      const trackVolume = comp.tracks[clip.trackId]?.volume ?? 1;
      const base = Math.max(0.0001, clip.gain * trackVolume);
      gain.gain.setValueAtTime(base, when);
      if (clip.fadeInSeconds > 0) {
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.linearRampToValueAtTime(base, when + Math.min(clip.fadeInSeconds, remaining));
      }
      if (clip.fadeOutSeconds > 0) {
        const fadeStart = when + Math.max(0, remaining - clip.fadeOutSeconds);
        gain.gain.setValueAtTime(base, Math.max(when, fadeStart));
        gain.gain.linearRampToValueAtTime(0.0001, when + remaining);
      }

      // BGM ducking during narration (attack 50ms, release 400ms).
      if (clip.duck && clip.trackId === "a3" && narrationIntervals.length > 0) {
        for (const [nStart, nEnd] of narrationIntervals) {
          if (nEnd <= effectiveFromTime || nStart >= endSec) continue;
          const duckAt = Math.max(when, when + (nStart - Math.max(effectiveFromTime, startSec)));
          const resumeAt = Math.max(duckAt + 0.05, when + (nEnd - Math.max(effectiveFromTime, startSec)));
          gain.gain.setTargetAtTime(base * duckGain, Math.max(when, duckAt - 0.05), 0.05);
          gain.gain.setTargetAtTime(base, resumeAt, 0.4);
        }
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = clip.loop && clip.trackId === "a3";
      if (source.loop && lead > 0.05 && clip.sourceInFrame === 0) {
        source.loopStart = Math.min(lead, Math.max(0, buffer.duration - 0.01));
      }
      source.connect(gain);
      try {
        source.start(when, Math.max(0, Math.min(offset, Math.max(0, buffer.duration - 0.01))), remaining);
      } catch {
        try {
          source.start(when, 0, remaining);
        } catch {}
      }
      this.sources.push(source);
      this.debug.tracks.push(`${clip.trackId}:${clip.kind}`);
    }
    this.debug.scheduledSources = this.sources.length;
    this.debug.lastScheduledCount = this.sources.length;
    return effectiveFromTime;
  }

  dispose() {
    this.stop();
    try {
      this.master?.disconnect();
    } catch {}
    try {
      this.ctx?.close();
    } catch {}
    this.ctx = null;
    this.master = null;
    this.buffers.clear();
    this.debug.state = "idle";
    this.debug.scheduledSources = 0;
  }
}
