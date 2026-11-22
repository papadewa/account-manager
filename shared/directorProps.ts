/**
 * Props are objects the characters handle (a ring, a contract, a car). The
 * Director stores them once in a bible and each shot points at them, so the
 * bridge can wire a Properti card into Flow Canvas instead of describing the
 * object differently in every prompt.
 */
export interface NamedProp {
  id?: string;
  name: string;
  description?: string;
  referenceImage?: string;
}

export function normalizePropName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—•*"'“”]+/, "")
    .replace(/[\s.,;:!?"'“”]+$/, "")
    .trim()
    .slice(0, 80);
}

export function propNameKey(raw: unknown): string {
  return normalizePropName(raw).toLowerCase();
}

/** Drops empty/duplicate prop entries, keeping the first spelling. */
export function dedupePropRecords<T extends NamedProp>(props: readonly T[]): T[] {
  const result: T[] = [];
  for (const raw of props) {
    if (!raw || typeof raw.name !== "string") continue;
    const name = normalizePropName(raw.name);
    const key = name.toLowerCase();
    if (!name || result.some((known) => propNameKey(known.name) === key)) continue;
    result.push({ ...raw, name });
  }
  return result;
}

/** Whole-word-ish match so "cincin" does not match inside another word. */
function mentions(text: string, name: string): boolean {
  const needle = name.toLowerCase();
  if (!needle) return false;
  let index = text.indexOf(needle);
  while (index >= 0) {
    const before = text[index - 1];
    const after = text[index + needle.length];
    if ((!before || !/[a-z0-9]/.test(before)) && (!after || !/[a-z0-9]/.test(after))) {
      return true;
    }
    index = text.indexOf(needle, index + 1);
  }
  return false;
}

/**
 * Props assigned to one shot: explicit tags first, then props whose name is
 * mentioned in the shot's action, prompt, or narration. Generic one-letter
 * names are ignored so a stray "a" cannot tag every shot.
 */
export function propsForScene<T extends NamedProp>(
  props: readonly T[],
  scene: { props?: string[]; action?: string; visualPrompt?: string; narration?: string },
  bible: readonly T[] = props
): T[] {
  const tagged = (scene.props || [])
    .map((name) => bible.find((prop) => propNameKey(prop.name) === propNameKey(name)))
    .filter((prop): prop is T => Boolean(prop));
  // An explicit tag list (even an empty one) is the shot's own decision,
  // including "remove this prop", so detection only fills shots the user has
  // not curated yet.
  if (Array.isArray(scene.props)) {
    return tagged.filter(
      (prop, index) =>
        tagged.findIndex((other) => propNameKey(other.name) === propNameKey(prop.name)) === index
    );
  }
  const text = [scene.action, scene.visualPrompt, scene.narration]
    .filter(Boolean)
    .join(" \n ")
    .toLowerCase();
  const detected = text
    ? props.filter((prop) => normalizePropName(prop.name).length >= 3 && mentions(text, prop.name))
    : [];
  const result: T[] = [];
  for (const prop of detected) {
    if (result.some((known) => propNameKey(known.name) === propNameKey(prop.name))) continue;
    result.push(prop);
  }
  return result;
}
