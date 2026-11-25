import React, { useState } from "react";
import { X, Download, CheckCircle2, FolderOpen, Play, Settings2, Sliders, Sparkles, Film } from "lucide-react";
import type { StudioProject } from "./types";

interface ExportModalProps {
  project: StudioProject;
  isOpen: boolean;
  onClose: () => void;
  onStartExport?: (settings: any) => Promise<{ filePath?: string; error?: string } | any>;
}

export function ExportModal({ project, isOpen, onClose, onStartExport }: ExportModalProps) {
  const [tab, setTab] = useState<"presets" | "custom">("presets");
  const [selectedPreset, setSelectedPreset] = useState<string>("yt-1080");

  // Custom Settings
  const [format, setFormat] = useState<"mp4" | "prores">("mp4");
  const [codec, setCodec] = useState<string>("H.264");
  const [resolution, setResolution] = useState<string>(project.aspectRatio === "9:16" ? "1080x1920" : "1920x1080");
  const [fps, setFps] = useState<number>(24);
  const [bitrate, setBitrate] = useState<number>(25);
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(project.burnSubtitles ?? true);
  const [exportSrt, setExportSrt] = useState<boolean>(true);
  const [audioBitrate, setAudioBitrate] = useState<string>("320 kbps");
  const [allowDraftPreview, setAllowDraftPreview] = useState<boolean>(false);

  // Status
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [renderProgress, setRenderProgress] = useState<number>(0);
  const [renderDone, setRenderDone] = useState<boolean>(false);
  const [outputFilePath, setOutputFilePath] = useState<string>("");

  if (!isOpen) return null;

  const handleRunExport = async () => {
    setIsRendering(true);
    setRenderDone(false);

    try {
      let resultPath = "";
      if (onStartExport) {
        const res = await onStartExport({
          format,
          codec,
          resolution,
          fps,
          bitrate,
          burnSubtitles,
          exportSrt,
          audioBitrate,
          allowDraftPreview,
        });
        if (res?.success === false) {
          throw new Error(res.error || "Renderer tidak menghasilkan berkas.");
        }
        if (res?.filePath) {
          resultPath = res.filePath;
        } else {
          throw new Error(res?.error || "Renderer tidak mengembalikan path berkas output.");
        }
      } else if ((window as any).api?.studioRenderMaster) {
        const res = await (window as any).api.studioRenderMaster({
          project,
          settings: {
            format,
            codec,
            resolution,
            fps,
            bitrate,
            burnSubtitles,
            allowDraftPreview,
          },
        });
        if (res?.success === false) {
          throw new Error(res.error || "Renderer tidak menghasilkan berkas.");
        }
        if (res?.filePath) {
          resultPath = res.filePath;
        } else {
          throw new Error(res?.error || "Renderer tidak mengembalikan path berkas output.");
        }
      } else {
        throw new Error("Renderer FFmpeg tidak tersedia di lingkungan ini.");
      }

      setRenderProgress(100);
      setRenderDone(true);
      setOutputFilePath(resultPath);
    } catch (e: any) {
      console.error("[ExportModal] Error rendering video:", e);
      alert(`Gagal merender video: ${e?.message || e}`);
    } finally {
      setIsRendering(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in">
      <div className="w-full max-w-2xl bg-surface border border-accent/40 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-border bg-bg flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-accent text-accent-ink flex items-center justify-center font-bold">
              <Download size={17} />
            </span>
            <div>
              <h2 className="text-base font-semibold text-text-primary flex items-center gap-2">
                <span>Export Master Video</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-accent/10 border border-accent/30 text-accent">
                  {project.aspectRatio}
                </span>
              </h2>
              <p className="text-xs text-text-muted mt-0.5">{project.title}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isRendering}
            className="w-8 h-8 rounded-lg bg-surface border border-border text-text-muted hover:text-text-primary hover:border-accent/40 flex items-center justify-center transition-colors"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto max-h-[70vh]">
          {renderDone ? (
            <div className="py-8 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-success/20 border border-success/40 text-success mx-auto flex items-center justify-center animate-bounce">
                <CheckCircle2 size={32} />
              </div>
              <div>
                <h3 className="text-lg font-bold text-text-primary">Video Selesai Dirender!</h3>
                <p className="text-xs text-text-muted mt-1 font-mono break-all px-4">{outputFilePath}</p>
              </div>
              <div className="flex justify-center gap-3 pt-2">
                <button
                  onClick={() => {
                    if ((window as any).api?.openPath) {
                      (window as any).api.openPath(outputFilePath);
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-accent text-accent-ink font-semibold text-xs flex items-center gap-2 hover:brightness-110 shadow-gold-glow"
                >
                  <Play size={13} className="fill-current" />
                  <span>Putar Video</span>
                </button>
                <button
                  onClick={() => {
                    if ((window as any).api?.showItemInFolder) {
                      (window as any).api.showItemInFolder(outputFilePath);
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-surface border border-border text-text-primary font-medium text-xs flex items-center gap-2 hover:border-accent/40"
                >
                  <FolderOpen size={13} />
                  <span>Buka Folder</span>
                </button>
                <button
                  onClick={() => {
                    setRenderDone(false);
                    setRenderProgress(0);
                  }}
                  className="px-4 py-2 rounded-xl bg-bg border border-border text-text-muted hover:text-text-primary text-xs"
                >
                  Ekspor Lagi
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Preset vs Custom Switcher */}
              <div className="flex rounded-xl bg-bg p-1 border border-border">
                <button
                  onClick={() => setTab("presets")}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-2 ${
                    tab === "presets"
                      ? "bg-surface border border-accent/30 text-accent shadow-sm"
                      : "text-text-muted hover:text-text-primary"
                  }`}
                >
                  <Sparkles size={13} />
                  <span>Quick Presets</span>
                </button>
                <button
                  onClick={() => setTab("custom")}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-2 ${
                    tab === "custom"
                      ? "bg-surface border border-accent/30 text-accent shadow-sm"
                      : "text-text-muted hover:text-text-primary"
                  }`}
                >
                  <Sliders size={13} />
                  <span>Custom Settings</span>
                </button>
              </div>

              {tab === "presets" ? (
                <div className="grid grid-cols-2 gap-3">
                  {[
                    {
                      id: "yt-1080",
                      title: "YouTube FHD",
                      res: "1920x1080",
                      fps: "24 fps",
                      desc: "Standar film sinematik & upload optimal",
                      badge: "Rekomendasi"
                    },
                    {
                      id: "yt-4k",
                      title: "YouTube 4K Ultra",
                      res: "3840x2160",
                      fps: "60 fps",
                      desc: "Kualitas master tertinggi (bitrate 50 Mbps)",
                      badge: "4K Master"
                    },
                    {
                      id: "tiktok-916",
                      title: "TikTok / Reels Ads",
                      res: "1080x1920",
                      fps: "30 fps",
                      desc: "Format vertikal 9:16 untuk video media sosial",
                      badge: "Vertikal"
                    },
                    {
                      id: "wa-compact",
                      title: "WhatsApp Fast Share",
                      res: "720x1280",
                      fps: "30 fps",
                      desc: "Ukuran file sangat ringan (<16 MB)",
                      badge: "Ringan"
                    }
                  ].map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        setSelectedPreset(p.id);
                        if (p.id === "yt-4k") {
                          setResolution("3840x2160");
                          setFps(60);
                          setBitrate(50);
                        } else if (p.id === "tiktok-916") {
                          setResolution("1080x1920");
                          setFps(30);
                          setBitrate(20);
                        } else if (p.id === "wa-compact") {
                          setResolution("720x1280");
                          setFps(30);
                          setBitrate(8);
                        } else {
                          setResolution("1920x1080");
                          setFps(24);
                          setBitrate(25);
                        }
                      }}
                      className={`text-left p-4 rounded-xl border transition-all ${
                        selectedPreset === p.id
                          ? "bg-surface border-accent text-text-primary shadow-gold-glow"
                          : "bg-surface/50 border-border hover:border-accent/30 text-text-secondary"
                      }`}
                    >
                      <div className="flex justify-between items-center">
                        <span className="font-semibold text-sm text-text-primary">{p.title}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-accent/10 border border-accent/20 text-accent font-mono">
                          {p.badge}
                        </span>
                      </div>
                      <div className="text-xs text-text-muted mt-1">{p.desc}</div>
                      <div className="text-[11px] font-mono text-accent mt-3">
                        {p.res} • {p.fps}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="space-y-4 text-xs">
                  {/* Format & Codec */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-text-muted mb-1 font-medium">Format Kontainer</label>
                      <select
                        value={format}
                        onChange={(e) => setFormat(e.target.value as any)}
                        className="w-full h-9 px-3 rounded-lg bg-bg border border-border text-text-primary focus:border-accent focus:outline-none"
                      >
                        <option value="mp4">MP4 (.mp4)</option>
                        <option value="prores">Apple ProRes 422 (.mov)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-text-muted mb-1 font-medium">Video Codec</label>
                      <select
                        value={codec}
                        onChange={(e) => setCodec(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-bg border border-border text-text-primary focus:border-accent focus:outline-none"
                      >
                        <option value="H.264">H.264 / AVC (Paling Kompatibel)</option>
                        <option value="H.265">H.265 / HEVC (Kompresi Tinggi)</option>
                        <option value="ProRes">ProRes HQ (Master Editing)</option>
                      </select>
                    </div>
                  </div>

                  {/* Resolution & FPS */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-text-muted mb-1 font-medium">Resolusi</label>
                      <select
                        value={resolution}
                        onChange={(e) => setResolution(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-bg border border-border text-text-primary focus:border-accent focus:outline-none font-mono"
                      >
                        <option value="1920x1080">1920x1080 (1080p FHD 16:9)</option>
                        <option value="1080x1920">1080x1920 (1080p Shorts 9:16)</option>
                        <option value="3840x2160">3840x2160 (4K UHD 16:9)</option>
                        <option value="2560x1080">2560x1080 (21:9 CinemaScope)</option>
                        <option value="720x1280">720x1280 (720p HD Ringan)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-text-muted mb-1 font-medium">Framerate (FPS)</label>
                      <select
                        value={fps}
                        onChange={(e) => setFps(Number(e.target.value))}
                        className="w-full h-9 px-3 rounded-lg bg-bg border border-border text-text-primary focus:border-accent focus:outline-none font-mono"
                      >
                        <option value={24}>24 fps (Cinematic Film Cadence)</option>
                        <option value={30}>30 fps (Standar Video Medsos)</option>
                        <option value={60}>60 fps (Ultra Smooth Motion)</option>
                      </select>
                    </div>
                  </div>

                  {/* Bitrate Slider */}
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-text-muted font-medium">Target Bitrate</label>
                      <span className="font-mono text-accent">{bitrate} Mbps</span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={80}
                      value={bitrate}
                      onChange={(e) => setBitrate(Number(e.target.value))}
                      className="w-full accent-accent cursor-pointer"
                    />
                  </div>

                  {/* Subtitles & Audio Toggles */}
                  <div className="p-3 bg-bg rounded-xl border border-border space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={burnSubtitles}
                        onChange={(e) => setBurnSubtitles(e.target.checked)}
                        className="rounded border-border text-accent focus:ring-0"
                      />
                      <span className="text-text-primary font-medium">Bakar Subtitle Animasi ke Video (Hardsub)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={exportSrt}
                        onChange={(e) => setExportSrt(e.target.checked)}
                        className="rounded border-border text-accent focus:ring-0"
                      />
                      <span className="text-text-muted">Simpan juga file teks terpisah (.srt)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer pt-1 border-t border-border/50">
                      <input
                        type="checkbox"
                        checked={allowDraftPreview}
                        onChange={(e) => setAllowDraftPreview(e.target.checked)}
                        className="rounded border-border text-accent focus:ring-0"
                      />
                      <span className="text-warning text-xs font-medium">
                        Izinkan Ekspor Draft Pratinjau (Kartu Storyboard jika video Google Flow belum selesai)
                      </span>
                    </label>
                  </div>
                </div>
              )}

              {/* Render Progress Bar — indeterminate: FFmpeg does not report real progress */}
              {isRendering && (
                <div className="space-y-2 pt-2">
                  <div className="flex justify-between text-xs text-text-muted font-mono">
                    <span>Rendering video dengan FFmpeg...</span>
                    <span className="text-text-muted">tanpa estimasi %</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-bg overflow-hidden border border-border">
                    <div className="h-full w-full bg-gradient-to-r from-accent to-accent-2 opacity-60 animate-pulse" />
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex justify-end gap-3 pt-3 border-t border-border">
                <button
                  onClick={onClose}
                  disabled={isRendering}
                  className="px-4 py-2 rounded-xl bg-surface border border-border text-text-muted hover:text-text-primary text-xs"
                >
                  Batal
                </button>
                <button
                  onClick={handleRunExport}
                  disabled={isRendering}
                  className="px-6 py-2 rounded-xl bg-accent text-accent-ink font-bold text-xs flex items-center gap-2 hover:brightness-110 shadow-gold-glow disabled:opacity-50"
                >
                  <Film size={14} />
                  <span>{isRendering ? "Sedang Merender..." : "Mulai Render Video"}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
