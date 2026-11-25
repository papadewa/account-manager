/**
 * Shot prompt composition shared by the canvas, the Auto-Pilot orchestrator and
 * the workflow executors.
 *
 * The canvas links a Character card to a Shot with a `char-<id> -> shot-<id>`
 * edge. Before this module the link was decoration: the renderer's imageRef was
 * never sent to Google Flow and the character description was compiled into a
 * script node that `executeShot` ignored, so every render used the raw
 * `visualPrompt` only.
 *
 * Every submission path must compose the prompt here so the graph the user sees
 * is the graph that runs. Characters are resolved from both the persisted
 * `shot.characters` assignment and the canvas edges, de-duplicated, and emitted
 * in project character order for deterministic prompts.
 */

import { dialogueOnly } from "./narration.js";

export interface PromptCharacter {
  id: string;
  name?: string;
  description?: string;
  imageRef?: string;
}

export interface PromptShot {
  id: string;
  visualPrompt?: string;
  characters?: string[];
  referenceImage?: string;
  /** Additional references already attached to the shot (e.g. a prop card). */
  referenceImages?: string[];
  /** Explicit dialogue spoken in the shot, written into the prompt so Veo
   *  lip-syncs exactly these words. Only dialogue reaches the prompt. */
  dialogue?: string;
  /** Narrator voiceover for the timeline. It is dubbed separately, so it never
   *  reaches the video prompt: doing so made the actor narrate as well. */
  narration?: string;
  /** Optional note that accompanies a reference image attached to the shot. */
  referenceNote?: string;
}

/**
 * Extra canvas cards (text direction, image/video reference) that can be wired
 * into a shot. Media files (imageRef / mediaUrl) can be attached as reference
 * images for Google Flow generation.
 */
export interface PromptCanvasNode {
  id: string;
  kind: "text" | "image" | "property" | "video" | string;
  label?: string;
  text?: string;
  mediaUrl?: string;
}

export interface PromptEdge {
  source?: string | null;
  target?: string | null;
}

export interface ComposedShotPrompt {
  /** Prompt actually submitted to the provider. */
  prompt: string;
  /** The user's visual prompt without the character block. */
  basePrompt: string;
  /** Character ids that contributed to this prompt. */
  characterIds: string[];
  characterNames: string[];
  /** Reference image (character imageRef or shot reference image). */
  referenceImage?: string;
  /**
   * Every reference the graph wires into this shot, ordered: shot reference,
   * image/property cards, then connected characters. Flow accepts several chips
   * in one prompt column, so a shot can carry its character plus a prop or
   * location reference instead of silently dropping all but the first.
   */
  referenceImages?: string[];
  /** Version of the prompt policy that produced this text. */
  promptVersion: number;
}

/**
 * Bump when a prompt policy changes (character block, anti-BGM line, style
 * formatting). Jobs persist this so a retry can be compared with the prompt the
 * user saw when they submitted it.
 */
export const SHOT_PROMPT_VERSION = 2;

/** Flow renders one chip per reference; keep the prompt bar readable. */
export const MAX_SHOT_REFERENCES = 3;

const CHARACTER_HEADER = "Konsistensi karakter (pertahankan di setiap shot):";

/**
 * Flow Music owns the soundtrack. The video model must not invent its own BGM,
 * otherwise the exported master mixes two competing scores. This line is added
 * to every provider prompt, including shots without characters or references.
 */
export const NO_BGM_PROMPT_DIRECTION =
  "Audio (wajib): jangan membuat, menambahkan, atau menyertakan musik latar (BGM), lagu, atau skor musik apa pun. BGM diisi terpisah oleh Flow Music; hasil video hanya memuat dialog dan ambience diegetik yang melekat pada aksi.";

/**
 * Last line of defence for every provider submission: even a prompt built
 * outside the composer (a manual retry, a queued job from an older build) gets
 * the anti-BGM direction exactly once.
 */
export function withNoBgmDirection(prompt: string): string {
  const text = String(prompt || "").trim();
  if (text.includes(NO_BGM_PROMPT_DIRECTION)) return text;
  return text ? `${text}\n\n${NO_BGM_PROMPT_DIRECTION}` : NO_BGM_PROMPT_DIRECTION;
}

/**
 * The canvas seeds a new Character card with this copy. It is an input hint,
 * not a description, so it must never reach a provider prompt. Projects saved
 * before this guard may still carry the literal text.
 */
export const PLACEHOLDER_CHARACTER_DESCRIPTION = "Deskripsi ciri visual...";

const DEFAULT_CHARACTER_NAME = /^karakter\s+\d+$/i;

export function shotCanvasNodeId(shotId: string): string {
  return `shot-${shotId}`;
}

export function characterCanvasNodeId(characterId: string): string {
  return `char-${characterId}`;
}

/**
 * Character ids attached to a shot, from the shot's own assignment and from the
 * Character → Shot canvas edges the user drew.
 */
export function resolveShotCharacterIds(params: {
  shot: PromptShot;
  edges?: PromptEdge[] | null;
}): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const push = (raw: unknown) => {
    const id = String(raw || "").trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };

  for (const characterId of params.shot?.characters || []) push(characterId);

  const target = shotCanvasNodeId(String(params.shot?.id || ""));
  for (const edge of params.edges || []) {
    if (!edge || edge.target !== target) continue;
    const source = String(edge.source || "");
    if (!source.startsWith("char-")) continue;
    push(source.slice("char-".length));
  }

  return ids;
}

function normalizeCharacterDescription(value?: string): string {
  const text = String(value || "").trim();
  if (!text) return "";
  const comparable = text.replace(/\s+/g, " ").replace(/\.+$/, "").toLowerCase();
  if (comparable === PLACEHOLDER_CHARACTER_DESCRIPTION.replace(/\.+$/, "").toLowerCase()) {
    return "";
  }
  return text;
}

function characterLine(character: PromptCharacter): string {
  const name = String(character.name || "").trim();
  const description = normalizeCharacterDescription(character.description);
  // An untouched Character card (default name + seeded hint) contributes
  // nothing to the prompt instead of injecting placeholder noise.
  if (!description && DEFAULT_CHARACTER_NAME.test(name)) return "";
  if (name && description) return `${name}: ${description}`;
  if (description) return description;
  return name;
}

/**
 * Appends the connected characters' visual descriptions to the shot prompt.
 * Returns the untouched base prompt when no character carries any text.
 */
export function composeShotPrompt(params: {
  shot: PromptShot;
  characters?: PromptCharacter[] | null;
  edges?: PromptEdge[] | null;
  canvasNodes?: PromptCanvasNode[] | null;
  /** Project-wide visual style applied to every generated shot. */
  style?: string;
}): ComposedShotPrompt {
  const basePrompt = String(params.shot?.visualPrompt || "").trim();
  const styleBlock = String(params.style || "").trim();
  const allCharacters = Array.isArray(params.characters) ? params.characters : [];
  const connectedIds = new Set(
    resolveShotCharacterIds({ shot: params.shot, edges: params.edges })
  );

  // Project order keeps prompts stable across re-renders and recompiles.
  // Characters that produce no text (empty or still the seeded input hint) do
  // not count as contributors.
  const used = allCharacters
    .filter((character) => character && connectedIds.has(String(character.id || "").trim()))
    .map((character) => ({ character, line: characterLine(character) }))
    .filter((entry) => entry.line.length > 0);
  const lines = used.map((entry) => entry.line);

  const characterIds = used.map((entry) => String(entry.character.id || "").trim());
  const characterNames = used.map((entry) => String(entry.character.name || "").trim());

  // Extra canvas cards wired to this shot. The graph is authoritative here too:
  // an unwired card contributes nothing.
  const shotNode = shotCanvasNodeId(String(params.shot?.id || ""));
  const wiredNodeIds = new Set(
    (params.edges || [])
      .filter((edge) => edge && edge.target === shotNode && edge.source)
      .map((edge) => String(edge.source))
  );
  const connectedNodes = (Array.isArray(params.canvasNodes) ? params.canvasNodes : []).filter(
    (node) => node && wiredNodeIds.has(String(node.id || ""))
  );

  // Dialogue is part of the video prompt, not only of the TTS track. Veo
  // renders the spoken line with matching lip movement only when the exact
  // words reach the prompt — but only dialogue, never the narration, which the
  // timeline dubs with the narrator voice.
  const spokenLine = dialogueOnly(params.shot?.dialogue);

  // Reference images are attached to Flow's prompt bar as chips, but a chip
  // alone is a weak hint: the text must name the same object and forbid
  // redesigning it, otherwise Veo reinvents the face or the prop. The order
  // below is exactly the chip order used by every submission path, so
  // "Referensi 1/2/…" in the prompt matches what the user sees in Flow.
  const referenceEntries: Array<{
    source: string;
    role: "shot" | "character" | "property" | "image";
    label?: string;
  }> = [];
  const pushReferenceEntry = (entry: {
    source?: unknown;
    role: "shot" | "character" | "property" | "image";
    label?: string;
  }) => {
    const source = typeof entry.source === "string" ? entry.source.trim() : "";
    if (!source) return;
    if (referenceEntries.some((item) => item.source === source)) return;
    if (referenceEntries.length >= MAX_SHOT_REFERENCES) return;
    referenceEntries.push({ source, role: entry.role, label: entry.label });
  };

  // Same precedence as before: the shot's own reference, then media cards, then
  // the characters wired to the shot.
  pushReferenceEntry({ source: params.shot?.referenceImage, role: "shot" });
  for (const value of params.shot?.referenceImages || []) {
    pushReferenceEntry({ source: value, role: "shot" });
  }
  for (const node of connectedNodes) {
    if (node.kind !== "image" && node.kind !== "property") continue;
    pushReferenceEntry({
      source: node.mediaUrl,
      role: node.kind === "property" ? "property" : "image",
      label: String(node.label || "").trim(),
    });
  }
  for (const character of allCharacters) {
    if (!character || !connectedIds.has(String(character.id || "").trim())) continue;
    pushReferenceEntry({
      source: character.imageRef,
      role: "character",
      label: String(character.name || "").trim(),
    });
  }
  const referenceImages = referenceEntries.map((entry) => entry.source);
  const referenceImage = referenceImages[0];

  const visualReferences: string[] = [];
  const referenceNote = String(params.shot?.referenceNote || "").trim();
  if (referenceNote) visualReferences.push(`Acuan shot: ${referenceNote}`);
  for (const node of connectedNodes) {
    if (node.kind !== "image" && node.kind !== "property" && node.kind !== "video") continue;
    const text = normalizeCharacterDescription(node.text);
    const kindLabel =
      node.kind === "property" ? "properti" : node.kind === "image" ? "gambar" : "video";
    const label =
      String(node.label || "").trim() ||
      (node.kind === "property" ? "Properti" : node.kind === "image" ? "Gambar" : "Video");
    // Media without a description carries no text: the chip is described in the
    // reference-consistency block instead of a vague "follow the image" line.
    if (text) visualReferences.push(`${label} (${kindLabel}): ${text}`);
  }

  const directions = connectedNodes
    .filter((node) => node.kind === "text")
    .map((node) => String(node.text || "").trim())
    .filter((text) => text.length > 0)
    .map((text) => text.replace(/\s*\n\s*/g, " "));

  const blocks: string[] = [];
  if (styleBlock) {
    blocks.push(`Gaya visual konsisten (terapkan di semua shot): ${styleBlock}`);
  }
  if (referenceEntries.length > 0) {
    const rules = referenceEntries.map((entry, index) => {
      const label = String(entry.label || "").trim();
      const named = label ? ` "${label}"` : "";
      if (entry.role === "character") {
        return `Referensi ${index + 1} — gambar karakter${named}: wajah, rambut, warna kulit, bentuk tubuh, dan pakaian wajib sama persis dengan gambar referensi; jangan mendesain ulang, mengganti, atau mengubah usia karakter.`;
      }
      if (entry.role === "property") {
        return `Referensi ${index + 1} — gambar properti${named}: bentuk, warna, bahan, ukuran, dan detail wajib sama persis dengan gambar referensi; jangan mengganti, menambah, atau mengubah bentuknya.`;
      }
      if (entry.role === "image") {
        return `Referensi ${index + 1} — gambar${named}: setiap subjek dan objek di dalamnya tampil sama persis dengan gambar referensi, tanpa menambah atau mengganti elemen.`;
      }
      return `Referensi ${index + 1} — gambar acuan shot: komposisi, subjek, dan properti mengikuti gambar referensi, dan objeknya tampil sama persis.`;
    });
    blocks.push(
      `Konsistensi dengan gambar referensi (wajib):\n${rules
        .map((rule) => `- ${rule}`)
        .join("\n")}\nGambar referensi adalah acuan utama tampilan objek; deskripsi teks hanya melengkapi detail yang tidak terlihat dan tidak boleh mengubah tampilannya.`
    );
  }
  if (lines.length > 0) {
    blocks.push(`${CHARACTER_HEADER}\n${lines.map((line) => `- ${line}`).join("\n")}`);
  }
  if (spokenLine) {
    const speakers =
      characterNames.length > 0 ? ` oleh ${characterNames.join(" dan ")}` : "";
    // A quoted line already carries its own quotes; wrapping it again nests
    // them and hides which words are the exact line.
    const spoken = /["“«]/.test(spokenLine) ? spokenLine : `"${spokenLine}"`;
    blocks.push(
      `Dialog yang diucapkan${speakers} (gerak bibir sinkron, ucapkan persis teks berikut tanpa menampilkan teks di layar):\n${spoken}`
    );
  }
  if (visualReferences.length > 0) {
    blocks.push(`Referensi visual:\n${visualReferences.map((line) => `- ${line}`).join("\n")}`);
  }
  if (directions.length > 0) {
    blocks.push(`Arahan tambahan:\n${directions.map((line) => `- ${line}`).join("\n")}`);
  }
  blocks.push(NO_BGM_PROMPT_DIRECTION);

  const header = [basePrompt, styleBlock ? `Gaya visual konsisten (terapkan di semua shot): ${styleBlock}` : ""]
    .filter(Boolean)
    .join("\n\n");
  const trailingBlocks = blocks.filter((block) => !block.startsWith("Gaya visual konsisten"));

  if (!header && trailingBlocks.length === 0) {
    return {
      prompt: basePrompt,
      basePrompt,
      characterIds,
      characterNames,
      referenceImage,
      referenceImages,
      promptVersion: SHOT_PROMPT_VERSION,
    };
  }

  return {
    prompt: [header, ...trailingBlocks].filter(Boolean).join("\n\n"),
    basePrompt,
    characterIds,
    characterNames,
    referenceImage,
    referenceImages,
    promptVersion: SHOT_PROMPT_VERSION,
  };
}
