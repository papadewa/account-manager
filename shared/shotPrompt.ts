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

export interface PromptCharacter {
  id: string;
  name?: string;
  description?: string;
}

export interface PromptShot {
  id: string;
  visualPrompt?: string;
  characters?: string[];
  /** Optional note that accompanies a reference image attached to the shot. */
  referenceNote?: string;
}

/**
 * Extra canvas cards (text direction, image/video reference) that can be wired
 * into a shot. Only their text reaches the provider; media files themselves are
 * not uploadable to Flow yet.
 */
export interface PromptCanvasNode {
  id: string;
  kind: "text" | "image" | "video" | string;
  label?: string;
  text?: string;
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
}

const CHARACTER_HEADER = "Konsistensi karakter (pertahankan di setiap shot):";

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

  const visualReferences: string[] = [];
  const referenceNote = String(params.shot?.referenceNote || "").trim();
  if (referenceNote) visualReferences.push(`Acuan shot: ${referenceNote}`);
  for (const node of connectedNodes) {
    if (node.kind !== "image" && node.kind !== "video") continue;
    const text = normalizeCharacterDescription(node.text);
    if (!text) continue;
    const label = String(node.label || "").trim() || (node.kind === "image" ? "Gambar" : "Video");
    visualReferences.push(`${label} (${node.kind === "image" ? "gambar" : "video"}): ${text}`);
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
  if (lines.length > 0) {
    blocks.push(`${CHARACTER_HEADER}\n${lines.map((line) => `- ${line}`).join("\n")}`);
  }
  if (visualReferences.length > 0) {
    blocks.push(`Referensi visual:\n${visualReferences.map((line) => `- ${line}`).join("\n")}`);
  }
  if (directions.length > 0) {
    blocks.push(`Arahan tambahan:\n${directions.map((line) => `- ${line}`).join("\n")}`);
  }

  const header = [basePrompt, styleBlock ? `Gaya visual konsisten (terapkan di semua shot): ${styleBlock}` : ""]
    .filter(Boolean)
    .join("\n\n");
  const trailingBlocks = blocks.filter((block) => !block.startsWith("Gaya visual konsisten"));

  if (!header && trailingBlocks.length === 0) {
    return { prompt: basePrompt, basePrompt, characterIds, characterNames };
  }

  return {
    prompt: [header, ...trailingBlocks].filter(Boolean).join("\n\n"),
    basePrompt,
    characterIds,
    characterNames,
  };
}
