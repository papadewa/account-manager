import fs from "fs";
import { execFile } from "child_process";
import { synthesizeElevenLabs } from "./elevenLabsService.js";
import { synthesizeCartesia } from "./cartesiaService.js";

/**
 * Synthesize speech to an MP3 file.
 *
 * Voice names are self-describing so callers do not need a separate provider
 * field:
 *   - "gtts:<lang>"  -> free Google Translate TTS (no API key), e.g. "gtts:id"
 *   - anything else  -> Edge-TTS voice id, e.g. "id-ID-ArdiNeural"
 */
export interface EdgeTtsVoice {
  name: string;
  gender: string;
  locale: string;
  categories: string;
  personalities: string;
}

/**
 * Enumerate every voice the installed Edge-TTS CLI knows about (300+).
 * Parses the fixed-width table printed by `edge-tts --list-voices`.
 */
export async function listEdgeVoices(): Promise<EdgeTtsVoice[]> {
  const output = await new Promise<string>((resolve, reject) => {
    execFile(
      "edge-tts",
      ["--list-voices"],
      { windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`edge-tts --list-voices failed: ${stderr || error.message}`));
        else resolve(String(stdout));
      }
    );
  });

  const voices: EdgeTtsVoice[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^(\S+Neural)\s+(Male|Female)\s+(.+)$/);
    if (!match) continue;
    const name = match[1];
    const parts = name.split("-");
    voices.push({
      name,
      gender: match[2],
      locale: parts.length >= 2 ? `${parts[0]}-${parts[1]}` : name,
      categories: "General",
      personalities: match[3].trim(),
    });
  }
  return voices;
}

function parsePrefixedVoice(voice: string, prefix: string): { voiceId: string; fallback: string } {
  const rest = voice.slice(prefix.length);
  const [voiceId, ...params] = rest.split("|");
  let fallback = "id-ID-ArdiNeural";
  for (const param of params) {
    if (param.startsWith("edge:")) fallback = param.slice("edge:".length) || fallback;
  }
  return { voiceId, fallback };
}

function parseElevenLabsVoice(voice: string): { voiceId: string; fallback: string } {
  const rest = voice.slice("elevenlabs:".length);
  const [voiceId, ...params] = rest.split("|");
  let fallback = "id-ID-ArdiNeural";
  for (const param of params) {
    if (param.startsWith("edge:")) fallback = param.slice("edge:".length) || fallback;
  }
  return { voiceId, fallback };
}

async function synthesizeEdgeVoice(voice: string, text: string, outputPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    execFile(
      "edge-tts",
      ["--voice", voice, "--text", text, "--write-media", outputPath],
      { windowsHide: true },
      (error, _stdout, stderr) => {
        if (error) {
          reject(new Error(`edge-tts failed: ${stderr || error.message}`));
        } else {
          resolve();
        }
      }
    );
  });
}

export async function synthesizeVoiceover(
  voice: string,
  text: string,
  outputPath: string
): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("TTS text is empty");

  if (voice.startsWith("gtts:")) {
    const lang = voice.slice("gtts:".length) || "id";
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(
      lang
    )}&q=${encodeURIComponent(trimmed.slice(0, 200))}`;
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    });
    if (!response.ok) {
      throw new Error(`Google Translate TTS failed: HTTP ${response.status}`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length <= 100) {
      throw new Error("Google Translate TTS returned an empty audio file");
    }
    fs.writeFileSync(outputPath, buffer);
    return;
  }

  if (voice.startsWith("cartesia:")) {
    const { voiceId, fallback } = parsePrefixedVoice(voice, "cartesia:");
    if (!voiceId) throw new Error("Voice ID Cartesia kosong.");
    try {
      await synthesizeCartesia(voiceId, trimmed, outputPath);
      return;
    } catch (err: any) {
      console.warn(
        `[ttsService] Cartesia gagal, fallback ke Edge-TTS (${fallback}):`,
        err?.message || err
      );
      await synthesizeEdgeVoice(fallback, trimmed, outputPath);
      return;
    }
  }

  if (voice.startsWith("elevenlabs:")) {
    const { voiceId, fallback } = parseElevenLabsVoice(voice);
    if (!voiceId) throw new Error("Voice ID ElevenLabs kosong.");
    try {
      await synthesizeElevenLabs(voiceId, trimmed, outputPath);
      return;
    } catch (err: any) {
      console.warn(
        `[ttsService] ElevenLabs gagal, fallback ke Edge-TTS (${fallback}):`,
        err?.message || err
      );
      await synthesizeEdgeVoice(fallback, trimmed, outputPath);
      return;
    }
  }

  await synthesizeEdgeVoice(voice, trimmed, outputPath);
}
