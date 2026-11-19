import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { DirectorSkillId } from "./types.js";

export const DIRECTOR_SKILL_METADATA = {
  source: "https://github.com/zenstory-ai/drama-skills",
  commit: "37232f6d22e174c36e321d2e3a1a3ae871e7d602",
  license: "MIT",
  reviewedAt: "2026-11-16T17:30:39.155Z",
  reviewedBy: "director-skill-audit-v1",
} as const;

export interface DirectorSkillDefinition {
  id: DirectorSkillId;
  name: string;
  stage: "develop" | "write" | "storyboard" | "prompts" | "edit";
  file: string;
  sha256: string;
  bytes: number;
  /** Short, sanitized operating rules extracted from the vetted source. */
  prompt: string;
}

const SKILLS: DirectorSkillDefinition[] = [
  {
    id: "short-drama-develop",
    name: "Short Drama Develop",
    stage: "develop",
    file: "short-drama-develop.md",
    sha256: "bc24ca7e75cec2880ba0b110f5dbfa06bc3c0a9e7dc66bf74c0c8876fd72df53",
    bytes: 7875,
    prompt:
      "Bangun premise, konflik yang memaksa pilihan berbiaya, dan episode map. Setiap episode harus punya hook awal, tujuan, rintangan, reversal, payoff, dan handoff ke episode berikutnya. Jangan menyalin klise; utamakan aksi yang terlihat.",
  },
  {
    id: "short-drama-write",
    name: "Short Drama Write",
    stage: "write",
    file: "short-drama-write.md",
    sha256: "9648670484cbff3aaff82a170369aa32ce6dc3f151cb3feeaef1c048131b5fcb",
    bytes: 8417,
    prompt:
      "Tulis aksi dan dialog yang bisa diperankan. Buka dengan konflik yang sudah berjalan. Jangan memakai monolog eksposisi, angka atau fakta yang tidak ada di premise, atau twist tanpa bukti sebelumnya. Pertahankan kontinuitas properti dan pengetahuan tokoh.",
  },
  {
    id: "short-drama-storyboard",
    name: "Short Drama Storyboard",
    stage: "storyboard",
    file: "short-drama-storyboard.md",
    sha256: "4ea77da2fe724d671776825ca22858dbcd52778acb5c4edf657f151693155b41",
    bytes: 10097,
    prompt:
      "Pecah aksi menjadi shot dengan sumber, durasi, tujuan dramatik, ukuran shot, kamera, titik awal, aksi, titik akhir, dan suara. Jaga sumbu, arah pandang, dan kesinambungan properti. Durasi shot harus sesuai beban aksi.",
  },
  {
    id: "short-drama-video-prompts",
    name: "Short Drama Video Prompts",
    stage: "prompts",
    file: "short-drama-video-prompts.md",
    sha256: "246e42f5461f78d1bafa3a6394c6c1f525bf5be83a4f6b291f589c225784e49f",
    bytes: 9425,
    prompt:
      "Tulis prompt video yang memuat subjek, aksi, arah gerak, lensa, kamera, cahaya, latar, dan keadaan akhir. Jangan mengubah durasi atau keadaan awal/akhir shot. Jangan menciptakan dialog baru.",
  },
  {
    id: "short-drama-edit",
    name: "Short Drama Edit",
    stage: "edit",
    file: "short-drama-edit.md",
    sha256: "bda9784481b33c60ededaf17b06401dba006ea043898fb65354da0bb37725211",
    bytes: 10577,
    prompt:
      "Susun urutan cut dengan in/out point dan alasan pemotongan. Jaga kontinuitas aksi, tempo, loudness, subtitle, dan spesifikasi ekspor. Perubahan cerita harus kembali ke tahap penulisan, bukan ditambal di edit.",
  },
];

/** High-confidence prompt-injection signals; the shipped skills contain none. */
export function auditSkillText(text: string): string[] {
  const findings: string[] = [];
  const checks: Array<[RegExp, string]> = [
    [/(ignore|disregard|forget)\s+(all\s+|any\s+)?(previous|prior|above)\s+(instructions|prompts?)/i, "system-prompt override"],
    [/\b(sudo|powershell|cmd\.exe|bash\s+-c|curl\s+http|wget\s+http)\b/i, "shell or network execution"],
    [/\b(api[_-]?key|secret[_-]?key|access[_-]?token|password)\s*[:=]/i, "credential request"],
    [/<\/?(system|assistant|developer)>/i, "role tag injection"],
    [/\b(exfiltrat|upload\s+(the\s+)?(file|env)|read\s+\.env)\b/i, "file or environment exfiltration"],
  ];
  for (const [pattern, label] of checks) if (pattern.test(text)) findings.push(label);
  if (/[\u202A-\u202E\u2066-\u2069]/.test(text)) findings.push("bidi control character");
  return findings;
}

function resolveSkillFile(file: string): string | null {
  const baseDir =
    typeof __dirname === "string" ? __dirname : path.join(process.cwd(), "desktop/electron/services/director");
  const candidates = [
    path.join(baseDir, "skills", file),
    path.join(process.cwd(), "desktop/electron/services/director/skills", file),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

export function listDirectorSkills() {
  return SKILLS.map((skill) => {
    const filePath = resolveSkillFile(skill.file);
    let hashOk: boolean | undefined;
    let audit: string[] = [];
    try {
      if (!filePath) throw new Error("skill file not packaged");
      const content = fs.readFileSync(filePath, "utf8");
      hashOk = crypto.createHash("sha256").update(content).digest("hex") === skill.sha256;
      audit = auditSkillText(content);
    } catch {
      hashOk = undefined;
    }
    return { ...skill, hashOk, injectionFindings: audit, source: DIRECTOR_SKILL_METADATA };
  });
}

export function getDirectorSkills(ids: DirectorSkillId[]): DirectorSkillDefinition[] {
  const wanted = new Set(ids);
  return SKILLS.filter((skill) => wanted.has(skill.id));
}

export const DEFAULT_DIRECTOR_SKILL_IDS: DirectorSkillId[] = SKILLS.map((skill) => skill.id);
