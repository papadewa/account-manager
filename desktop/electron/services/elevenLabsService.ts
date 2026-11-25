import fs from "fs";
import path from "path";
import { createRequire } from "node:module";
import { getSettingsDir } from "../portable.js";

const electronRequire = createRequire(import.meta.url);

const API_BASE = "https://api.elevenlabs.io";
const DEFAULT_MODEL = "eleven_multilingual_v2";

export interface ElevenLabsVoice {
  voice_id: string;
  name: string;
  category?: string;
  description?: string;
  preview_url?: string;
  labels?: Record<string, string>;
}

export interface ElevenLabsStatus {
  configured: boolean;
  source: "env" | "stored" | "none";
  maskedKey?: string;
}

function electronSafeStorage(): any | null {
  try {
    // Lazy require keeps non-Electron test runners from importing Electron.
    const electron = electronRequire("electron");
    return electron?.safeStorage || null;
  } catch {
    return null;
  }
}

function keyPath(): string {
  return path.join(getSettingsDir(), "elevenlabs_key.enc");
}

function readStoredKey(): string | null {
  try {
    const file = keyPath();
    if (!fs.existsSync(file)) return null;
    const safeStorage = electronSafeStorage();
    if (!safeStorage?.isEncryptionAvailable?.()) return null;
    return String(safeStorage.decryptString(fs.readFileSync(file)) || "").trim() || null;
  } catch {
    return null;
  }
}

export function getElevenLabsApiKey(): string | null {
  const envKey = String(process.env.ELEVENLABS_API_KEY || "").trim();
  if (envKey) return envKey;
  return readStoredKey();
}

export function getElevenLabsStatus(): ElevenLabsStatus {
  const envKey = String(process.env.ELEVENLABS_API_KEY || "").trim();
  if (envKey) return { configured: true, source: "env", maskedKey: maskKey(envKey) };
  const stored = readStoredKey();
  if (stored) return { configured: true, source: "stored", maskedKey: maskKey(stored) };
  return { configured: false, source: "none" };
}

export function saveElevenLabsApiKey(key: string): ElevenLabsStatus {
  const trimmed = String(key || "").trim();
  if (!trimmed) throw new Error("API key ElevenLabs kosong.");
  if (trimmed.length < 16) throw new Error("API key ElevenLabs tidak valid (terlalu pendek).");

  const safeStorage = electronSafeStorage();
  if (!safeStorage?.isEncryptionAvailable?.()) {
    throw new Error("Penyimpanan aman OS tidak tersedia, API key tidak disimpan.");
  }
  const dir = getSettingsDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = keyPath();
  const encrypted = safeStorage.encryptString(trimmed);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, encrypted);
  fs.renameSync(tmp, file);
  return { configured: true, source: "stored", maskedKey: maskKey(trimmed) };
}

export function clearElevenLabsApiKey(): ElevenLabsStatus {
  try {
    const file = keyPath();
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    /* ignore */
  }
  return getElevenLabsStatus();
}

function maskKey(key: string): string {
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function normalizePreviewUrl(url: string): string {
  const trimmed = String(url || "").trim();
  if (!trimmed) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return `https://${trimmed.replace(/^\/+/, "")}`;
}

function authHeaders(key: string): Record<string, string> {
  return { "xi-api-key": key, Accept: "application/json" };
}

/**
 * ElevenLabs explains a rejected key in the response body (for example
 * `missing_permissions` for a key without Sound Effects). Surface that reason
 * instead of a bare 401 so the user knows whether to replace the key or only
 * extend its permissions.
 */
function describeApiFailure(body: string): string {
  const raw = String(body || "").trim();
  if (!raw) return "";
  try {
    const parsed: any = JSON.parse(raw);
    const detail = parsed?.detail;
    const message = typeof detail === "string" ? detail : detail?.message || parsed?.message;
    if (message) {
      const status = typeof detail === "object" && detail?.status ? ` [${detail.status}]` : "";
      return `${status} — ${String(message).slice(0, 240)}`;
    }
  } catch {
    /* fall through to the plain-text body */
  }
  return ` — ${raw.slice(0, 240)}`;
}

export async function listElevenLabsVoices(): Promise<ElevenLabsVoice[]> {
  const key = getElevenLabsApiKey();
  if (!key) throw new Error("API key ElevenLabs belum diatur.");

  const response = await fetch(`${API_BASE}/v1/voices`, {
    headers: authHeaders(key),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401) {
      throw new Error(
        `API key ElevenLabs ditolak (401). Pastikan key benar dan memiliki izin Voices Read + Text to Speech.${describeApiFailure(detail)}`
      );
    }
    throw new Error(`Gagal mengambil suara ElevenLabs: HTTP ${response.status}${detail ? ` — ${detail.slice(0, 160)}` : ""}`);
  }
  const data: any = await response.json();
  const voices = Array.isArray(data?.voices) ? data.voices : [];
  return voices
    .filter((voice: any) => voice && typeof voice.voice_id === "string")
    .map((voice: any) => ({
      voice_id: voice.voice_id,
      name: String(voice.name || voice.voice_id),
      category: voice.category ? String(voice.category) : undefined,
      description: voice.description ? String(voice.description) : undefined,
      preview_url: voice.preview_url ? normalizePreviewUrl(String(voice.preview_url)) : undefined,
      labels: voice.labels && typeof voice.labels === "object" ? voice.labels : undefined,
    }));
}

export async function synthesizeElevenLabs(
  voiceId: string,
  text: string,
  outputPath: string,
  apiKey?: string
): Promise<void> {
  const key = apiKey || getElevenLabsApiKey();
  if (!key) throw new Error("API key ElevenLabs belum diatur.");
  const trimmed = text.trim();
  if (!trimmed) throw new Error("TTS text is empty");

  const response = await fetch(
    `${API_BASE}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: {
        ...authHeaders(key),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: trimmed,
        model_id: DEFAULT_MODEL,
        voice_settings: {
          stability: 0.45,
          similarity_boost: 0.8,
          style: 0.35,
          use_speaker_boost: true,
        },
      }),
      signal: AbortSignal.timeout(120000),
    }
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401) {
      throw new Error(`API key ElevenLabs ditolak (401).${describeApiFailure(detail)}`);
    }
    throw new Error(`ElevenLabs TTS gagal: HTTP ${response.status}${detail ? ` — ${detail.slice(0, 200)}` : ""}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length <= 100) throw new Error("ElevenLabs mengembalikan audio kosong.");
  fs.writeFileSync(outputPath, buffer);
}

// Sound effects are not an ElevenLabs responsibility in this app: the provider
// is reserved for narration/TTS. SFX files are imported from disk on A2.
