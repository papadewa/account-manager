import fs from "fs";
import path from "path";
import { getDirectorSkills, DEFAULT_DIRECTOR_SKILL_IDS } from "./skillRegistry.js";
import { jsonErrorContext, parseDirectorJson } from "./directorJson.js";
import {
  characterNameKey,
  dedupeCharacterNames,
  dedupeCharacterRecords,
  isRoleLabelName,
  isSameCharacterName,
  normalizeCharacterName,
} from "../../../../shared/directorCharacters.js";
import { hasStagePatchContent, sliceStagePatch } from "../../../../shared/directorStage.js";
import {
  omniFlashDurations,
  rebalanceOmniFlashDurations,
  resolveOmniFlashModel,
  snapOmniFlashDuration,
} from "../../../../shared/omniFlash.js";
import {
  DEFAULT_NARRATION_STYLE_ID,
  composeNarration,
  narrationOnly,
  resolveNarrationStyle,
} from "../../../../shared/narration.js";
import type {
  DirectorStageCharacterPatch,
  DirectorStageId,
  DirectorStagePatch,
  DirectorStageScenePatch,
} from "../../../../shared/directorStage.js";
import type {
  DirectorCharacter,
  DirectorData,
  DirectorEpisode,
  DirectorGenerateInput,
  DirectorGenerateResult,
  DirectorScene,
  DirectorShotType,
  DirectorSkillId,
} from "./types.js";

function cleanText(value: unknown, fallback: string, max = 5000): string {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : fallback;
}

/** Stage patches never invent text: an empty answer stays absent, not a fallback. */
function optionalText(value: unknown, max = 500): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

export function extractCharactersFromConcept(concept: string, genre = ""): DirectorCharacter[] {
  const characters: DirectorCharacter[] = [];
  const hasCharacter = (name: string) => characters.some((c) => isSameCharacterName(c.name, name));

  // 1. Scan for dialogue speaker tags: "Maya: ...", "Reyhan: ..."
  const dialogueRegex = /(?:^|\n)\s*([A-Z][a-zA-Z0-9_\s.]{1,20})\s*[:：]/g;
  let match: RegExpExecArray | null;
  while ((match = dialogueRegex.exec(concept)) !== null) {
    const raw = match[1].trim();
    const clean = raw.replace(/^(pak|bu|dr|tuan|nyonya)\.?\s+/i, "").trim();
    const name = normalizeCharacterName(clean.length >= 2 ? clean : raw);
    if (!isRoleLabelName(name) && !hasCharacter(name) && !/^(adegan|scene|shot|cut|int|ext|act|ep|episode)/i.test(name)) {
      characters.push({
        id: `char-${characters.length + 1}`,
        name,
        role: characters.length === 0 ? "Protagonis" : "Pendukung",
        visualAnchor: "",
        wardrobe: "",
        personality: "",
      });
    }
  }

  // 2. Scan for dialogue attribution verbs: "... kata Maya", "... seru Sarah"
  if (characters.length < 2) {
    const speechRegex = /["”']\s*(?:kata|ucap|ujar|bisik|teriak|tukas|sahut|jawab|seru)\s+([A-Z][a-zA-Z]{2,15})/gi;
    while ((match = speechRegex.exec(concept)) !== null) {
      const name = normalizeCharacterName(match[1]);
      if (!isRoleLabelName(name) && !hasCharacter(name)) {
        characters.push({
          id: `char-${characters.length + 1}`,
          name,
          role: characters.length === 0 ? "Protagonis" : "Pendukung",
          visualAnchor: "",
          wardrobe: "",
          personality: "",
        });
      }
    }
  }

  // 3. Scan for proper names in story (excluding common Indonesian/English function words)
  if (characters.length < 3) {
    const commonStopwords = new Set([
      "dia", "mereka", "kita", "kami", "kamu", "ia", "beliau",
      "ketika", "setelah", "sebelum", "namun", "tetapi", "lalu", "kemudian", "saat",
      "sambil", "dengan", "sebuah", "seorang", "suatu", "bila", "jika", "kalau",
      "tidak", "tak", "bukan", "tanpa", "dan", "atau", "di", "ke", "dari", "pada",
      "ini", "itu", "hanya", "sudah", "telah", "sedang", "akan", "pernah", "jangan",
      "karena", "sebab", "agar", "supaya", "meski", "walau", "adegan", "scene", "shot",
      "episode", "ep", "bab", "part", "ruang", "pintu", "meja", "kamera", "layar",
      "aku", "saya", "anda", "dokumen", "surat", "kontrak", "bukti"
    ]);
    const nameRegex = /\b([A-Z][a-z]{2,14})\b/g;
    while ((match = nameRegex.exec(concept)) !== null) {
      const name = match[1];
      const lower = name.toLowerCase();
      if (!isRoleLabelName(name) && !hasCharacter(name) && !commonStopwords.has(lower)) {
        characters.push({
          id: `char-${characters.length + 1}`,
          name,
          role: characters.length === 0 ? "Protagonis" : "Pendukung",
          visualAnchor: "",
          wardrobe: "",
          personality: "",
        });
        if (characters.length >= 4) break;
      }
    }
  }

  // 3. Fallback contextual characters based on genre/concept keywords
  if (characters.length === 0) {
    const combined = `${genre} ${concept}`.toLowerCase();
    const isRomance = /romance|cinta|nikah|istri|suami|mertua|ceo|selingkuh|keluarga/i.test(combined);
    const isAction = /action|thriller|kejahatan|balas dendam|mafia|polisi|agen|investigasi/i.test(combined);

    if (isRomance) {
      characters.push(
        {
          id: "char-1",
          name: "Maya",
          role: "Protagonis (Istri Sah)",
          visualAnchor: "Wanita 27 tahun, rambut hitam lurus sebahu, wajah tirus dengan tatapan dingin dan bertekad kuat",
          wardrobe: "Blazer hitam formal, kemeja sutra putih gading elegan",
          personality: "Tenang di luar, menyimpan luka mendalam dan rencana pembalasan terukur",
        },
        {
          id: "char-2",
          name: "Reyhan",
          role: "Antagonis (CEO Pewaris)",
          visualAnchor: "Pria 30 tahun, tubuh atletis tegap, rambut undercut rapi, rahang tegas dengan aura dominan",
          wardrobe: "Jas abu-abu gelap bespoke tanpa dasi, jam tangan perak mewah",
          personality: "Arogan, terbiasa memegang kendali penuh, tidak menyadari titik lemahnya",
        },
        {
          id: "char-3",
          name: "Siska",
          role: "Saksi / Pemicu Konflik",
          visualAnchor: "Wanita 25 tahun, rambut bergelombang pirang gelap, riasan mencolok dengan tatapan gelisah",
          wardrobe: "Gaun merah marun pas badan",
          personality: "Oportunis dan manipulatif di balik wajah polos",
        }
      );
    } else if (isAction) {
      characters.push(
        {
          id: "char-1",
          name: "Arga",
          role: "Protagonis (Investigator Independen)",
          visualAnchor: "Pria 32 tahun, rambut pendek cepak militer, bekas luka tipis di alis kiri, sorot mata tajam waspada",
          wardrobe: "Jaket kulit hitam usang, kaos abu-abu gelap, celana taktikal",
          personality: "Efisien, pantang mundur, mengutamakan keselamatan saksi",
        },
        {
          id: "char-2",
          name: "Viktor",
          role: "Antagonis (Pimpinan Sindikat)",
          visualAnchor: "Pria 45 tahun, rambut perak disisir rapi ke belakang, postur kokoh, senyum sinis dingin",
          wardrobe: "Setelan jas wol hitam pekat berkerah tinggi",
          personality: "Kalkulatif, kejam tanpa ragu, memiliki pengaruh luas",
        },
        {
          id: "char-3",
          name: "Dina",
          role: "Saksi Kunci",
          visualAnchor: "Wanita 26 tahun, kacamata tipis, rambut dikuncir kuda acak-acakan, ekspresi cemas",
          wardrobe: "Kemeja flanel kebesaran dan tas laptop tersampir erat",
          personality: "Cerdas, memegang bukti enkripsi rahasia",
        }
      );
    } else {
      characters.push(
        {
          id: "char-1",
          name: "Arini",
          role: "Protagonis",
          visualAnchor: "Wanita 28 tahun, rambut hitam bergelombang natural, sorot mata tajam dan ekspresif",
          wardrobe: "Pakaian rapi kontemporer bernuansa monokrom",
          personality: "Penuh pertimbangan, tegas mengambil keputusan di saat kritis",
        },
        {
          id: "char-2",
          name: "Devan",
          role: "Penantang",
          visualAnchor: "Pria 31 tahun, postur tegap, raut muka keras dengan tatapan menekan",
          wardrobe: "Kemeja formal biru dongker lengan tergulung rapi",
          personality: "Ambisius dan kompetitif, menuntut kepatuhan mutlak",
        },
        {
          id: "char-3",
          name: "Hendra",
          role: "Saksi / Pihak Ketiga",
          visualAnchor: "Pria 35 tahun, ekspresi was-was, sering melirik ke sekitar",
          wardrobe: "Kemeja santai warna krem",
          personality: "Netral tapi menyimpan rahasia penting",
        }
      );
    }
  } else {
    // Fill in visual anchors for any extracted characters that lack one
    characters.forEach((char, index) => {
      if (!char.visualAnchor) {
        if (index === 0) {
          char.visualAnchor = `${char.name}, usia 26-30 tahun, wajah berkarakter kuat, ekspresi intens dan emosional, sorot mata tajam`;
          char.wardrobe = "Pakaian formal modern elegan, warna kontras berkarakter";
          char.personality = "Fokus pada tujuan, tidak gentar menghadapi tekanan";
        } else if (index === 1) {
          char.visualAnchor = `${char.name}, usia 28-35 tahun, rahang tegas, ekspresi dingin dan percaya diri`;
          char.wardrobe = "Pakaian tailored bernuansa gelap, aksesoris minimalis tegas";
          char.personality = "Dominan dan menekan lawan bicara";
        } else {
          char.visualAnchor = `${char.name}, usia 25-32 tahun, ekspresi waspada dan reaktif terhadap konflik sekitar`;
          char.wardrobe = "Pakaian rapi bernuansa netral";
          char.personality = "Mengamati setiap gerak-gerik di ruangan";
        }
      }
    });
  }

  return characters;
}

function extractQuotesFromText(text: string): string[] {
  const quotes: string[] = [];
  const regex = /["“]([^"”\n\r]{4,150})["”]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const q = match[1].trim();
    if (q) quotes.push(q);
  }
  return quotes;
}

function extractSentencesFromText(text: string): string[] {
  const primary = text
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10 && !/^(episode|bab|chapter|\d+)/i.test(s));

  if (primary.length >= 5) {
    return primary;
  }

  // If primary has few sentences, break clauses by comma, semicolon, dash, or conjunctions
  const refined: string[] = [];
  for (const p of primary.length ? primary : [text.trim()]) {
    const parts = p
      .split(/[,;—–]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 10);
    if (parts.length > 1) {
      refined.push(...parts);
    } else if (p.length >= 8) {
      refined.push(p);
    }
  }

  return refined.length >= 2 ? refined : (primary.length ? primary : [text.trim()]);
}

function normalizeScene(
  raw: any,
  index: number,
  total: number,
  targetSeconds: number,
  fallback?: DirectorScene,
  episodeNumber: number = 1
): DirectorScene {
  const duration =
    Number.isFinite(Number(raw?.durationSeconds)) && Number(raw.durationSeconds) >= 1
      ? Math.min(30, Number(raw.durationSeconds))
      : Math.max(1, Math.round(targetSeconds / Math.max(1, total)));
  const shotTypes: DirectorShotType[] = ["Wide", "Close-up", "Medium", "Drone", "POV", "Over-the-shoulder"];
  const defaultSceneId = `ep${episodeNumber}-sc${index + 1}`;
  return {
    id: cleanText(raw?.id, defaultSceneId, 80),
    shotNumber: Number.isFinite(Number(raw?.shotNumber)) ? Number(raw.shotNumber) : index + 1,
    shotType: shotTypes.includes(raw?.shotType) ? raw.shotType : fallback?.shotType || "Medium",
    camera: cleanText(raw?.camera, fallback?.camera || "Fixed, 50mm", 200),
    location: cleanText(raw?.location, fallback?.location || "Lokasi utama", 200),
    characters: Array.isArray(raw?.characters)
      ? dedupeCharacterNames(raw.characters.filter((name: any) => typeof name === "string" && name.trim())).slice(0, 8)
      : fallback?.characters || [],
    action: cleanText(raw?.action, fallback?.action || "", 2000),
    dialogue: cleanText(raw?.dialogue, fallback?.dialogue || "", 500),
    narration: cleanText(raw?.narration, fallback?.narration || "", 1000),
    visualPrompt: cleanText(raw?.visualPrompt, fallback?.visualPrompt || "", 2000),
    sfxCue: cleanText(raw?.sfxCue, fallback?.sfxCue || "", 200),
    bgmCue: cleanText(raw?.bgmCue, fallback?.bgmCue || "", 200),
    durationSeconds: duration,
  };
}

/** Setting words a premise actually names. Longer keywords win at the same position. */
const PREMISE_SETTING_LEXICON: Array<{ label: string; keyword: string }> = [
  { label: "Ruang rapat", keyword: "ruang rapat" },
  { label: "Ruang sidang", keyword: "ruang sidang" },
  { label: "Ruang tamu", keyword: "ruang tamu" },
  { label: "Ruang gelap", keyword: "ruang gelap" },
  { label: "Ruang makan", keyword: "ruang makan" },
  { label: "Ruang kerja", keyword: "ruang kerja" },
  { label: "Ruang tunggu", keyword: "ruang tunggu" },
  { label: "Ruang bawah tanah", keyword: "ruang bawah tanah" },
  { label: "Kamar tidur", keyword: "kamar tidur" },
  { label: "Kamar hotel", keyword: "kamar hotel" },
  { label: "Kamar mandi", keyword: "kamar mandi" },
  { label: "Kamar pasien", keyword: "kamar pasien" },
  { label: "Sel tahanan", keyword: "sel tahanan" },
  { label: "Kantor polisi", keyword: "kantor polisi" },
  { label: "Rumah sakit", keyword: "rumah sakit" },
  { label: "Tangga darurat", keyword: "tangga darurat" },
  { label: "Jalan raya", keyword: "jalan raya" },
  { label: "Kantor", keyword: "kantor" },
  { label: "Aula", keyword: "aula" },
  { label: "Kelas", keyword: "kelas" },
  { label: "Laboratorium", keyword: "laboratorium" },
  { label: "Perpustakaan", keyword: "perpustakaan" },
  { label: "Galeri", keyword: "galeri" },
  { label: "Dapur", keyword: "dapur" },
  { label: "Teras", keyword: "teras" },
  { label: "Balkon", keyword: "balkon" },
  { label: "Halaman", keyword: "halaman" },
  { label: "Gudang", keyword: "gudang" },
  { label: "Pabrik", keyword: "pabrik" },
  { label: "Toko", keyword: "toko" },
  { label: "Pasar", keyword: "pasar" },
  { label: "Kafe", keyword: "kafe" },
  { label: "Warung", keyword: "warung" },
  { label: "Restoran", keyword: "restoran" },
  { label: "Hotel", keyword: "hotel" },
  { label: "Studio", keyword: "studio" },
  { label: "Koridor", keyword: "koridor" },
  { label: "Lift", keyword: "lift" },
  { label: "Parkiran", keyword: "parkiran" },
  { label: "Stasiun", keyword: "stasiun" },
  { label: "Terminal", keyword: "terminal" },
  { label: "Bandara", keyword: "bandara" },
  { label: "Pelabuhan", keyword: "pelabuhan" },
  { label: "Kapal", keyword: "kapal" },
  { label: "Kereta", keyword: "kereta" },
  { label: "Mobil", keyword: "mobil" },
  { label: "Hutan", keyword: "hutan" },
  { label: "Sawah", keyword: "sawah" },
  { label: "Kebun", keyword: "kebun" },
  { label: "Pantai", keyword: "pantai" },
  { label: "Sungai", keyword: "sungai" },
  { label: "Gunung", keyword: "gunung" },
  { label: "Desa", keyword: "desa" },
  { label: "Pemakaman", keyword: "pemakaman" },
  { label: "Masjid", keyword: "masjid" },
  { label: "Gereja", keyword: "gereja" },
  { label: "Kuil", keyword: "kuil" },
  { label: "Penjara", keyword: "penjara" },
  { label: "Sekolah", keyword: "sekolah" },
  { label: "Kampus", keyword: "kampus" },
  { label: "Rumah", keyword: "rumah" },
];

/** Concrete objects a premise mentions; these become insert/detail shots. */
const PREMISE_OBJECT_LEXICON = [
  "surat wasiat",
  "kontrak palsu",
  "kontrak",
  "dokumen",
  "berkas",
  "arsip",
  "rekaman",
  "video",
  "cincin",
  "kalung",
  "foto",
  "ponsel",
  "telepon",
  "laptop",
  "dompet",
  "kunci",
  "uang",
  "obat",
  "surat",
  "buku",
  "gelas",
  "kopi",
  "pisau",
  "pedang",
  "pistol",
];

function titleCaseSetting(value: string): string {
  return value
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (word.length > 2 ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(" ");
}

/**
 * Things a premise mentions that already tell us the room, even when the room
 * itself is never named: waking up happens in a bedroom, a sofa is a living room.
 */
const PREMISE_SETTING_CLUES: Array<{ label: string; keyword: string }> = [
  { label: "Kamar tidur", keyword: "bangun dari tidurnya" },
  { label: "Kamar tidur", keyword: "bangun dari tidur" },
  { label: "Kamar tidur", keyword: "terbangun" },
  { label: "Kamar tidur", keyword: "tempat tidur" },
  { label: "Kamar tidur", keyword: "kasur" },
  { label: "Kamar tidur", keyword: "bantal" },
  { label: "Kamar tidur", keyword: "selimut" },
  { label: "Ruang tamu", keyword: "sofa" },
  { label: "Ruang tamu", keyword: "kursi tamu" },
  { label: "Ruang makan", keyword: "meja makan" },
  { label: "Dapur", keyword: "kompor" },
  { label: "Dapur", keyword: "kulkas" },
  { label: "Kamar mandi", keyword: "wastafel" },
  { label: "Kamar mandi", keyword: "pancuran" },
  { label: "Ruang kerja", keyword: "meja kerja" },
  { label: "Koridor", keyword: "lorong" },
  { label: "Garasi", keyword: "garasi" },
];

/** A second word that describes a room vaguely instead of naming it. */
const ROOM_STOPWORDS = new Set([
  "yang", "itu", "ini", "dan", "untuk", "dengan", "dari", "saat", "tadi", "sudah",
  "masih", "begitu", "penuh", "kosong", "tertutup", "sebelah", "sana", "sini",
]);

type SettingMention = { label: string; start: number; end: number };

/** Every place a text names or clearly implies, ordered by first mention. */
function findSettingMentions(text: string): SettingMention[] {
  const lower = text.toLowerCase();
  const raw: SettingMention[] = [];
  for (const entry of [...PREMISE_SETTING_LEXICON, ...PREMISE_SETTING_CLUES]) {
    let index = lower.indexOf(entry.keyword);
    while (index !== -1) {
      raw.push({ label: entry.label, start: index, end: index + entry.keyword.length });
      index = lower.indexOf(entry.keyword, index + entry.keyword.length);
    }
  }

  // A room the premise describes but the lexicon does not know yet:
  // "ruang gelap", "kamar sempit", "lobi utama".
  const roomRegex = /\b(ruang|kamar|lorong|lobi|selasar|garasi|gudang)\s+([a-z]{3,18})/gi;
  let room: RegExpExecArray | null;
  while ((room = roomRegex.exec(lower)) !== null) {
    if (ROOM_STOPWORDS.has(room[2])) continue;
    raw.push({
      label: titleCaseSetting(room[0]),
      start: room.index,
      end: room.index + room[0].length,
    });
  }

  raw.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const accepted: SettingMention[] = [];
  for (const hit of raw) {
    if (accepted.some((other) => hit.start < other.end && hit.end > other.start)) continue;
    accepted.push(hit);
  }
  return accepted;
}

/**
 * Settings named by the premise itself. Deterministic and conservative: an
 * unnamed setting stays "Lokasi utama" instead of inventing a meeting room.
 */
function extractPremiseSettings(text: string): string[] {
  const labels: string[] = [];
  const add = (label: string) => {
    const key = label.toLowerCase();
    const trimmed = label.trim();
    if (trimmed && !labels.some((existing) => existing.toLowerCase() === key)) labels.push(trimmed);
  };

  // 1. Explicit scene headers: "[AREA UTAMA - WIDE]" or "INT. KANTOR - SIANG".
  const headerRegex = /^\s*(?:\[([^\]]{3,80})\]|(?:INT|EXT)\.?\s*([^\n]{3,80}))\s*$/gim;
  let header: RegExpExecArray | null;
  while ((header = headerRegex.exec(text)) !== null) {
    const cleaned = (header[1] || header[2] || "")
      .replace(
        /\b(wide|medium|close[\s-]?up|extreme close[\s-]?up|pov|over[\s-]the[\s-]shoulder|ots|drone|insert|two[\s-]?shot|shot|cut to|sudut|kamera|siang|malam|pagi|sore|subuh)\b/gi,
        " "
      )
      .replace(/[-–—/|]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
    if (cleaned.length >= 3) add(titleCaseSetting(cleaned));
  }

  // 2. Settings named or clearly implied in the prose, in order of first mention.
  for (const hit of findSettingMentions(text)) add(hit.label);

  const unique = labels.slice(0, 4);
  return unique.length ? unique : ["Lokasi utama"];
}

/**
 * The place a shot's own beat lands in. A beat may name two rooms ("bangun dari
 * tidurnya di atas sofa"); the last one is where the shot ends up.
 */
function settingNamedIn(text: string): string | null {
  const mentions = findSettingMentions(text);
  return mentions.length ? mentions[mentions.length - 1].label : null;
}

function extractFocusObject(text: string): string | null {
  const lower = text.toLowerCase();
  for (const keyword of PREMISE_OBJECT_LEXICON) {
    if (lower.includes(keyword)) return keyword;
  }
  return null;
}

function localEpisode(
  input: DirectorGenerateInput,
  episodeNumber: number,
  totalEpisodes: number,
  allCharacters: DirectorCharacter[]
): DirectorEpisode {
  const target = Math.max(15, Math.min(600, Math.round(input.targetEpisodeSeconds || 60)));
  const concept = cleanText(input.concept, "Seorang tokoh menemukan kebohongan yang mengubah hidupnya.", 1000);
  const premiseSentences = extractSentencesFromText(concept);
  // Creative Studio produces narrator voiceover only: quoted dialogue belongs
  // to the video generator, which already renders its own character audio.
  const narrationStyle = resolveNarrationStyle(input.narrationStyle || DEFAULT_NARRATION_STYLE_ID);
  // Dialogue is removed from the whole premise before splitting, since a plain
  // sentence split leaves quote fragments (and half a spoken line) behind.
  const narratorBeats = (() => {
    const seen = new Set<string>();
    return extractSentencesFromText(
      concept.replace(/"[^"]*"/g, ". ").replace(/[“”«»][^“”«»]*[“”«»]/g, ". ")
    )
      .flatMap((sentence) =>
        sentence.split(
          /[,;—–]+|\s+(?:lalu|kemudian|sambil|tetapi|namun|dan|karena|ketika|saat|setelah|sebelum|sampai|hingga)\s+/i
        )
      )
      .map((part) => narrationOnly(part, 220))
      .filter((line) => line.length >= 8 && /[A-Za-z]{2}/.test(line))
      .filter((line) => {
        const key = line.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  })();
  // Each episode reads a different stretch of the premise instead of restating episode 1.
  const shift = premiseSentences.length
    ? Math.floor(((episodeNumber - 1) * premiseSentences.length) / Math.max(1, totalEpisodes))
    : 0;
  const sentences = premiseSentences.length
    ? [...premiseSentences.slice(shift), ...premiseSentences.slice(0, shift)]
    : [];
  const premiseBody = concept.replace(/\s+/g, " ").trim();
  const firstBeat = (sentences[0] || premiseBody).replace(/[.;:]+$/, "").slice(0, 220);
  const lastBeat = (sentences[sentences.length - 1] || premiseBody).replace(/[.;:]+$/, "").slice(0, 220);
  // Finer beats: a shot reads one clause, so consecutive shots do not repeat
  // the same sentence verbatim.
  const beatPool = (
    premiseSentences.length
      ? premiseSentences
          .flatMap((sentence) =>
            sentence.split(
              /\s+(?:lalu|kemudian|sambil|tetapi|namun|dan|karena|ketika|saat|setelah|sebelum|sampai|hingga)\s+/i
            )
          )
          .flatMap((part) => part.split(/[,;—–]+/))
      : [premiseBody]
  )
    .map((part) => part.trim())
    .filter((part) => part.length >= 12);
  const beats = beatPool.length ? beatPool : [premiseBody];

  const char1 = allCharacters[0]?.name || "Tokoh Utama";
  const char2 = allCharacters[1]?.name || "Tokoh Kedua";
  const char3 = allCharacters[2]?.name || "Tokoh Ketiga";
  const hasSecond = allCharacters.length >= 2;
  const hasThird = allCharacters.length >= 3;
  const knownNames = new Set(allCharacters.map((character) => characterNameKey(character.name)));
  // Role labels are never people: only tag characters that really exist.
  const tagCharacters = (names: string[]) => {
    const tagged = dedupeCharacterNames(names.filter((name) => knownNames.has(characterNameKey(name))));
    return tagged.length ? tagged : [char1];
  };

  const escalation = ["tekanan awal", "harga yang naik", "keputusan yang tidak bisa dibatalkan"][episodeNumber % 3];

  // Settings and the key object come from the premise, so two different stories
  // no longer share a boardroom confrontation set.
  const settings = extractPremiseSettings(concept);
  const focusObject = extractFocusObject(concept);
  const loc = (index: number) => settings[Math.min(Math.max(0, index), settings.length - 1)];
  const objectDetail = focusObject ? `detail ${focusObject}` : "detail objek di sekitar tokoh";
  const beat = (sentence: string | undefined, fallback: string) =>
    (sentence && sentence.trim() ? sentence.trim() : fallback).replace(/[.;:]+$/, "").slice(0, 200);

  // In cinematography and AI video generation (Kling/Wan/Veo/Sora), 1 video generation = 1 shot of 3-5s.
  // A dynamic 60s vertical short drama requires 10-14 dynamic camera shots, NOT 6 flat shots.
  const shotTemplates: Array<{
    type: DirectorShotType;
    camera: string;
    location: string;
    characters: string[];
    baseDuration: number;
    actionDesc: (sentence?: string, location?: string) => string;
    sfx: string | ((location: string) => string);
    bgm: string;
  }> = [
    {
      type: "Wide",
      camera: "35mm wide static, ruang terbaca penuh",
      location: loc(0),
      characters: [char1],
      baseDuration: 4,
      actionDesc: (s, place) =>
        `Establishing ${place || loc(0)}: ${beat(s, firstBeat)}. Kamera lebar menahan komposisi ruang, posisi tubuh ${char1}, dan arah pandang sebelum aksi bergerak.`,
      sfx: (place: string) => `Ambience ${place.toLowerCase()}`,
      bgm: "Drone rendah, tempo lambat",
    },
    {
      type: "Medium",
      camera: "50mm handheld follow, tempo mengikuti tokoh",
      location: loc(0),
      characters: [char1],
      baseDuration: 3,
      actionDesc: (s, place) =>
        `${char1} bergerak masuk ke dalam peristiwa di ${place || loc(0)}: ${beat(s, firstBeat)}. Medium mengikuti langkah, bahu, dan ritme napas yang mulai berubah.`,
      sfx: "Langkah kaki dan gesekan kain",
      bgm: "Bass pulse pelan meningkat",
    },
    {
      type: "Close-up",
      camera: "85mm static, shallow depth of field fokus mata",
      location: loc(0),
      characters: [char1],
      baseDuration: 3,
      actionDesc: (s) =>
        `Reaksi ${char1} atas apa yang baru terjadi: ${beat(s, firstBeat)}. Close-up menahan kedipan mata dan rahang yang mengunci.`,
      sfx: "Satu ketukan napas tertahan",
      bgm: "Sub-bass hening",
    },
    {
      type: "POV",
      camera: "40mm handheld rack focus ke objek",
      location: loc(0),
      characters: [char1],
      baseDuration: 2,
      actionDesc: (s) =>
        `Sisipan ${objectDetail} dari sudut pandang ${char1}: ${beat(s, firstBeat)}. Fokus kamera menyapu permukaan benda lalu berhenti di bagian yang mengubah pemahaman.`,
      sfx: focusObject ? `Gesekan ${focusObject}` : "Gesekan benda di permukaan",
      bgm: "Tension riser tipis",
    },
    {
      type: "Medium",
      camera: "40mm two-shot medium, jarak tubuh terbaca",
      location: loc(1),
      characters: hasSecond ? [char1, char2] : [char1],
      baseDuration: 3,
      actionDesc: (s, place) =>
        hasSecond
          ? `${char1} dan ${char2} berada dalam satu frame di ${place || loc(1)}: ${beat(s, firstBeat)}. Medium menjaga jarak tubuh dan siapa yang menguasai ruang.`
          : `${char1} berhenti di tengah ${place || loc(1)}: ${beat(s, firstBeat)}. Medium menahan posisi tubuh dan jarak dengan benda di sekitarnya.`,
      sfx: "Dengung ruangan",
      bgm: "Staccato strings pelan",
    },
    {
      type: "Close-up",
      camera: "100mm macro fokus mikro-ekspresi",
      location: loc(1),
      characters: hasSecond ? [char2] : [char1],
      baseDuration: 3,
      actionDesc: (s) =>
        hasSecond
          ? `Mata ${char2} menakar ${char1}: ${beat(s, firstBeat)}. Close-up menangkap perubahan mikro pada alis dan sudut mulut.`
          : `Wajah ${char1} dari sisi lain ruangan: ${beat(s, firstBeat)}. Close-up menangkap ketegangan di pelipis dan leher.`,
      sfx: "Hening menusuk",
      bgm: "Tension drone crescendo",
    },
    {
      type: hasSecond ? "Over-the-shoulder" : "Wide",
      camera: hasSecond
        ? "50mm over-shoulder dolly in"
        : "35mm wide dari belakang tokoh, ruang kosong ikut terbaca",
      location: loc(1),
      characters: hasSecond ? [char2, char1] : [char1],
      baseDuration: 3,
      actionDesc: (s, place) =>
        hasSecond
          ? `Dari balik bahu ${char1}, ${char2} terlihat di ${place || loc(1)}: ${beat(s, firstBeat)}. Over-the-shoulder menjaga kesejajaran mata dan siapa yang mendominasi frame.`
          : `Dari balik bahu ${char1}, ${place || loc(1)} terlihat kosong di belakangnya: ${beat(s, firstBeat)}. Ruang kosong itu terasa mengganggu.`,
      sfx: "Napas pelan di dekat mikrofon",
      bgm: "Menacing synth drone",
    },
    {
      type: "Medium",
      camera: "50mm whip pan cepat mengikuti gerak",
      location: loc(2),
      characters: [char1],
      baseDuration: 3,
      actionDesc: (s, place) =>
        `${char1} mengambil langkah yang mengubah arah situasi di ${place || loc(2)}: ${beat(s, firstBeat)}. Medium menangkap perpindahan berat badan dan benda yang berpindah tangan.`,
      sfx: "Gebrakan benda diletakkan",
      bgm: "Impact boom pendek",
    },
    {
      type: "Close-up",
      camera: "85mm extreme close-up mata dan tangan",
      location: loc(0),
      characters: [char1],
      baseDuration: 3,
      actionDesc: (s) =>
        `Konsekuensi langkah tadi mulai terbaca di wajah ${char1}: ${beat(s, firstBeat)}. Close-up menahan getaran kecil di tangan dan napas yang tertahan.`,
      sfx: "Napas tersengal",
      bgm: "High pitch string tipis",
    },
    {
      type: "POV",
      camera: "35mm Dutch tilt, sudut miring",
      location: loc(2),
      characters: hasThird ? [char3, char1] : [char1],
      baseDuration: 2,
      actionDesc: (s, place) =>
        `Sudut pandang ${hasThird ? char3 : char1} dari sudut ${place || loc(2)}: ${beat(s, firstBeat)}. POV sempit menyorot apa yang tidak diperhatikan tokoh lain di ruangan.`,
      sfx: "Gesekan kursi atau kain",
      bgm: "Suspenseful cello tremolo",
    },
    {
      type: "Medium",
      camera: "35mm slow push-out, ruang terasa lebih luas",
      location: loc(0),
      characters: hasThird ? [char1, char2, char3] : hasSecond ? [char1, char2] : [char1],
      baseDuration: 3,
      actionDesc: (s, place) =>
        `Keadaan setelah momen itu: ${beat(s, lastBeat)}. Kamera melebar perlahan memperlihatkan ${place || loc(0)} yang kini terasa berbeda.`,
      sfx: (place: string) => `Ambience ${place.toLowerCase()}`,
      bgm: "Building tension",
    },
    {
      type: "Close-up",
      camera: "100mm crash zoom cepat ke tatapan",
      location: loc(1),
      characters: [char1],
      baseDuration: 4,
      actionDesc: (s) =>
        episodeNumber < totalEpisodes
          ? `Titik gantung episode: ${beat(s, lastBeat)}. Close-up tajam ke ${char1}, potong tepat sebelum reaksinya selesai.`
          : `Penutup: ${beat(s, lastBeat)}. Close-up menahan wajah ${char1} sampai ekspresinya selesai berubah, lalu potong ke gelap.`,
      sfx: "String staccato pendek",
      bgm: "Sting penutup, hening mendadak",
    },
  ];

  let activeShots = shotTemplates;
  if (target <= 30) {
    activeShots = [shotTemplates[0], shotTemplates[2], shotTemplates[3], shotTemplates[4], shotTemplates[8], shotTemplates[11]];
  } else if (target <= 45) {
    activeShots = shotTemplates.slice(0, 9);
  }

  // Distribute durations realistically so sum equals target
  const baseSum = activeShots.reduce((sum, s) => sum + s.baseDuration, 0);
  const factor = target / baseSum;
  let accumulated = 0;
  const rawDurations = activeShots.map((s, idx) => {
    if (idx === activeShots.length - 1) {
      return Math.max(2, target - accumulated);
    }
    const d = Math.max(2, Math.min(6, Math.round(s.baseDuration * factor)));
    accumulated += d;
    return d;
  });
  // The local storyboard writes durations for the Omni revision the project
  // generates with, so its shot menu never has to round a shot afterwards.
  const durations = rebalanceOmniFlashDurations(input.videoModel, rawDurations, target);

  const scenes: DirectorScene[] = activeShots.map((tmpl, index) => {
    const activeChar = allCharacters.find((c) => isSameCharacterName(c.name, tmpl.characters[0])) || allCharacters[0];
    const charVisual = activeChar?.visualAnchor
      ? `[Subjek: ${activeChar.name} (${activeChar.visualAnchor}, pakaian: ${activeChar.wardrobe || "pakaian formal"})]`
      : `[Subjek: ${tmpl.characters.join(" & ")}]`;

    const beatIndex = Math.min(beats.length - 1, Math.floor((index * beats.length) / activeShots.length));
    const currentBeat = beats[beatIndex] || "";
    // The shot lives where its own beat happens. A template location is only a
    // seed, so a beat that wakes the character up moves the shot to the bedroom
    // instead of leaving the whole episode in one generic place.
    const namedLocation = settingNamedIn(currentBeat);
    const location = namedLocation || tmpl.location;
    const actionText = tmpl.actionDesc(currentBeat, location);
    const sfxText = typeof tmpl.sfx === "function" ? tmpl.sfx(location) : tmpl.sfx;

    // Narration is written, not copied: a narrator beat wrapped in the chosen
    // narrator style, then fitted to the shot duration.
    const narrationBeat = narratorBeats.length ? narratorBeats[index % narratorBeats.length] : "";
    const narrationText = narrationBeat
      ? composeNarration({
          beat: narrationBeat,
          styleId: narrationStyle.id,
          index,
          total: activeShots.length,
          durationSeconds: durations[index],
        })
      : "";

    return {
      id: `ep${episodeNumber}-sc${index + 1}`,
      shotNumber: index + 1,
      shotType: tmpl.type,
      camera: tmpl.camera,
      location,
      characters: tagCharacters(tmpl.characters),
      action: actionText,
      narration: narrationText,
      visualPrompt: [
        charVisual,
        actionText,
        `Format 9:16 vertikal, shot ${tmpl.type}, ${tmpl.camera}`,
        cleanText(input.visualStyle, "Sinematik realistis kontras hangat"),
        "kualitas sinematik 4k, fotografi tajam natural, ekspresi dramatis intens, tanpa teks atau watermark di layar",
      ].join(", "),
      sfxCue: sfxText,
      bgmCue: tmpl.bgm,
      durationSeconds: durations[index],
    };
  });

  const shotBlocks = scenes.map((sc) => {
    const lines = [
      `[SHOT ${sc.shotNumber}: ${sc.location.toUpperCase()} - ${sc.shotType.toUpperCase()}]`,
      `KAMERA: ${sc.camera} | DURASI: ${sc.durationSeconds}s`,
      `KARAKTER: ${sc.characters.join(", ") || "-"}`,
      `AKSI: ${sc.action}`,
    ];
    if (sc.narration) lines.push(`NARASI (VO): ${sc.narration}`);
    if (sc.sfxCue) lines.push(`SFX: ${sc.sfxCue}`);
    return lines.join("\n");
  });

  const handoffState =
    episodeNumber < totalEpisodes
      ? `Berhenti tepat setelah: ${lastBeat}. Dioper ke detik 0 Episode ${episodeNumber + 1}.`
      : `Penutup: ${lastBeat}.`;

  const screenplay = [
    `# ${episodeNumber === 1 ? "EPISODE 1: PEMBUKAAN" : `EPISODE ${episodeNumber}`}`,
    `LOGLINE: ${concept.slice(0, 180)} (${escalation})`,
    `HOOK 0-3 DETIK: Aksi pembuka langsung dari premis — ${firstBeat}.`,
    "",
    "---",
    "",
    shotBlocks.join("\n\n"),
    "",
    "---",
    `HANDOFF KONTINUITAS: ${handoffState}`,
  ].join("\n");

  return {
    id: `ep-${episodeNumber}`,
    number: episodeNumber,
    title: episodeNumber === 1 ? "Pembukaan" : episodeNumber === totalEpisodes ? "Keputusan" : `Eskalasi ${episodeNumber}`,
    logline: `${concept.slice(0, 180)} (${escalation})`,
    hook:
      episodeNumber === 1
        ? `Aksi pembuka 0-3 detik: ${firstBeat}.`
        : `Buka tepat melanjutkan akhir Episode ${episodeNumber - 1}, tanpa rekap.`,
    screenplay,
    handoffState,
    scenes,
  };
}

export function generateLocalDirectorData(input: DirectorGenerateInput): DirectorData {
  const episodeCount = Math.max(1, Math.min(12, Math.round(input.episodeCount || 1)));
  const safeInput: DirectorGenerateInput = {
    ...input,
    concept: cleanText(input.concept, "Seorang tokoh menemukan kebohongan yang mengubah hidupnya."),
    genre: cleanText(input.genre, "Drama pendek"),
    audience: cleanText(input.audience, "18-34"),
    tone: cleanText(input.tone, "Tegang, emosional, cepat"),
    visualStyle: cleanText(input.visualStyle, "Sinematik realistis, kontras hangat"),
    targetEpisodeSeconds: Math.max(15, Math.min(600, Math.round(input.targetEpisodeSeconds || 60))),
    skills:
      Array.isArray(input.skills) && input.skills.length
        ? input.skills
        : DEFAULT_DIRECTOR_SKILL_IDS,
  };

  const characters = extractCharactersFromConcept(safeInput.concept, safeInput.genre);
  const episodes = Array.from({ length: episodeCount }, (_, index) =>
    localEpisode(safeInput, index + 1, episodeCount, characters)
  );

  return {
    schemaVersion: 1,
    concept: safeInput.concept,
    genre: safeInput.genre,
    audience: safeInput.audience,
    tone: safeInput.tone,
    visualStyle: safeInput.visualStyle,
    narrationStyle: resolveNarrationStyle(safeInput.narrationStyle || DEFAULT_NARRATION_STYLE_ID).id,
    targetEpisodeSeconds: safeInput.targetEpisodeSeconds,
    activeEpisodeId: episodes[0].id,
    characters,
    episodes,
    skills: safeInput.skills,
    lastGeneration: { engine: "local-rules", at: Date.now() },
  };
}

export function normalizeDirectorData(raw: any, input: DirectorGenerateInput): DirectorData {
  const defaultCharacters = extractCharactersFromConcept(input.concept || "", input.genre || "");
  const rawCharacters = Array.isArray(raw?.characters) ? raw.characters : [];
  const characters: DirectorCharacter[] = rawCharacters.length
    ? rawCharacters
        .filter((c: any) => c && typeof c === "object" && typeof c.name === "string" && c.name.trim())
        .map((c: any, index: number) => ({
          id: cleanText(c.id, `char-${index + 1}`, 50),
          name: cleanText(c.name, `Tokoh ${index + 1}`, 100),
          role: cleanText(c.role, index === 0 ? "Protagonis" : index === 1 ? "Antagonis" : "Pendukung", 100),
          visualAnchor: cleanText(c.visualAnchor, "", 500),
          wardrobe: cleanText(c.wardrobe, "", 300),
          personality: cleanText(c.personality, "", 500),
          portraitUrl: typeof c.portraitUrl === "string" ? c.portraitUrl : undefined,
          voiceBinding: typeof c.voiceBinding === "string" ? c.voiceBinding : undefined,
        }))
    : defaultCharacters;
  const uniqueCharacters = dedupeCharacterRecords(characters);

  const episodes: DirectorEpisode[] = Array.isArray(raw?.episodes)
    ? raw.episodes.slice(0, 12).map((episode: any, index: number) => {
        const fallback = localEpisode(input, index + 1, Math.max(1, raw.episodes.length), uniqueCharacters);
        return {
          id: cleanText(episode?.id, fallback.id, 80),
          number: index + 1,
          title: cleanText(episode?.title, fallback.title, 160),
          logline: cleanText(episode?.logline, fallback.logline, 1000),
          hook: cleanText(episode?.hook, fallback.hook, 1000),
          screenplay: cleanText(episode?.screenplay, fallback.screenplay || "", 15000),
          handoffState: cleanText(episode?.handoffState, fallback.handoffState || "", 1000),
          scenes: Array.isArray(episode?.scenes) && episode.scenes.length
            ? (() => {
                const seenSceneIds = new Set<string>();
                return episode.scenes.slice(0, 30).map((scene: any, i: number) => {
                  const norm = normalizeScene(
                    scene,
                    i,
                    episode.scenes.length,
                    input.targetEpisodeSeconds || 60,
                    fallback.scenes[i % fallback.scenes.length],
                    index + 1
                  );
                  if (seenSceneIds.has(norm.id)) {
                    norm.id = `ep${index + 1}-sc${i + 1}`;
                  }
                  seenSceneIds.add(norm.id);
                  return norm;
                });
              })()
            : fallback.scenes,
        };
      })
    : [];

  if (!episodes.length) return generateLocalDirectorData(input);
  const skills = (Array.isArray(input.skills) && input.skills.length
    ? input.skills
    : DEFAULT_DIRECTOR_SKILL_IDS) as DirectorSkillId[];

  const detectedGenre = cleanText(raw?.detectedGenre || raw?.genre, input.genre || "Drama pendek");
  const detectedTone = cleanText(raw?.detectedTone || raw?.tone, input.tone || "Tegang, emosional");
  const detectedAudience = cleanText(raw?.detectedAudience || raw?.audience, input.audience || "18-34");
  const detectedVisualStyle = cleanText(raw?.detectedVisualStyle || raw?.visualStyle, input.visualStyle || "Sinematik realistis");

  return {
    schemaVersion: 1,
    concept: cleanText(input.concept, "Drama pendek"),
    genre: detectedGenre,
    audience: detectedAudience,
    tone: detectedTone,
    visualStyle: detectedVisualStyle,
    narrationStyle: resolveNarrationStyle(raw?.narrationStyle || input.narrationStyle || DEFAULT_NARRATION_STYLE_ID).id,
    targetEpisodeSeconds: Math.max(15, Math.min(600, input.targetEpisodeSeconds || 60)),
    activeEpisodeId: episodes[0].id,
    characters: uniqueCharacters,
    episodes,
    skills,
    lastGeneration: { engine: "browser-session", at: Date.now() },
  };
}

const STAGE_SHOT_TYPES: DirectorShotType[] = [
  "Wide",
  "Close-up",
  "Medium",
  "Drone",
  "POV",
  "Over-the-shoulder",
];

/**
 * One narrow instruction per stage. The JSON schema only lists the fields that
 * stage owns, so a revision cannot quietly rewrite another stage's work.
 */
export function buildStageInstruction(stage: DirectorStageId, input: DirectorGenerateInput): string {
  const target = Math.max(15, Math.min(600, Math.round(input.targetEpisodeSeconds || 60)));
  const snapshot = input.episodeSnapshot;
  const shotNumbers = (snapshot?.scenes || [])
    .map((scene) => Number(scene.shotNumber))
    .filter((value) => Number.isFinite(value));
  const shotList = shotNumbers.length ? shotNumbers.join(", ") : "sesuai snapshot";

  const rules: Record<DirectorStageId, string> = {
    develop: [
      "TAHAP DEVELOP — Anda hanya menyusun brief cerita. JANGAN menulis episode, naskah, atau shot.",
      'Balas JSON: {"genre":"","tone":"","audience":"","visualStyle":"","characters":[{"name":"","role":"","visualAnchor":"","wardrobe":"","personality":""}]}',
      "Karakter wajib nama asli dari naskah/konsep (bukan placeholder), dengan visualAnchor fotografi spesifik dan wardrobe konsisten.",
    ].join("\n"),
    write: [
      `TAHAP WRITE — Anda hanya menulis episode ${snapshot?.number || 1} yang sudah ada. JANGAN membuat episode baru, JANGAN mengubah shot, durasi, atau prompt.`,
      'Balas JSON: {"episode":{"title":"","logline":"","hook":"","screenplay":"","handoffState":""}}',
      `Screenplay wajib memakai format [SHOT n: LOKASI - TIPE_SHOT] dengan satu baris kosong antar shot, hanya untuk shotNumber yang ada di snapshot (${shotList}).`,
      "Hook = aksi mendesak 0-3 detik. handoffState = kondisi detik terakhir untuk episode berikutnya.",
    ].join("\n"),
    storyboard: [
      `TAHAP STORYBOARD — Anda hanya mempertajam shot yang sudah ada (shotNumber: ${shotList}). JANGAN menambah, mengurangi, atau mengubah durasi dan visualPrompt.`,
      'Balas JSON: {"scenes":[{"shotNumber":1,"shotType":"Wide|Close-up|Medium|Drone|POV|Over-the-shoulder","camera":"","location":"","characters":[""],"action":"","dialogue":"","narration":"","sfxCue":"","bgmCue":""}]}',
      "Setiap shot harus merekam aksi, framing, dan emosi yang berbeda dan progresif (Hook -> Reaksi -> Detail -> Konfrontasi -> Titik balik -> Cliffhanger).",
      `Lokasi dan aksi wajib berasal dari premis. 'narration' hanya untuk kalimat narator bergaya "${resolveNarrationStyle(input.narrationStyle).label}", maksimal ~2,5 kata per detik durasi shot; dialog tokoh tidak boleh di sana.`,
      'Dialog tokoh diisi di \'dialogue\' (format NAMA: "kalimat") hanya untuk kata yang diucapkan di shot itu, dan dikosongkan bila shot bisu.',
      'Setiap "location" harus tempat konkret ("INT. Kamar Tidur - Malam") dan mengikuti perpindahan ruang di aksi: jangan menyalin lokasi shot sebelumnya ketika aksi sudah pindah ruang, dan jangan memakai "Lokasi utama"/"Area utama".',
    ].join("\n"),
    prompts: [
      `TAHAP PROMPTS — Anda hanya menulis ulang visualPrompt untuk shot yang ada (shotNumber: ${shotList}). JANGAN mengubah aksi, durasi, narasi, atau field lain.`,
      'Balas JSON: {"scenes":[{"shotNumber":1,"visualPrompt":""}]}',
      "visualPrompt: subjek + visualAnchor/wardrobe, aksi konkret, lensa/kamera, pencahayaan, arah pandang, format 9:16 vertikal, tanpa teks. Minimal 40 karakter, satu shot satu prompt.",
    ].join("\n"),
    edit: [
      `TAHAP EDIT — Anda hanya mengatur durasi shot yang ada (shotNumber: ${shotList}). JANGAN mengubah teks, prompt, kamera, atau jumlah shot.`,
      `Balas JSON: {"scenes":[{"shotNumber":1,"durationSeconds":4}],"targetEpisodeSeconds":${target}}`,
      `durationSeconds wajib salah satu dari [${omniFlashDurations(input.videoModel).join(", ")}] detik (model ${resolveOmniFlashModel(input.videoModel).label}). Ritme dinamis: reaksi/insert di durasi terpendek, dialog di durasi menengah, pembuka dan penutup di durasi terpanjang. Total seluruh shot harus dalam rentang ±15% dari ${target} detik.`,
    ].join("\n"),
  };

  const blocks = [rules[stage]];
  if (stage !== "develop" && snapshot) {
    blocks.push(`KONTEKS EPISODE SAAT INI (jangan diubah di luar field tahap ini):\n${JSON.stringify(snapshot)}`);
  }
  return blocks.join("\n\n");
}

/**
 * Validates a stage answer into a patch. Only owned fields survive; scenes are
 * matched by shotNumber against the snapshot, so an invented shot is dropped.
 */
export function normalizeStagePayload(
  stage: DirectorStageId,
  raw: any,
  input: DirectorGenerateInput
): DirectorStagePatch {
  const snapshotNumbers = new Set(
    (input.episodeSnapshot?.scenes || [])
      .map((scene) => Number(scene.shotNumber))
      .filter((value) => Number.isFinite(value) && value > 0)
  );
  const patch: DirectorStagePatch = { stage };

  if (stage === "develop") {
    const genre = optionalText(raw?.genre ?? raw?.detectedGenre, 120);
    const tone = optionalText(raw?.tone ?? raw?.detectedTone, 200);
    const audience = optionalText(raw?.audience ?? raw?.detectedAudience, 120);
    const visualStyle = optionalText(raw?.visualStyle ?? raw?.detectedVisualStyle, 500);
    const seen = new Set<string>();
    const characters: DirectorStageCharacterPatch[] = (Array.isArray(raw?.characters) ? raw.characters : [])
      .filter((item: any) => item && typeof item === "object" && typeof item.name === "string" && item.name.trim())
      .slice(0, 12)
      .map((item: any, index: number) => {
        const name = normalizeCharacterName(cleanText(item.name, `Tokoh ${index + 1}`, 100));
        const role = optionalText(item.role, 100);
        const visualAnchor = optionalText(item.visualAnchor, 500);
        const wardrobe = optionalText(item.wardrobe, 300);
        const personality = optionalText(item.personality, 500);
        const id = optionalText(item.id, 50);
        return {
          ...(id ? { id } : {}),
          name,
          ...(role ? { role } : {}),
          ...(visualAnchor ? { visualAnchor } : {}),
          ...(wardrobe ? { wardrobe } : {}),
          ...(personality ? { personality } : {}),
        };
      })
      .filter((item: { name: string }) => {
        const key = characterNameKey(item.name);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });

    patch.develop = {
      ...(genre ? { genre } : {}),
      ...(tone ? { tone } : {}),
      ...(audience ? { audience } : {}),
      ...(visualStyle ? { visualStyle } : {}),
      ...(characters.length ? { characters } : {}),
    };
    return patch;
  }

  if (stage === "write") {
    const source = raw?.episode && typeof raw.episode === "object" ? raw.episode : raw;
    const title = optionalText(source?.title, 160);
    const logline = optionalText(source?.logline, 1000);
    const hook = optionalText(source?.hook, 1000);
    const screenplay = optionalText(source?.screenplay, 15000);
    const handoffState = optionalText(source?.handoffState, 1000);
    patch.episode = {
      ...(title ? { title } : {}),
      ...(logline ? { logline } : {}),
      ...(hook ? { hook } : {}),
      ...(screenplay ? { screenplay } : {}),
      ...(handoffState ? { handoffState } : {}),
    };
    return patch;
  }

  const rawScenes: any[] = Array.isArray(raw?.scenes)
    ? raw.scenes
    : Array.isArray(raw?.shots)
      ? raw.shots
      : [];
  const scenes: DirectorStageScenePatch[] = [];

  rawScenes.slice(0, 24).forEach((scene: any, index: number) => {
    const shotNumber = Number(scene?.shotNumber ?? scene?.number ?? index + 1);
    if (!Number.isFinite(shotNumber) || shotNumber <= 0) return;
    if (snapshotNumbers.size > 0 && !snapshotNumbers.has(shotNumber)) return;

    if (stage === "prompts") {
      const visualPrompt = optionalText(scene?.visualPrompt, 2000);
      if (!visualPrompt) return;
      scenes.push({ shotNumber, visualPrompt });
      return;
    }

    if (stage === "edit") {
      const durationSeconds = Number(scene?.durationSeconds);
      if (!Number.isFinite(durationSeconds)) return;
      scenes.push({
        shotNumber,
        durationSeconds: snapOmniFlashDuration(input.videoModel, durationSeconds),
      });
      return;
    }

    const shotType = STAGE_SHOT_TYPES.includes(scene?.shotType) ? scene.shotType : undefined;
    const camera = optionalText(scene?.camera, 200);
    const location = optionalText(scene?.location, 200);
    const action = optionalText(scene?.action, 2000);
    const dialogue = optionalText(scene?.dialogue, 500);
    const narration = optionalText(scene?.narration, 1000);
    const sfxCue = optionalText(scene?.sfxCue, 200);
    const bgmCue = optionalText(scene?.bgmCue, 200);
    const characters = Array.isArray(scene?.characters)
      ? dedupeCharacterNames(
          scene.characters.filter((name: any) => typeof name === "string" && name.trim())
        ).slice(0, 8)
      : undefined;

    scenes.push({
      shotNumber,
      ...(shotType ? { shotType } : {}),
      ...(camera ? { camera } : {}),
      ...(location ? { location } : {}),
      ...(action ? { action } : {}),
      ...(dialogue ? { dialogue } : {}),
      ...(narration ? { narration } : {}),
      ...(sfxCue ? { sfxCue } : {}),
      ...(bgmCue ? { bgmCue } : {}),
      ...(characters && characters.length ? { characters } : {}),
    });
  });

  patch.scenes = scenes;
  if (stage === "edit") {
    const targetEpisodeSeconds = Number(raw?.targetEpisodeSeconds);
    if (Number.isFinite(targetEpisodeSeconds)) {
      patch.targetEpisodeSeconds = Math.max(15, Math.min(600, Math.round(targetEpisodeSeconds)));
    }
  }
  return patch;
}

export function buildDirectorPrompt(input: DirectorGenerateInput): string {
  const narrationStyle = resolveNarrationStyle(input.narrationStyle);
  const skills = getDirectorSkills(
    Array.isArray(input.skills) && input.skills.length ? input.skills : DEFAULT_DIRECTOR_SKILL_IDS
  );
  return [
    "Anda adalah Creative Director serial short drama profesional. Analisis naskah/ide cerita berikut dan hasilkan JSON valid saja, tanpa pengantar, tanpa blok markdown ```.",
    "Format kembalian harus berupa objek JSON:",
    JSON.stringify({
      detectedGenre: "Genre yang dideteksi dari naskah (misal: Romance Revenge, Drama Konglomerat, Action Thriller)",
      detectedTone: "Tone emosional (misal: Tegang, intens, emosional, tempo cepat)",
      detectedAudience: "Target audiens (misal: 18-34)",
      detectedVisualStyle: "Gaya sinematik (misal: Sinematik 9:16 vertikal, pencahayaan dramatis, gerak dinamis)",
      characters: [
        {
          id: "char-1",
          name: "Nama Karakter Asli dari Naskah (misal: Maya)",
          role: "Protagonis | Antagonis | Saksi | Pendukung",
          visualAnchor: "Deskripsi fisik visual spesifik untuk prompt video AI (umur, etnis, bentuk wajah, warna & gaya rambut, ekspresi khas)",
          wardrobe: "Pakaian khas (warna & model busana)",
          personality: "Watak emosional & motivasi",
        },
      ],
      episodes: [
        {
          title: "Judul Episode",
          logline: "Konflik utama episode",
          hook: "Aksi mendesak pembuka 0-3 detik pertama (tindakan langsung, bukan eksposisi)",
          screenplay: "Naskah adegan lengkap bertuliskan aksi peraga dan dialog penuh karakter dengan subteks",
          handoffState: "Kondisi akhir menggantung detik terakhir yang dioper ke episode berikutnya untuk menjaga kontinuitas",
          scenes: [
            {
              shotType: "Wide|Close-up|Medium|Drone|POV|Over-the-shoulder",
              camera: "misal: 50mm slow push-in / handheld follow",
              location:
                'Lokasi konkret shot ini, format "INT. Kamar Tidur - Malam" atau "EXT. Jalan Raya - Siang". DILARANG "Lokasi utama", "Area utama", atau label generik. Wajib lokasi baru bila aksi berpindah ruang.',
              characters: ["Nama Tokoh"],
              action: "Deskripsi aksi konkret adegan (awal -> eskalasi -> titik henti)",
              dialogue:
                'Dialog tokoh yang benar-benar diucapkan di shot ini, format NAMA: "kalimat". Kosongkan bila shot bisu atau hanya aksi.',
              narration: "Kalimat narator (voiceover TTS). JANGAN dialog karakter: dialog tokoh punya field sendiri.",
              sfxCue: "Efek suara kunci (misal: gebrakan meja, tamparan kertas dokumen, detak jantung)",
              visualPrompt: "Prompt model video: subjek dengan deskripsi visual, aksi, lensa, pencahayaan, arah pandang",
              durationSeconds: 4,
            },
          ],
        },
      ],
    }),
    `Naskah/Konsep Cerita: ${input.concept}`,
    input.genre ? `Preferensi Genre: ${input.genre}` : "Analisis naskah untuk mendeteksi Genre secara otomatis.",
    input.tone ? `Preferensi Tone: ${input.tone}` : "Analisis naskah untuk mendeteksi Tone secara otomatis.",
    `Jumlah episode: ${input.episodeCount}. Target durasi per episode: ${input.targetEpisodeSeconds} detik.`,
    "PRINSIP TATA BAHASA FILM & VIDEO GENERATION AI:",
    "1. Pahami bahwa model AI video generator (Kling, Wan, Veo, Sora) HANYA menghasilkan 1 SHOT tunggal berdurasi 3-5 detik per generasi. Model AI tidak bisa memotong atau berganti sudut kamera sendiri.",
    `2. Oleh karena itu, 1 adegan cerita (scene) HARUS DIBAGI MENJADI RANGKAIAN BANYAK SHOT SINEMATIK: Untuk durasi ${input.targetEpisodeSeconds} detik, buat minimal 10 sampai 15 SHOT kamera yang saling melengkapi (Establishing Wide, Medium Shot, Over-the-shoulder, Close-Up Reaksi, Extreme Close-Up insert objek/bukti, POV).`,
    "3. DURASI TIAP SHOT HARUS DINAMIS ANTARA 2 HINGGA 5 DETIK. JANGAN membagi durasi sama rata secara kaku! Ritme sinematik membutuhkan variasi: reaksi cepat / insert detail 2-3s, dialog & konfrontasi 3-4s, pembuka atmosferik & cliffhanger penutup 4-5s.",
    "4. Total akumulasi durasi seluruh shot dalam satu episode harus pas mendekati target durasi episode.",
    "5. Pastikan ada hook visual 0-3 detik di awal dan cliffhanger menggantung di akhir tiap episode.",
    "6. CHARACTER BIBLE: Ekstrak semua nama tokoh asli dari naskah/cerita (bukan placeholder generik). Tuliskan 'visualAnchor' yang sangat detail dan spesifik fotografi (usia, etnis, bentuk rahang, gaya & warna rambut, ekspresi khas, ciri unik wajah) dan 'wardrobe' (warna, bahan, gaya pakaian) yang konsisten agar generator video AI tidak mengubah wajah dan pakaian tokoh di tiap shot.",
    "7. Di setiap item scene, masukkan 'characters' dengan nama tokoh yang muncul di shot tersebut. Di 'visualPrompt', sertakan deskripsi visual subjek (visualAnchor dan wardrobe) yang telah didefinisikan.",
    "8. FORMAT SCREENPLAY / NASKAH: Format penulisin screenplay harus memisahkan setiap shot dengan BARIS KOSONG (pemisah paragraf) agar rapi dan mudah dibaca:\n[SHOT 1: LOKASI - TIPE_SHOT]\nKAMERA: ... | DURASI: ...s\nKARAKTER: ...\nAKSI: ...\nDIALOG: ...\nNARASI (VO): ...\nSFX: ...\n\n[SHOT 2: LOKASI - TIPE_SHOT]\nKAMERA: ...\n...\n(Wajib ada 1 baris kosong pemisah antar shot!).",
    "9. PROGRESI SHOT & ANTI-DUPLIKASI: Setiap shot harus merekam aksi fisik, framing kamera, dan perkembangan emosi yang BERBEDA dan PROGRESIF mengikuti alur cerita (Hook -> Reaksi -> Observasi Detail -> Konfrontasi -> Titik Balik -> Cliffhanger). DILARANG KERAS menduplikasi atau mengulang deskripsi aksi atau shot yang sama!",
    "10. SETIAP SHOT WAJIB BERASAL DARI PREMIS: lokasi, properti, urutan peristiwa, dan akhir episode harus diambil dari naskah/konsep yang diberikan. DILARANG memakai lokasi, adegan, atau konflik stok yang tidak disebut premis (misalnya ruang rapat/meja konfrontasi/pintu terbuka) hanya karena terdengar dramatis.",
          "11. DIALOG DAN NARASI DIPISAH: Isi 'dialogue' HANYA dengan dialog tokoh yang benar-benar diucapkan di shot itu, format NAMA: \"kalimat\". Kosongkan 'dialogue' bila shot bisu. Isi 'narration' HANYA dengan kalimat narator untuk voiceover TTS; DILARANG menaruh dialog tokoh di 'narration'. Narator dan tokoh adalah dua suara berbeda, jadi keduanya tidak boleh bertukar tempat. Jika premis tidak punya bahan narasi, kosongkan 'narration'.",
    `12. NARASI DITULIS, BUKAN DISALIN: Susun 'narration' sebagai narasi cerita orang ketiga yang mengalir dari premis dengan gaya narasi "${narrationStyle.label}" — ${narrationStyle.instruction}. Jangan menyalin kalimat premis apa adanya. Panjang narasi maksimal ±2,5 kata per detik durasi shot (contoh: shot 4 detik ≈ 10 kata) supaya voiceover tidak melewati durasi gambar.`,
    "13. PETA LOKASI (LOCATION BIBLE): Tentukan lebih dulu 1-3 lokasi konkret yang disebut premis, lalu beri setiap shot satu lokasi dari peta itu. Shot yang aksinya berpindah ruang (bangun dari tidur, masuk ke, tiba di, pindah ke) WAJIB memakai lokasi barunya, dan shot sesudahnya tetap di sana sampai perpindahan berikutnya. DILARANG memakai 'Lokasi utama' atau satu lokasi yang sama untuk seluruh episode bila cerita berpindah tempat.",
    "14. SATU SHOT SATU PERISTIWA: 'action' hanya memuat satu fragmen peristiwa untuk shot itu (maksimal ~2 kalimat). DILARANG menempelkan seluruh kalimat premis ke setiap shot. Bila satu kalimat premis mencampur dua keadaan (mis. tokoh berdiri di ruang gelap lalu terbangun dari tidur), pecah menjadi dua shot dengan dua lokasi berbeda.",
    "PRINSIP SKILL TERPILIH:",
    ...skills.map((skill) => `- ${skill.name}: ${skill.prompt}`),
    ...(input.stage ? [buildStageInstruction(input.stage, input)] : []),
  ].join("\n");
}

function responsePreview(text: string): string {
  const clean = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "(kosong)";
  return clean.length > 160 ? `${clean.slice(0, 160)}…` : clean;
}

/**
 * Parse a browser-LLM answer tolerantly. A rejected answer is written next to
 * the app logs so the exact text that broke parsing can be inspected later.
 */
function readSessionPayload(text: string, label: string): any {
  const parsed = parseDirectorJson(text);
  if (parsed.ok) {
    if (parsed.repaired) {
      console.log(`[Director] json repaired label=${label} length=${parsed.text.length}`);
    }
    return parsed.value;
  }
  const detail = parsed.error || "JSON tidak valid.";
  console.log(
    `[Director] json rejected label=${label} length=${text.length} error=${detail} context=${jsonErrorContext(
      parsed.text || text,
      parsed.position
    )}`
  );
  persistDirectorFailure(label, text, detail);
  throw new Error(
    `Sesi browser tidak mengembalikan JSON yang bisa dibaca (${detail}). Jawaban diterima: "${responsePreview(text)}"`
  );
}

function persistDirectorFailure(label: string, text: string, error: string): void {
  try {
    const dataRoot = path.join(process.env.PORTABLE_EXECUTABLE_DIR || process.cwd(), "Data");
    const logsDir = path.join(dataRoot, "logs", "director");
    fs.mkdirSync(logsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(logsDir, `session-${label}-${stamp}.txt`);
    fs.writeFileSync(
      file,
      `# Director session failure\nlabel: ${label}\nerror: ${error}\nlength: ${text.length}\n\n${text}`,
      "utf-8"
    );
    console.log(`[Director] failure saved to ${file}`);
  } catch (writeError: any) {
    console.log(`[Director] failed to save session payload: ${writeError?.message || writeError}`);
  }
}

export async function generateDirectorData(
  input: DirectorGenerateInput,
  sessionRunner?: (prompt: string, accountId: string) => Promise<string>
): Promise<DirectorGenerateResult> {
  const usesSession = input.mode === "session" && Boolean(input.accountId) && Boolean(sessionRunner);

  // Stage revisions never fall back to the deterministic generator: that result
  // would overwrite the user's own writing without them noticing.
  if (input.stage) {
    const stage = input.stage;
    if (usesSession) {
      try {
        const text = await sessionRunner!(buildDirectorPrompt(input), input.accountId!);
        const parsed = readSessionPayload(text, `stage-${stage}`);
        const patch = normalizeStagePayload(stage, parsed, input);
        if (!hasStagePatchContent(patch)) {
          throw new Error("Sesi tidak mengembalikan field yang bisa dipakai untuk tahap ini.");
        }
        return { patch, stage, engine: "browser-session" };
      } catch (error: any) {
        const message = error?.message || String(error);
        console.log(`[Director] session failed stage=${stage} error=${message}`);
        return {
          patch: undefined,
          stage,
          engine: "local-rules",
          sessionError: message,
        };
      }
    }

    const episodeNumber = Number(input.episodeSnapshot?.number) || 1;
    return {
      patch: sliceStagePatch(stage, generateLocalDirectorData(input), episodeNumber),
      stage,
      engine: "local-rules",
    };
  }

  const local = generateLocalDirectorData(input);
  if (usesSession) {
    try {
      const text = await sessionRunner!(buildDirectorPrompt(input), input.accountId!);
      const parsed = readSessionPayload(text, "full");
      const data = normalizeDirectorData(parsed, input);
      data.lastGeneration = { engine: "browser-session", at: Date.now() };
      return { data, engine: "browser-session" };
    } catch (error: any) {
      const message = error?.message || String(error);
      console.log(`[Director] session failed stage=full error=${message}`);
      return {
        data: local,
        engine: "local-rules",
        sessionError: message,
      };
    }
  }
  return { data: local, engine: "local-rules" };
}
