import { execFile } from "child_process";
import fs from "fs";

export type MediaResponseClassification =
  | "VIDEO_BINARY"
  | "HTML_DOCUMENT"
  | "JSON_RESPONSE"
  | "EMPTY_FILE"
  | "UNKNOWN";

export interface MediaValidationResult {
  isValid: boolean;
  classification?: MediaResponseClassification;
  duration?: number;
  width?: number;
  height?: number;
  codec?: string;
  sizeBytes?: number;
  fileSignature?: string;
  error?: string;
  details?: string;
}

/**
 * Inspects binary magic bytes / signature of a file.
 */
export function inspectFileSignature(filePath: string): {
  classification: MediaResponseClassification;
  signatureHex: string;
  previewText?: string;
} {
  if (!fs.existsSync(filePath)) {
    return { classification: "UNKNOWN", signatureHex: "" };
  }

  const stat = fs.statSync(filePath);
  if (stat.size === 0) {
    return { classification: "EMPTY_FILE", signatureHex: "" };
  }

  const readLen = Math.min(128, stat.size);
  const buf = Buffer.alloc(readLen);
  const fd = fs.openSync(filePath, "r");
  fs.readSync(fd, buf, 0, readLen, 0);
  fs.closeSync(fd);

  const signatureHex = buf.subarray(0, 16).toString("hex");
  const rawText = buf.toString("utf-8");

  // Check HTML
  const trimmed = rawText.trim().toLowerCase();
  if (
    trimmed.startsWith("<html") ||
    trimmed.startsWith("<!doctype") ||
    trimmed.startsWith("<title") ||
    trimmed.startsWith("<main") ||
    trimmed.startsWith("<?xml") ||
    trimmed.includes("<html")
  ) {
    let snippet = trimmed.slice(0, 80).replace(/\s+/g, " ");
    return {
      classification: "HTML_DOCUMENT",
      signatureHex,
      previewText: snippet,
    };
  }

  // Check JSON
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return {
      classification: "JSON_RESPONSE",
      signatureHex,
      previewText: trimmed.slice(0, 80),
    };
  }

  // Check MP4 (Bytes 4-7 equal 'ftyp')
  if (buf.length >= 8) {
    const brand = buf.subarray(4, 8).toString("ascii");
    if (brand === "ftyp" || brand === "moov") {
      return {
        classification: "VIDEO_BINARY",
        signatureHex,
        previewText: `MP4 (${brand})`,
      };
    }
  }

  // Check WebM / Matroska (1A 45 DF A3)
  if (
    buf.length >= 4 &&
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3
  ) {
    return {
      classification: "VIDEO_BINARY",
      signatureHex,
      previewText: "WebM/MKV",
    };
  }

  return {
    classification: "UNKNOWN",
    signatureHex,
    previewText: rawText.slice(0, 40),
  };
}

/**
 * Validates a video file using file signature inspection and ffprobe stream verification.
 * Verifies that the file exists, has a valid video stream, duration > 0, and is not corrupted.
 */
export async function validateVideoFile(
  filePath: string,
  expectedConfig?: { aspectRatio?: string; durationSeconds?: number }
): Promise<MediaValidationResult> {
  if (!filePath || !fs.existsSync(filePath)) {
    return { isValid: false, classification: "UNKNOWN", error: "File tidak ditemukan di disk." };
  }

  const stat = fs.statSync(filePath);
  if (stat.size === 0) {
    return {
      isValid: false,
      classification: "EMPTY_FILE",
      sizeBytes: 0,
      error: "Berkas kosong (0 bytes).",
    };
  }

  // Magic bytes / signature inspection
  const sig = inspectFileSignature(filePath);

  if (sig.classification === "HTML_DOCUMENT") {
    return {
      isValid: false,
      classification: "HTML_DOCUMENT",
      sizeBytes: stat.size,
      fileSignature: sig.signatureHex,
      error: `Berkas bukan video melainkan dokumen HTML/Error (${stat.size} bytes). Server Google mengembalikan halaman error: "${sig.previewText}". Unduhan gagal atau akses ditolak.`,
    };
  }

  if (sig.classification === "JSON_RESPONSE") {
    return {
      isValid: false,
      classification: "JSON_RESPONSE",
      sizeBytes: stat.size,
      fileSignature: sig.signatureHex,
      error: `Berkas bukan video melainkan response JSON (${stat.size} bytes): "${sig.previewText}".`,
    };
  }

  return new Promise((resolve) => {
    const args = [
      "-v", "error",
      "-show_entries", "format=duration,size,bit_rate",
      "-show_streams",
      "-of", "json",
      filePath,
    ];

    execFile("ffprobe", args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        return resolve({
          isValid: false,
          classification: sig.classification,
          sizeBytes: stat.size,
          fileSignature: sig.signatureHex,
          error: `ffprobe gagal menganalisis media: ${stderr || err.message}`,
        });
      }

      try {
        const data = JSON.parse(stdout);
        const streams = data.streams || [];
        const videoStream = streams.find((s: any) => s.codec_type === "video");

        if (!videoStream) {
          return resolve({
            isValid: false,
            classification: sig.classification,
            sizeBytes: stat.size,
            fileSignature: sig.signatureHex,
            error: "Berkas tidak mengandung video stream yang valid.",
          });
        }

        const duration = parseFloat(data.format?.duration || videoStream.duration || "0");
        if (duration <= 0) {
          return resolve({
            isValid: false,
            classification: sig.classification,
            sizeBytes: stat.size,
            fileSignature: sig.signatureHex,
            error: "Durasi video tidak terdeteksi (0 detik).",
          });
        }

        const width = parseInt(videoStream.width, 10) || 0;
        const height = parseInt(videoStream.height, 10) || 0;

        let details = `Durasi: ${duration.toFixed(2)}s, Resolusi: ${width}x${height}, Codec: ${videoStream.codec_name}`;
        if (expectedConfig) {
          if (expectedConfig.aspectRatio) {
            details += ` (Target rasio: ${expectedConfig.aspectRatio})`;
          }
        }

        resolve({
          isValid: true,
          classification: "VIDEO_BINARY",
          duration,
          width,
          height,
          codec: videoStream.codec_name,
          sizeBytes: stat.size,
          fileSignature: sig.signatureHex,
          details,
        });
      } catch (parseErr: any) {
        resolve({
          isValid: false,
          classification: sig.classification,
          sizeBytes: stat.size,
          fileSignature: sig.signatureHex,
          error: `Gagal mem-parsing metadata ffprobe: ${parseErr.message}`,
        });
      }
    });
  });
}

/**
 * Validates an audio file using file signature inspection and ffprobe stream verification.
 * Verifies file existence, non-zero size, decodable audio stream, and duration.
 */
export async function validateAudioFile(
  filePath: string,
  expectedConfig?: { minDurationSeconds?: number; expectedCodec?: string }
): Promise<MediaValidationResult> {
  if (!filePath || !fs.existsSync(filePath)) {
    return { isValid: false, classification: "UNKNOWN", error: "File audio tidak ditemukan di disk." };
  }

  const stat = fs.statSync(filePath);
  if (stat.size === 0) {
    return {
      isValid: false,
      classification: "EMPTY_FILE",
      sizeBytes: 0,
      error: "Berkas audio kosong (0 bytes).",
    };
  }

  // Magic bytes / signature inspection
  const sig = inspectFileSignature(filePath);

  if (sig.classification === "HTML_DOCUMENT") {
    return {
      isValid: false,
      classification: "HTML_DOCUMENT",
      sizeBytes: stat.size,
      fileSignature: sig.signatureHex,
      error: `Berkas bukan audio melainkan dokumen HTML/Error (${stat.size} bytes). Server mengembalikan halaman error: "${sig.previewText}". Unduhan gagal atau akses ditolak.`,
    };
  }

  if (sig.classification === "JSON_RESPONSE") {
    return {
      isValid: false,
      classification: "JSON_RESPONSE",
      sizeBytes: stat.size,
      fileSignature: sig.signatureHex,
      error: `Berkas bukan audio melainkan response JSON (${stat.size} bytes): "${sig.previewText}".`,
    };
  }

  return new Promise((resolve) => {
    const args = [
      "-v", "error",
      "-show_entries", "format=duration,size,bit_rate",
      "-show_streams",
      "-of", "json",
      filePath,
    ];

    execFile("ffprobe", args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        return resolve({
          isValid: false,
          classification: sig.classification,
          sizeBytes: stat.size,
          fileSignature: sig.signatureHex,
          error: `ffprobe gagal menganalisis media audio: ${stderr || err.message}`,
        });
      }

      try {
        const data = JSON.parse(stdout);
        const streams = data.streams || [];
        const audioStream = streams.find((s: any) => s.codec_type === "audio");

        if (!audioStream) {
          return resolve({
            isValid: false,
            classification: sig.classification,
            sizeBytes: stat.size,
            fileSignature: sig.signatureHex,
            error: "Berkas tidak mengandung audio stream yang valid.",
          });
        }

        const duration = parseFloat(data.format?.duration || audioStream.duration || "0");
        if (duration <= 0) {
          return resolve({
            isValid: false,
            classification: sig.classification,
            sizeBytes: stat.size,
            fileSignature: sig.signatureHex,
            error: "Durasi audio tidak terdeteksi atau 0 detik.",
          });
        }

        if (expectedConfig?.minDurationSeconds && duration < expectedConfig.minDurationSeconds) {
          return resolve({
            isValid: false,
            classification: "UNKNOWN",
            duration,
            codec: audioStream.codec_name,
            sizeBytes: stat.size,
            error: `Durasi audio (${duration.toFixed(2)}s) kurang dari batas minimal (${expectedConfig.minDurationSeconds}s).`,
          });
        }

        const details = `Durasi: ${duration.toFixed(2)}s, Codec: ${audioStream.codec_name}, SampleRate: ${audioStream.sample_rate || "N/A"}Hz, Channels: ${audioStream.channels || "N/A"}`;

        resolve({
          isValid: true,
          classification: "UNKNOWN",
          duration,
          codec: audioStream.codec_name,
          sizeBytes: stat.size,
          fileSignature: sig.signatureHex,
          details,
        });
      } catch (parseErr: any) {
        resolve({
          isValid: false,
          classification: sig.classification,
          sizeBytes: stat.size,
          fileSignature: sig.signatureHex,
          error: `Gagal mem-parsing metadata audio ffprobe: ${parseErr.message}`,
        });
      }
    });
  });
}
