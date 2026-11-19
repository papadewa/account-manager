import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ElevenLabsSettingsCard } from "./ElevenLabsSettingsCard";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Key,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Volume2,
} from "lucide-react";

interface CartesiaStatus {
  configured: boolean;
  source: "env" | "stored" | "none";
  maskedKey?: string;
}

interface CartesiaVoice {
  id: string;
  name: string;
  description?: string;
  gender?: string;
  language?: string;
  accent?: string;
  preview_file_url?: string;
}

const EMPTY_STATUS: CartesiaStatus = { configured: false, source: "none" };

export function TtsSettingsPanel() {
  const [status, setStatus] = useState<CartesiaStatus>(EMPTY_STATUS);
  const [voices, setVoices] = useState<CartesiaVoice[]>([]);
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
    if (!api?.studioGetCartesiaStatus) return;
    setBusy(true);
    try {
      const nextStatus: CartesiaStatus = await api.studioGetCartesiaStatus();
      setStatus(nextStatus || EMPTY_STATUS);
      if (nextStatus?.configured) {
        const nextVoices = await api.studioListCartesiaVoices();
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
  }, [refresh]);

  const saveKey = async () => {
    const api = (window as any).api;
    if (!api?.studioSaveCartesiaKey) return;
    const key = keyInput.trim();
    if (!key) {
      setMessage("Tempel API key Cartesia terlebih dahulu.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const res = await api.studioSaveCartesiaKey(key);
      if (!res?.success) throw new Error(res?.error || "Gagal menyimpan API key Cartesia.");
      setStatus(res.status || EMPTY_STATUS);
      setVoices(Array.isArray(res.voices) ? res.voices : []);
      setKeyInput("");
      setEditingKey(false);
      setMessage(`API key tersimpan. ${res.voices?.length || 0} suara Cartesia berhasil dimuat.`);
      window.dispatchEvent(new CustomEvent("tts-providers-changed"));
    } catch (err: any) {
      setMessage(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const clearKey = async () => {
    const api = (window as any).api;
    if (!api?.studioClearCartesiaKey) return;
    setBusy(true);
    try {
      const nextStatus = await api.studioClearCartesiaKey();
      setStatus(nextStatus || EMPTY_STATUS);
      setVoices([]);
      setEditingKey(false);
      setMessage("API key Cartesia dihapus. Narasi kembali memakai Edge-TTS.");
      window.dispatchEvent(new CustomEvent("tts-providers-changed"));
    } catch (err: any) {
      setMessage(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const openCartesiaKeys = () => {
    const api = (window as any).api;
    if (api?.browserOpenExternal) {
      api.browserOpenExternal("https://play.cartesia.ai/keys");
    }
  };

  const filteredVoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return voices;
    return voices.filter((voice) =>
      [voice.name, voice.description, voice.gender, voice.language, voice.accent]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q))
    );
  }, [search, voices]);

  return (
    <div className="space-y-4 text-xs">
      <div>
        <div className="font-semibold text-text-primary text-sm flex items-center gap-2">
          <Mic size={16} className="text-[#38BDF8]" /> Text-to-Speech Providers
        </div>
        <p className="text-text-muted mt-1">
          Kelola ElevenLabs dan Cartesia dalam satu tempat. Edge-TTS dan Google Translate tetap tersedia tanpa API key.
        </p>
      </div>

      <div className="rounded-card bg-bg border border-border p-4">
        <div className="font-semibold text-text-primary text-sm flex items-center gap-2">
          <Sparkles size={15} className="text-[#D4AF37]" /> Cara memakai TTS
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          {[
            {
              step: "1",
              title: "Simpan API key",
              body: "Isi key Cartesia atau ElevenLabs pada kartu provider di bawah.",
            },
            {
              step: "2",
              title: "Buka Voice Model",
              body: "Di FlowCanvas, buka dropdown Voice Model (TTS) pada toolbar atau node Soundtrack.",
            },
            {
              step: "3",
              title: "Pilih bahasa & suara",
              body: "Pilih grup bahasa, lalu suara berlabel Cartesia atau ElevenLabs.",
            },
          ].map((item) => (
            <div key={item.step} className="rounded-lg bg-[#0D0F12] border border-border p-2.5">
              <div className="flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[#D4AF37] text-[10px] font-bold flex items-center justify-center">
                  {item.step}
                </span>
                <span className="text-[11px] font-semibold text-text-primary">{item.title}</span>
              </div>
              <p className="text-[10px] text-text-muted leading-relaxed mt-1.5">{item.body}</p>
            </div>
          ))}
        </div>
        <p className="text-[9px] text-text-muted leading-relaxed mt-3">
          Edge-TTS dan Google Translate bisa langsung dipakai tanpa API key. Cartesia dan ElevenLabs
          mengikuti kuota akun masing-masing.
        </p>
      </div>

      <div className="rounded-card bg-bg border border-[#38BDF8]/25 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#38BDF8] to-[#2563EB] flex items-center justify-center shadow-lg">
              <Volume2 size={17} className="text-white" />
            </div>
            <div>
              <div className="font-bold text-text-primary text-sm">Cartesia</div>
              <div className="text-[10px] text-text-muted">Sonic TTS — suara karakter ekspresif</div>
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
              <Key size={11} className="text-[#38BDF8]" /> API Key Cartesia
            </label>
            <input
              type="password"
              value={keyInput}
              onChange={(event) => setKeyInput(event.target.value)}
              placeholder="Tempel API key Cartesia..."
              className="w-full px-2.5 py-2 rounded-lg bg-[#0D0F12] border border-border text-[11px] text-text-secondary focus:border-[#38BDF8] focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={saveKey}
                disabled={busy}
                className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-[10px] font-bold disabled:opacity-50 flex items-center gap-1.5"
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
                onClick={openCartesiaKeys}
                className="ml-auto px-2.5 py-1.5 rounded-lg border border-[#38BDF8]/30 text-[10px] text-[#38BDF8] hover:bg-[#38BDF8]/10 flex items-center gap-1"
              >
                <ExternalLink size={10} /> Buka API Keys
              </button>
            </div>
            <p className="text-[9px] text-text-muted leading-relaxed">
              Key disimpan terenkripsi lewat penyimpanan aman OS. Key tidak pernah dikirim ke halaman web
              atau ditampilkan kembali setelah disimpan.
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
      </div>

      <div className="rounded-card bg-bg border border-border p-4">
        <div className="font-semibold text-text-primary text-sm flex items-center gap-2">
          <Sparkles size={15} className="text-accent" /> Panduan Menambahkan Cartesia
        </div>
        <div className="mt-3 space-y-3">
          {[
            {
              title: "Buat akun Cartesia",
              body: "Buka play.cartesia.ai dan daftar. Free plan memberi 20.000 credits/bulan (sekitar 27 menit audio).",
            },
            {
              title: "Buat API key",
              body: "Buka menu API Keys, klik Create Key, lalu copy key yang muncul. Simpan di tempat aman.",
            },
            {
              title: "Tempel key di atas",
              body: "Masukkan key ke kolom API Key Cartesia, lalu klik Simpan & Verifikasi. Aplikasi akan mengecek key dan memuat daftar suara.",
            },
            {
              title: "Pilih suara di FlowCanvas",
              body: "Buka FlowCanvas → Soundtrack & Suara → Voice Model (TTS) → optgroup Cartesia. Atau lewat top toolbar.",
            },
            {
              title: "Fallback otomatis",
              body: "Jika Cartesia gagal, kuota habis, atau key dihapus, narasi otomatis dirender memakai Edge-TTS sesuai bahasa suara.",
            },
          ].map((step, index) => (
            <div key={step.title} className="flex gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#2563EB]/15 border border-[#38BDF8]/30 text-[#38BDF8] text-[10px] font-bold flex items-center justify-center shrink-0">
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
            Free plan Cartesia belum termasuk lisensi komersial. Untuk video client/komersial, gunakan
            plan Pro ($5/bulan) atau provider lain yang mengizinkan penggunaan komersial di free tier.
          </p>
        </div>
      </div>

      {status.configured && (
        <div className="rounded-card bg-bg border border-border p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-text-primary text-sm">Suara Cartesia</div>
              <div className="text-[10px] text-text-muted">
                {voices.length} suara tersedia di akun ini
              </div>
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
              placeholder="Cari nama, bahasa, atau karakter suara..."
              className="w-full pl-7 pr-2 py-1.5 rounded-lg bg-[#0D0F12] border border-border text-[11px] text-text-secondary focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div className="mt-2 grid grid-cols-2 gap-2 max-h-[280px] overflow-y-auto pr-1">
            {filteredVoices.map((voice) => {
              const meta = [voice.gender, voice.accent, voice.language].filter(Boolean).join(" • ");
              const isPlaying = playingId === voice.id;
              return (
                <div key={voice.id} className="rounded-lg border border-border bg-[#0D0F12] p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-text-primary truncate">{voice.name}</div>
                      {meta && <div className="text-[9px] text-[#38BDF8] truncate">{meta}</div>}
                    </div>
                    {voice.preview_file_url && (
                      <button
                        type="button"
                        onClick={() => togglePlay(voice.id, voice.preview_file_url)}
                        className="shrink-0 w-7 h-7 rounded-full border border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#38BDF8] hover:bg-[#38BDF8]/20 flex items-center justify-center"
                        title={isPlaying ? "Jeda sample" : "Putar sample suara"}
                      >
                        {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                      </button>
                    )}
                  </div>
                  {voice.description && (
                    <div className="text-[9px] text-text-muted leading-tight line-clamp-3 mt-1">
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
          <p className="text-[9px] text-text-muted mt-2">
            Pilih suara Cartesia dari dropdown TTS di FlowCanvas. Daftar ini hanya untuk melihat suara
            yang tersedia di akun Anda.
          </p>
        </div>
      )}

      <ElevenLabsSettingsCard />

    </div>
  );
}
