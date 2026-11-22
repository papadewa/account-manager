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
        "API key ElevenLabs ditolak (401). Pastikan key benar dan memiliki izin Voices Read + Text to Speech."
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
      throw new Error("API key ElevenLabs ditolak (401).");
    }
    throw new Error(`ElevenLabs TTS gagal: HTTP ${response.status}${detail ? ` — ${detail.slice(0, 200)}` : ""}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length <= 100) throw new Error("ElevenLabs mengembalikan audio kosong.");
  fs.writeFileSync(outputPath, buffer);
}

/**
 * Turns a shot's SFX tag into a sound effect file. The renderer decides where
 * the clip sits on A2; this only produces the audio.
 */
export async function generateSoundEffect(
  text: string,
  outputPath: string,
  durationSeconds?: number,
  apiKey?: string
): Promise<void> {
  const key = apiKey || getElevenLabsApiKey();
  if (!key) throw new Error("API key ElevenLabs belum diatur. Atur di pengaturan voiceover.");
  const trimmed = String(text || "").trim();
  if (!trimmed) throw new Error("Prompt SFX kosong.");

  const requested = Number(durationSeconds);
  const duration = Number.isFinite(requested)
    ? Math.min(30, Math.max(0.5, requested))
    : undefined;

  const response = await fetch(`${API_BASE}/v1/sound-generation?output_format=mp3_44100_128`, {
    method: "POST",
    headers: {
      ...authHeaders(key),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: trimmed,
      ...(duration ? { duration_seconds: duration } : {}),
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401) {
      throw new Error("API key ElevenLabs ditolak (401). Pastikan key punya izin Sound Effects.");
    }
    throw new Error(
      `ElevenLabs SFX gagal: HTTP ${response.status}${detail ? ` — ${detail.slice(0, 200)}` : ""}`
    );
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length <= 100) throw new Error("ElevenLabs mengembalikan audio SFX kosong.");
  fs.writeFileSync(outputPath, buffer);
}
