/**
 * Creative Studio only renders narrator voiceover. Character dialogue already
 * comes with its own audio from the video generator, so any spoken line quoted
 * in a script must never reach Studio TTS.
 *
 * Strips speaker tags (`MAYA: "..."`) and quoted speech, then returns the
 * remaining narration. An all-dialogue text returns an empty string, which the
 * callers treat as "no voiceover for this shot".
 */
export function narrationOnly(value: unknown, max = 1000): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/(?:^|\n)\s*[A-Z][A-Za-z0-9_. ]{1,20}\s*[:：]\s*/g, "\n")
    .replace(/"[^"]*"/g, " ")
    .replace(/[“”«»][^“”«»]*[“”«»]/g, " ")
    // An unbalanced quote means a spoken line was cut mid-way (sentence
    // splitters break on "! / ?"). Everything from it on is dialogue.
    .replace(/["“”«»][\s\S]*$/, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—,:;]+/, "")
    .slice(0, max)
    .trim();
}

/**
 * The opposite of `narrationOnly`: returns only the spoken lines of a script.
 *
 * Google Flow renders what the prompt tells the actor to say, so the video
 * prompt may carry explicit dialogue (`MAYA: "Jangan pergi."` or the screenplay
 * shorthand `Maya: Jangan pergi.`) but never narration prose — the narrator is
 * dubbed on the timeline, and repeating the line in the prompt makes the actor
 * speak the narrator's words as dialogue too. Text with no speaker or quote has
 * no dialogue, so it returns an empty string.
 */
export function dialogueOnly(value: unknown, max = 1000): string {
  if (typeof value !== "string") return "";
  const lines: string[] = [];

  // One speaker per line, the way the screenplay format is written.
  for (const rawLine of value.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const speaker = line.match(/^([A-Z][A-Za-z0-9_. ]{1,20})\s*[:：]\s*(.*)$/);
    const name = speaker ? speaker[1].trim() : "";
    const body = speaker ? speaker[2].trim() : line;

    const spoken: string[] = [];
    const quoted = /["“«]([^"“”«»]+)["”»]/g;
    let match: RegExpExecArray | null;
    while ((match = quoted.exec(body)) !== null) {
      const text = match[1].replace(/\s+/g, " ").trim();
      if (text) spoken.push(text);
    }
    // A sentence splitter may cut a quote in half; its text was still spoken.
    const remainder = body.replace(/["“«][^"“”«»]*["”»]/g, " ");
    const strayQuote = remainder.search(/["“«]/);
    if (strayQuote >= 0) {
      const tail = remainder
        .slice(strayQuote + 1)
        .replace(/["“”«»]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (tail) spoken.push(tail);
    }

    if (spoken.length > 0) {
      for (const text of spoken) lines.push(name ? `${name}: "${text}"` : `"${text}"`);
    } else if (name && body) {
      // Screenplay shorthand: a speaker tag without quotation marks.
      lines.push(`${name}: ${body.replace(/\s+/g, " ")}`);
    }
  }

  return lines.join("\n").slice(0, max).trim();
}

/** Narration pace shared by Studio, Auto-Pilot and the Flow Canvas estimate. */
export const NARRATION_WORDS_PER_SECOND = 2.5;

export interface NarrationStylePreset {
  id: string;
  label: string;
  description: string;
  /** Told to the LLM so its narration follows the same voice as the local engine. */
  instruction: string;
  openers: string[];
  connectors: string[];
  closers: string[];
}

/**
 * {beat} is replaced with the story beat of that shot. Sentences are short on
 * purpose: they must fit the shot duration at NARRATION_WORDS_PER_SECOND.
 */
export const NARRATION_STYLES: NarrationStylePreset[] = [
  {
    id: "sinematik",
    label: "Sinematik",
    description: "Narasi orang ketiga yang mengalir, kalimat pendek, membangun ketegangan.",
    instruction:
      "narasi orang ketiga yang mengalir dan sinematik, kalimat pendek, membangun ketegangan, tidak menyalin premis kata per kata",
    openers: [
      "Semuanya bermula dari satu hal: {beat}.",
      "Ada satu peristiwa yang mengubah arah cerita: {beat}.",
      "Kita mulai dari sini — {beat}.",
    ],
    connectors: [
      "Lalu — {beat}.",
      "Setelah itu — {beat}.",
      "Namun cerita belum selesai: {beat}.",
      "Tapi ada yang berubah: {beat}.",
    ],
    closers: [
      "Dan di sinilah babak ini berhenti: {beat}.",
      "Sampai akhirnya, {beat}.",
      "Semua mengarah ke satu titik: {beat}.",
    ],
  },
  {
    id: "dokumenter",
    label: "Dokumenter",
    description: "Tenang dan faktual seperti catatan lapangan, tanpa drama berlebihan.",
    instruction:
      "narasi dokumenter yang tenang dan faktual, kalimat lugas, tanpa hiperbola",
    openers: [
      "Catatan lapangan: {beat}.",
      "Yang terjadi adalah ini: {beat}.",
      "Semua dimulai dari sebuah catatan: {beat}.",
    ],
    connectors: ["Kemudian — {beat}.", "Selanjutnya — {beat}.", "Sementara itu — {beat}."],
    closers: ["Rekaman berhenti di sini: {beat}.", "Sampai di situ, {beat}.", "Begitulah kejadiannya: {beat}."],
  },
  {
    id: "dongeng",
    label: "Dongeng",
    description: "Hangat dan bercerita, seperti membacakan kisah sebelum tidur.",
    instruction:
      "narasi dongeng yang hangat dan bercerita, kalimat sederhana, terasa seperti dibacakan",
    openers: ["Alkisah, {beat}.", "Pada suatu ketika, {beat}.", "Dahulu kala, {beat}."],
    connectors: ["Kemudian — {beat}.", "Tanpa diduga — {beat}.", "Hari berganti — {beat}."],
    closers: ["Dan begitulah, {beat}.", "Hingga akhirnya, {beat}.", "Di situlah kisah ini berhenti: {beat}."],
  },
  {
    id: "suspense",
    label: "Suspense",
    description: "Bisikan tegang: setiap shot ditutup dengan tanda bahaya.",
    instruction:
      "narasi suspense yang menegangkan, kalimat pendek dan menggantung, memberi kesan ada bahaya",
    openers: [
      "Semua terlihat tenang — sampai {beat}.",
      "Tidak ada yang menyangka: {beat}.",
      "Seharusnya hari itu biasa. Lalu {beat}.",
    ],
    connectors: ["Namun — {beat}.", "Lalu semuanya berubah: {beat}.", "Ada yang tidak beres: {beat}."],
    closers: [
      "Dan di detik terakhir, {beat}.",
      "Tepat sebelum semuanya berakhir, {beat}.",
      "Yang tersisa hanya satu pertanyaan: {beat}.",
    ],
  },
  {
    id: "ringkas",
    label: "Ringkas",
    description: "Narasi seperlunya: fakta cerita tanpa hiasan, cocok untuk tempo cepat.",
    instruction: "narasi ringkas dan langsung, tanpa hiasan, hanya fakta cerita",
    openers: ["{beat}.", "Awalnya: {beat}."],
    connectors: ["Lalu — {beat}.", "Kemudian — {beat}."],
    closers: ["Berakhir: {beat}.", "Sisanya: {beat}."],
  },
];

export const DEFAULT_NARRATION_STYLE_ID = "sinematik";

export function resolveNarrationStyle(id?: string): NarrationStylePreset {
  return NARRATION_STYLES.find((style) => style.id === id) || NARRATION_STYLES[0];
}

/** Words that fit a shot without the voiceover overrunning its picture. */
export function narrationWordBudget(durationSeconds: number): number {
  const seconds =
    Number.isFinite(Number(durationSeconds)) && Number(durationSeconds) > 0 ? Number(durationSeconds) : 4;
  return Math.max(4, Math.round(seconds * NARRATION_WORDS_PER_SECOND));
}

/**
 * Trims narration to the shot's word budget at a natural clause boundary, so
 * TTS never speaks past the end of the shot.
 */
export function fitNarration(text: unknown, durationSeconds: number): string {
  const clean = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  if (!clean) return "";
  const budget = narrationWordBudget(durationSeconds);
  const words = clean.split(" ");
  if (words.length <= budget) return clean;
  // Never end a narrator line on a dangling preposition/conjunction.
  const dangling = /^(di|ke|dari|yang|dan|atau|itu|ini|pada|untuk|dengan|akan|sebagai|dalam|oleh|kepada|serta|agar|supaya|karena|kalau|jika|saat|ketika|tidak|masih|atas|bawah|sini|sana|depan|belakang|luar|antara|tanpa|bagi|terhadap|selama|sejak|hingga|pun)$/i;
  const kept = words.slice(0, budget);
  while (kept.length > 3 && dangling.test(kept[kept.length - 1])) kept.pop();
  let cut = kept.join(" ");
  const lastPause = Math.max(
    cut.lastIndexOf(","),
    cut.lastIndexOf(";"),
    cut.lastIndexOf(" — "),
    cut.lastIndexOf("–")
  );
  if (lastPause >= cut.length * 0.6) cut = cut.slice(0, lastPause);
  return `${cut.replace(/[,;:—–\s]+$/, "")}.`;
}

/**
 * Writes the narrator line for one shot: a style template around the shot's own
 * story beat, then fitted to the shot duration.
 */
export function composeNarration(options: {
  beat: string;
  styleId?: string;
  index: number;
  total: number;
  durationSeconds: number;
}): string {
  const beat = String(options.beat || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;:,]+$/, "");
  // Punctuation left by stripped dialogue is not a story beat.
  if (!beat || !/[A-Za-z]{2}/.test(beat)) return "";
  const preset = resolveNarrationStyle(options.styleId);
  const pool =
    options.total <= 1 || options.index <= 0
      ? preset.openers
      : options.index >= options.total - 1
        ? preset.closers
        : preset.connectors;
  const template = pool[Math.max(0, options.index) % pool.length];
  return fitNarration(template.replace("{beat}", beat), options.durationSeconds);
}
