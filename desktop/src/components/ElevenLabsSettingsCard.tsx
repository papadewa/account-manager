import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Key,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Pause,
  Play,
  Sparkles,
  Trash2,
  Volume2,
} from "lucide-react";

interface ElevenLabsStatus {
  configured: boolean;
  source: "env" | "stored" | "none";
  maskedKey?: string;
}

interface ElevenLabsVoice {
  voice_id: string;
  name: string;
  category?: string;
  description?: string;
  preview_url?: string;
  labels?: Record<string, string>;
}

const EMPTY_STATUS: ElevenLabsStatus = { configured: false, source: "none" };

export function ElevenLabsSettingsCard() {
  const [status, setStatus] = useState<ElevenLabsStatus>(EMPTY_STATUS);
  const [voices, setVoices] = useState<ElevenLabsVoice[]>([]);
  const [keyInput, setKeyInput] = useState("");
  const [editingKey, setEditingKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const togglePlay = useCallback((voiceId: string, url?: string) => {
    if (!url) return;
    if (!audioRef.current) {
      const audio = new Audio();
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => {
        setPlayingId(null);
        setMessage("Gagal memutar sample. Periksa koneksi atau muat ulang daftar suara.");
      };
      audioRef.current = audio;
    }
    const audio = audioRef.current;
    if (playingId === voiceId) {
      audio.pause();
      setPlayingId(null);
      return;
    }
    if (playingId && playingId !== voiceId) {
      audio.pause();
    }
    audio.src = url;
    setPlayingId(voiceId);
    void audio.play().catch(() => setPlayingId(null));
  }, [playingId]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const refresh = useCallback(async () => {
    const api = (window as any).api;
    if (!api?.studioGetElevenLabsStatus) return;
    setBusy(true);
    try {
      const nextStatus = await api.studioGetElevenLabsStatus();
      setStatus(nextStatus || EMPTY_STATUS);
      if (nextStatus?.configured) {
        const nextVoices = await api.studioListElevenLabsVoices();
        setVoices(Array.isArray(nextVoices) ? nextVoices : []);
      } else {
        setVoices([]);
      }
    } catch (err: any) {
      setMessage(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const handleProvidersChanged = () => void refresh();
    window.addEventListener("tts-providers-changed", handleProvidersChanged);
    return () => window.removeEventListener("tts-providers-changed", handleProvidersChanged);
  }, [refresh]);

  const saveKey = async () => {
    const api = (window as any).api;
    if (!api?.studioSaveElevenLabsKey) return;
    const key = keyInput.trim();
    if (!key) {
      setMessage("Tempel API key ElevenLabs terlebih dahulu.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const res = await api.studioSaveElevenLabsKey(key);
      if (!res?.success) throw new Error(res?.error || "Gagal menyimpan API key ElevenLabs.");
      setStatus(res.status || EMPTY_STATUS);
      setVoices(Array.isArray(res.voices) ? res.voices : []);
      setKeyInput("");
      setEditingKey(false);
      setMessage(`API key tersimpan. ${res.voices?.length || 0} suara ElevenLabs berhasil dimuat.`);
      window.dispatchEvent(new CustomEvent("tts-providers-changed"));
    } catch (err: any) {
      setMessage(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const clearKey = async () => {
    const api = (window as any).api;
    if (!api?.studioClearElevenLabsKey) return;
    setBusy(true);
    try {
      const nextStatus = await api.studioClearElevenLabsKey();
      setStatus(nextStatus || EMPTY_STATUS);
      setVoices([]);
      setEditingKey(false);
      setMessage("API key ElevenLabs dihapus. Narasi kembali memakai Edge-TTS.");
      window.dispatchEvent(new CustomEvent("tts-providers-changed"));
    } catch (err: any) {
      setMessage(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const openElevenLabsKeys = () => {
    const api = (window as any).api;
    if (api?.browserOpenExternal) {
      api.browserOpenExternal("https://elevenlabs.io/app/settings/api-keys");
    }
  };

  const filteredVoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return voices;
    return voices.filter((voice) =>
      [voice.name, voice.category, voice.description, voice.labels?.gender, voice.labels?.accent, voice.labels?.age]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q))
    );
  }, [search, voices]);

  return (
    <div className="rounded-card bg-bg border border-[#7C3AED]/25 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#7C3AED] to-[#5B21B6] flex items-center justify-center shadow-lg">
            <Volume2 size={17} className="text-white" />
          </div>
          <div>
            <div className="font-bold text-text-primary text-sm">ElevenLabs</div>
            <div className="text-[10px] text-text-muted">Suara karakter ekspresif — multilingual v2</div>
          </div>
        </div>
        <span
          className={`text-[9px] font-mono px-2 py-1 rounded-full border ${
            status.configured
              ? "bg-success/10 text-success border-success/30"
              : "bg-surface text-text-muted border-border"
          }`}
        >
          {status.configured ? "connected" : "not connected"}
        </span>
      </div>

      {!status.configured || editingKey ? (
        <div className="space-y-2">
          <label className="text-[10px] font-medium text-text-secondary flex items-center gap-1.5">
            <Key size={11} className="text-[#A78BFA]" /> API Key ElevenLabs
          </label>
          <input
            type="password"
            value={keyInput}
            onChange={(event) => setKeyInput(event.target.value)}
            placeholder="Tempel API key ElevenLabs (xi-api-key)..."
            className="w-full px-2.5 py-2 rounded-lg bg-[#0D0F12] border border-border text-[11px] text-text-secondary focus:border-[#7C3AED] focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={saveKey}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg bg-[#7C3AED] text-white text-[10px] font-bold disabled:opacity-50 flex items-center gap-1.5"
            >
              {busy ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />}
              {busy ? "Memverifikasi..." : "Simpan & Verifikasi"}
            </button>
            {status.configured && (
              <button
                type="button"
                onClick={() => {
                  setEditingKey(false);
                  setKeyInput("");
                }}
                className="px-3 py-1.5 rounded-lg border border-border text-[10px] text-text-muted hover:text-text-primary"
              >
                Batal
              </button>
            )}
            <button
              type="button"
              onClick={openElevenLabsKeys}
              className="ml-auto px-2.5 py-1.5 rounded-lg border border-[#7C3AED]/30 text-[10px] text-[#A78BFA] hover:bg-[#7C3AED]/10 flex items-center gap-1"
            >
              <ExternalLink size={10} /> Buka API Keys
            </button>
          </div>
          <p className="text-[9px] text-text-muted leading-relaxed">
            Key disimpan terenkripsi lewat penyimpanan aman OS dan tidak pernah dikirim ke halaman web.
            Kuota gratis mengikuti paket akun ElevenLabs Anda.
          </p>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0D0F12] border border-border px-2.5 py-2">
          <div className="min-w-0">
            <div className="text-[10px] text-success font-semibold flex items-center gap-1">
              <CheckCircle2 size={11} /> Terhubung
            </div>
            <div className="font-mono text-[9px] text-text-muted truncate">
              {status.maskedKey || "API key tersimpan"}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setEditingKey(true)}
              className="px-2 py-1 rounded-lg border border-border text-[10px] text-text-secondary hover:text-text-primary"
            >
              Ganti Key
            </button>
            <button
              type="button"
              onClick={clearKey}
              disabled={busy}
              className="px-2 py-1 rounded-lg border border-danger/30 text-[10px] text-danger hover:bg-danger/10 disabled:opacity-50 flex items-center gap-1"
            >
              <Trash2 size={10} /> Hapus
            </button>
          </div>
        </div>
      )}

      {message && (
        <div className="text-[9px] leading-relaxed text-text-secondary bg-[#0D0F12] border border-border rounded-lg px-2.5 py-2">
          {message}
        </div>
      )}

      <div className="rounded-lg bg-[#0D0F12] border border-border p-3">
        <div className="font-semibold text-text-primary text-[12px] flex items-center gap-2">
          <ShieldCheck size={13} className="text-[#A78BFA]" /> Panduan Menambahkan ElevenLabs
        </div>
        <div className="mt-2.5 space-y-2.5">
          {[
            {
              title: "Buat akun ElevenLabs",
              body: "Buka elevenlabs.io dan daftar. Kuota gratis mengikuti paket akun yang aktif.",
            },
            {
              title: "Buka pengaturan API key",
              body: "Masuk ke Profile → API Keys, buat key baru, dan aktifkan izin Voices Read + Text to Speech.",
            },
            {
              title: "Copy API key",
              body: "Salin key yang muncul sekali itu dan simpan di tempat aman.",
            },
            {
              title: "Tempel dan verifikasi",
              body: "Tempel key di atas → Simpan & Verifikasi. Aplikasi akan memuat daftar suara karakter.",
            },
            {
              title: "Pilih suara di FlowCanvas",
              body: "Buka dropdown Voice Model (TTS) di toolbar atau node Soundtrack, lalu pilih optgroup ElevenLabs.",
            },
          ].map((step, index) => (
            <div key={step.title} className="flex gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#7C3AED]/15 border border-[#7C3AED]/35 text-[#A78BFA] text-[10px] font-bold flex items-center justify-center shrink-0">
                {index + 1}
              </span>
              <div>
                <div className="text-[11px] font-semibold text-text-primary">{step.title}</div>
                <div className="text-[10px] text-text-muted leading-relaxed">{step.body}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 rounded-lg bg-warning/10 border border-warning/25 px-2.5 py-2 flex gap-2">
          <AlertTriangle size={12} className="text-warning shrink-0 mt-0.5" />
          <p className="text-[9px] text-warning/90 leading-relaxed">
            Jika ElevenLabs gagal, kuota habis, atau key dihapus, narasi otomatis dirender ulang memakai
            Edge-TTS sesuai bahasa suara yang dipilih.
          </p>
        </div>
      </div>

      {status.configured && (
        <div className="rounded-lg bg-[#0D0F12] border border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-text-primary text-sm">Suara ElevenLabs</div>
              <div className="text-[10px] text-text-muted">{filteredVoices.length} suara karakter</div>
            </div>
            <button
              type="button"
              onClick={refresh}
              disabled={busy}
              className="px-2.5 py-1.5 rounded-lg border border-border text-[10px] text-text-muted hover:text-text-primary disabled:opacity-50 flex items-center gap-1"
            >
              <RefreshCw size={10} className={busy ? "animate-spin" : ""} /> Muat Ulang
            </button>
          </div>

          <div className="mt-3 relative">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari nama, gender, atau aksen suara..."
              className="w-full pl-7 pr-2 py-1.5 rounded-lg bg-[#0D0F12] border border-border text-[11px] text-text-secondary focus:border-[#7C3AED] focus:outline-none"
            />
          </div>

          <div className="mt-2 grid grid-cols-2 gap-2 max-h-[280px] overflow-y-auto pr-1">
            {filteredVoices.map((voice) => {
              const meta = [voice.labels?.gender, voice.labels?.accent, voice.labels?.age].filter(Boolean).join(" • ");
              const isPlaying = playingId === voice.voice_id;
              return (
                <div key={voice.voice_id} className="rounded-lg border border-border bg-[#0D0F12] p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-text-primary truncate">{voice.name}</div>
                      <div className="text-[9px] text-[#A78BFA] truncate">{meta || voice.category || "Character voice"}</div>
                    </div>
                    {voice.preview_url && (
                      <button
                        type="button"
                        onClick={() => togglePlay(voice.voice_id, voice.preview_url)}
                        className="shrink-0 w-7 h-7 rounded-full border border-[#7C3AED]/40 bg-[#7C3AED]/10 text-[#A78BFA] hover:bg-[#7C3AED]/20 flex items-center justify-center"
                        title={isPlaying ? "Jeda sample" : "Putar sample suara"}
                      >
                        {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                      </button>
                    )}
                  </div>
                  {voice.description && (
                    <div className="text-[9px] text-text-muted leading-tight line-clamp-2 mt-0.5">
                      {voice.description}
                    </div>
                  )}
                </div>
              );
            })}
            {filteredVoices.length === 0 && (
              <div className="col-span-2 text-[10px] text-text-muted p-3 text-center">
                {busy ? "Memuat suara..." : "Tidak ada suara yang cocok."}
              </div>
            )}
          </div>
          <p className="text-[9px] text-text-muted mt-2 flex items-center gap-1">
            <Sparkles size={10} className="text-[#A78BFA]" />
            Pilih suara ElevenLabs dari dropdown TTS di FlowCanvas.
          </p>
        </div>
      )}
    </div>
  );
}
