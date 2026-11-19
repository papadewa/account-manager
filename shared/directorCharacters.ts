/**
 * Director concepts are free text, so the same person can reach the Character
 * Bible under several spellings ("Satrio", "satrio ", or a typo like "Satio")
 * and role labels such as "Saksi" can leak into scene character lists. This
 * module is the single place that decides what counts as a character name, so
 * the Director UI, the episode bridge and the local Director agent all agree.
 */

export interface NamedCharacter {
  id?: string;
  name: string;
  role?: string;
  visualAnchor?: string;
  wardrobe?: string;
  personality?: string;
  portraitUrl?: string;
  voiceBinding?: string;
}

const ROLE_LABELS = new Set([
  "protagonis",
  "antagonis",
  "antagonis / penantang",
  "antagonis/penantang",
  "penantang",
  "pendukung",
  "saksi",
  "saksi / pengamat",
  "saksi / pendukung",
  "saksi / pemicu konflik",
  "saksi kunci",
  "saksi / pihak ketiga",
  "pasangan / kepentingan",
  "pewaris / konglomerat",
  "tokoh",
  "tokoh utama",
  "karakter",
  "karakter utama",
  "pemain",
  "narrator",
  "narator",
  "voice over",
  "voiceover",
]);

const INVISIBLE_CHARS = /[\u200B-\u200F\u2060\uFEFF\u00AD]/g;

/** Canonical spelling used for display: NFKC, no zero-width chars, single spaces. */
export function normalizeCharacterName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .normalize("NFKC")
    .replace(INVISIBLE_CHARS, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—•*"'“”]+/, "")
    .replace(/[\s.,;:!?"'“”]+$/, "")
    .trim()
    .slice(0, 80);
}

/** Comparison key: case-insensitive canonical spelling. */
export function characterNameKey(raw: unknown): string {
  return normalizeCharacterName(raw).toLowerCase();
}

/** True for empty names and for role labels that must never become characters. */
export function isRoleLabelName(raw: unknown): boolean {
  const key = characterNameKey(raw);
  if (!key) return true;
  if (ROLE_LABELS.has(key)) return true;
  return /^(tokoh|karakter|pemain|saksi)\b/.test(key);
}

function isOneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (longer.length - shorter.length > 1) return false;
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) index += 1;
  if (shorter.length === longer.length) {
    if (shorter.slice(index + 1) === longer.slice(index + 1)) return true;
    // adjacent transposition ("Satior" vs "Satrio")
    return (
      shorter[index] === longer[index + 1] &&
      shorter[index + 1] === longer[index] &&
      shorter.slice(index + 2) === longer.slice(index + 2)
    );
  }
  return shorter.slice(index) === longer.slice(index + 1);
}

/**
 * Same person under different spellings. Short names need an exact match so
 * genuinely different characters (Arga/Argo) are never merged.
 */
export function isSameCharacterName(a: unknown, b: unknown): boolean {
  const keyA = characterNameKey(a);
  const keyB = characterNameKey(b);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;
  const shortest = Math.min(keyA.length, keyB.length);
  return shortest >= 5 && isOneEditApart(keyA, keyB);
}

/** Drops role labels/duplicates and keeps the first spelling of each character. */
export function dedupeCharacterNames(names: readonly unknown[]): string[] {
  const result: string[] = [];
  for (const raw of names) {
    const name = normalizeCharacterName(raw);
    if (!name || isRoleLabelName(name)) continue;
    if (result.some((known) => isSameCharacterName(known, name))) continue;
    result.push(name);
  }
  return result;
}

function richerText(a?: string, b?: string): string {
  const first = (a || "").trim();
  const second = (b || "").trim();
  return second.length > first.length ? second : first;
}

/**
 * Merges duplicate Character Bible entries into one card. The longest spelling
 * wins ("Satrio" over the typo "Satio") and the richest profile fields are kept.
 */
export function dedupeCharacterRecords<T extends NamedCharacter>(characters: readonly T[]): T[] {
  const result: T[] = [];
  for (const raw of characters) {
    if (!raw || typeof raw.name !== "string") continue;
    const name = normalizeCharacterName(raw.name);
    if (!name || isRoleLabelName(name)) continue;
    const index = result.findIndex((existing) => isSameCharacterName(existing.name, name));
    if (index < 0) {
      result.push({ ...raw, name });
      continue;
    }
    const existing = result[index];
    const canonical = name.length > existing.name.length ? name : existing.name;
    // Profile text written for the dropped spelling must follow the kept one
    // ("Satio, usia 26-30..." -> "Satrio, usia 26-30...").
    const rename = (text?: string) => {
      if (!text) return text;
      let next = text;
      for (const variant of [existing.name, name]) {
        if (variant && variant !== canonical) next = next.split(variant).join(canonical);
      }
      return next;
    };
    result[index] = {
      ...existing,
      name: canonical,
      role: existing.role?.trim() ? existing.role : raw.role,
      visualAnchor: rename(richerText(existing.visualAnchor, raw.visualAnchor)),
      wardrobe: rename(richerText(existing.wardrobe, raw.wardrobe)),
      personality: rename(richerText(existing.personality, raw.personality)),
      portraitUrl: existing.portraitUrl || raw.portraitUrl,
      voiceBinding: existing.voiceBinding || raw.voiceBinding,
    };
  }
  return result;
}
