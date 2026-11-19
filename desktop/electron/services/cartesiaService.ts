import fs from "fs";
import path from "path";
import { createRequire } from "node:module";
import { getSettingsDir } from "../portable.js";

const electronRequire = createRequire(import.meta.url);

const API_BASE = "https://api.cartesia.ai";
const API_VERSION = "2026-08-14";
const DEFAULT_MODEL = "sonic-3.5";

export interface CartesiaVoice {
  id: string;
  name: string;
  description?: string;
  gender?: string;
  language?: string;
  accent?: string;
  preview_file_url?: string;
}

export interface CartesiaStatus {
  configured: boolean;
  source: "env" | "stored" | "none";
  maskedKey?: string;
}

function electronSafeStorage(): any | null {
  try {
    const electron = electronRequire("electron");
    return electron?.safeStorage || null;
  } catch {
    return null;
  }
}

function keyPath(): string {
  return path.join(getSettingsDir(), "cartesia_key.enc");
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

export function getCartesiaApiKey(): string | null {
  const envKey = String(process.env.CARTESIA_API_KEY || "").trim();
  if (envKey) return envKey;
  return readStoredKey();
}

export function getCartesiaStatus(): CartesiaStatus {
  const envKey = String(process.env.CARTESIA_API_KEY || "").trim();
  if (envKey) return { configured: true, source: "env", maskedKey: maskKey(envKey) };
  const stored = readStoredKey();
  if (stored) return { configured: true, source: "stored", maskedKey: maskKey(stored) };
  return { configured: false, source: "none" };
}

export function saveCartesiaApiKey(key: string): CartesiaStatus {
  const trimmed = String(key || "").trim();
  if (!trimmed) throw new Error("API key Cartesia kosong.");
  if (trimmed.length < 12) throw new Error("API key Cartesia tidak valid (terlalu pendek).");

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

export function clearCartesiaApiKey(): CartesiaStatus {
  try {
    const file = keyPath();
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    /* ignore */
  }
  return getCartesiaStatus();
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
  return {
    "X-API-Key": key,
    "Cartesia-Version": API_VERSION,
    Accept: "application/json",
  };
}

export async function listCartesiaVoices(): Promise<CartesiaVoice[]> {
  const key = getCartesiaApiKey();
  if (!key) throw new Error("API key Cartesia belum diatur.");

  const response = await fetch(`${API_BASE}/voices?limit=100`, {
    headers: authHeaders(key),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error("API key Cartesia ditolak. Periksa kembali key Anda.");
    }
    throw new Error(`Gagal mengambil suara Cartesia: HTTP ${response.status}${detail ? ` — ${detail.slice(0, 160)}` : ""}`);
  }
  const data: any = await response.json();
  const voices = Array.isArray(data?.data) ? data.data : [];
  return voices
    .filter((voice: any) => voice && typeof voice.id === "string")
    .map((voice: any) => ({
      id: voice.id,
      name: String(voice.name || voice.id),
      description: voice.description ? String(voice.description) : undefined,
      gender: voice.gender ? String(voice.gender) : undefined,
      language: voice.language ? String(voice.language) : voice.locale ? String(voice.locale) : undefined,
      accent: voice.accent ? String(voice.accent) : undefined,
      preview_file_url: voice.preview_file_url ? normalizePreviewUrl(String(voice.preview_file_url)) : undefined,
    }));
}

async function postCartesiaSpeech(
  key: string,
  modelId: string,
  voiceId: string,
  text: string,
  outputPath: string
): Promise<void> {
  const response = await fetch(`${API_BASE}/tts/bytes`, {
    method: "POST",
    headers: {
      ...authHeaders(key),
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({
      model_id: modelId,
      transcript: text,
      voice: { mode: "id", id: voiceId },
      output_format: { container: "mp3", sample_rate: 44100, bit_rate: 128000 },
      generation_config: { speed: 1, volume: 1 },
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const error: any = new Error(
      `Cartesia TTS gagal: HTTP ${response.status}${detail ? ` — ${detail.slice(0, 200)}` : ""}`
    );
    error.status = response.status;
    error.detail = detail;
    throw error;
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length <= 100) throw new Error("Cartesia mengembalikan audio kosong.");
  fs.writeFileSync(outputPath, buffer);
}

export async function synthesizeCartesia(
  voiceId: string,
  text: string,
  outputPath: string,
  apiKey?: string
): Promise<void> {
  const key = apiKey || getCartesiaApiKey();
  if (!key) throw new Error("API key Cartesia belum diatur.");
  const trimmed = text.trim();
  if (!trimmed) throw new Error("TTS text is empty");

  try {
    await postCartesiaSpeech(key, DEFAULT_MODEL, voiceId, trimmed, outputPath);
  } catch (err: any) {
    const detail = String(err?.detail || "");
    const modelIssue =
      (err?.status === 400 || err?.status === 404) &&
      /model|not[_\s-]?found|unsupported/i.test(detail);
    if (!modelIssue) throw err;
    // Older accounts may not have sonic-3.5 access yet; sonic-3 is the
    // previous generation and is broadly available.
    await postCartesiaSpeech(key, "sonic-3", voiceId, trimmed, outputPath);
  }
}
