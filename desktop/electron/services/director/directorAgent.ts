import { getDirectorSkills, DEFAULT_DIRECTOR_SKILL_IDS } from "./skillRegistry.js";
import {
  characterNameKey,
  dedupeCharacterNames,
  dedupeCharacterRecords,
  isRoleLabelName,
  isSameCharacterName,
  normalizeCharacterName,
} from "../../../../shared/directorCharacters.js";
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

function normalizeScene(raw: any, index: number, total: number, targetSeconds: number, fallback?: DirectorScene): DirectorScene {
  const duration =
    Number.isFinite(Number(raw?.durationSeconds)) && Number(raw.durationSeconds) >= 1
      ? Math.min(30, Number(raw.durationSeconds))
      : Math.max(1, Math.round(targetSeconds / Math.max(1, total)));
  const shotTypes: DirectorShotType[] = ["Wide", "Close-up", "Medium", "Drone", "POV", "Over-the-shoulder"];
  return {
    id: cleanText(raw?.id, fallback?.id || `sc-${index + 1}`, 80),
    shotNumber: Number.isFinite(Number(raw?.shotNumber)) ? Number(raw.shotNumber) : index + 1,
    shotType: shotTypes.includes(raw?.shotType) ? raw.shotType : fallback?.shotType || "Medium",
    camera: cleanText(raw?.camera, fallback?.camera || "Fixed, 50mm", 200),
    location: cleanText(raw?.location, fallback?.location || "Lokasi utama", 200),
    characters: Array.isArray(raw?.characters)
      ? dedupeCharacterNames(raw.characters.filter((name: any) => typeof name === "string" && name.trim())).slice(0, 8)
      : fallback?.characters || [],
    action: cleanText(raw?.action, fallback?.action || "", 2000),
    narration: cleanText(raw?.narration, fallback?.narration || "", 1000),
    visualPrompt: cleanText(raw?.visualPrompt, fallback?.visualPrompt || "", 2000),
    sfxCue: cleanText(raw?.sfxCue, fallback?.sfxCue || "", 200),
    bgmCue: cleanText(raw?.bgmCue, fallback?.bgmCue || "", 200),
    durationSeconds: duration,
  };
}

function localEpisode(
  input: DirectorGenerateInput,
  episodeNumber: number,
  totalEpisodes: number,
  allCharacters: DirectorCharacter[]
): DirectorEpisode {
  const target = Math.max(15, Math.min(600, Math.round(input.targetEpisodeSeconds || 60)));
  const concept = cleanText(input.concept, "Seorang tokoh menemukan kebohongan yang mengubah hidupnya.", 1000);
  const quotes = extractQuotesFromText(concept);
  const sentences = extractSentencesFromText(concept);

  const char1 = allCharacters[0]?.name || "Tokoh Utama";
  const char2 = allCharacters[1]?.name || "Penantang";
  const char3 = allCharacters[2]?.name || "Saksi";
  const knownNames = new Set(allCharacters.map((character) => characterNameKey(character.name)));
  // Role labels are never people: only tag characters that really exist.
  const tagCharacters = (names: string[]) => {
    const tagged = dedupeCharacterNames(names.filter((name) => knownNames.has(characterNameKey(name))));
    return tagged.length ? tagged : [char1];
  };

  const escalation = ["tekanan awal", "harga yang naik", "keputusan yang tidak bisa dibatalkan"][episodeNumber % 3];

  // In cinematography and AI video generation (Kling/Wan/Veo/Sora), 1 video generation = 1 shot of 3-5s.
  // A dynamic 60s vertical short drama requires 10-14 dynamic camera shots, NOT 6 flat shots.
  const shotTemplates: Array<{
    type: DirectorShotType;
    camera: string;
    location: string;
    characters: string[];
    baseDuration: number;
    actionDesc: (sentence?: string) => string;
    narrationText: (quote?: string) => string;
    sfx: string;
    bgm: string;
  }> = [
    {
      type: "Wide",
      camera: "35mm handheld follow, tempo cepat",
      location: "Area utama / Koridor krisis",
      characters: [char1],
      baseDuration: 4,
      actionDesc: (s) =>
        s
          ? `${char1} membuka situasi genting: ${s}. Kamera handheld bergerak cepat menangkap urgensi tanpa eksposisi lambat.`
          : `Hook 0-3 detik langsung ke aksi: ${char1} melangkah tergesa menghadapi situasi darurat tanpa eksposisi lambat.`,
      narrationText: (q) => q || `${char1}: "Waktuku tidak banyak sebelum semua ini terbongkar."`,
      sfx: "Suara langkah tergesa / hembusan angin pintu terbuka",
      bgm: "Low tension drone pulsing",
    },
    {
      type: "Medium",
      camera: "50mm tracking shot, sudut dinamis",
      location: "Pintu masuk ruangan pertemuan",
      characters: [char1],
      baseDuration: 3,
      actionDesc: (s) =>
        s
          ? `${char1} bergerak mendekat dengan waspada saat ${s}. Langkah terhenti melihat sesuatu di depan.`
          : `${char1} mendorong pintu dan mendapati ${char2} telah menunggunya dengan ekspresi mengancam.`,
      narrationText: (q) => q || "",
      sfx: "Pintu berderit tajam / derap langkah berhenti mendadak",
      bgm: "Bass pulse meningkat perlahan",
    },
    {
      type: "Close-up",
      camera: "85mm static, shallow depth of field fokus mata",
      location: "Ruang pertemuan",
      characters: [char1],
      baseDuration: 3,
      actionDesc: (s) =>
        s
          ? `Kamera mengunci tatapan ${char1}, pupil melebar syok dan napas tertahan menyadari ${s}.`
          : `${char1} menahan napas syok, pupil melebar melihat situasi yang di luar dugaannya.`,
      narrationText: (q) => q || "",
      sfx: "Detak jantung satu ketukan berat / hening tegang",
      bgm: "Sub-bass rumble hening",
    },
    {
      type: "POV",
      camera: "40mm handheld rack focus ke bukti",
      location: "Meja konfrontasi",
      characters: [char1, char2],
      baseDuration: 2,
      actionDesc: (s) =>
        s
          ? `Sudut pandang subjektif ${char1}: Mengamati objek dan bukti krusial terkait ${s}.`
          : `Sudut pandang ${char1}: Berkas dokumen dan bukti rahasia terbentang di atas meja.`,
      narrationText: (q) => q || "",
      sfx: "Kertas bergeser / tamparan dokumen di meja",
      bgm: "Tension riser",
    },
    {
      type: "Over-the-shoulder",
      camera: "50mm over-shoulder dolly in",
      location: "Meja konfrontasi",
      characters: [char2, char1],
      baseDuration: 4,
      actionDesc: (s) =>
        s
          ? `Dari balik bahu ${char1}, ketegangan memuncak saat menghadapi konsekuensi: ${s}. Suasana semakin menekan.`
          : `Dari balik bahu ${char1}, ${char2} tersenyum sinis sambil meletakkan pena dan mengajukan ultimatum.`,
      narrationText: (q) => q || `${char2}: "Tanda tangani sekarang, atau kau kehilangan segalanya."`,
      sfx: "Pena diketukkan ke meja",
      bgm: "Menacing synth drone",
    },
    {
      type: "Medium",
      camera: "40mm two-shot medium konfrontasi",
      location: "Meja konfrontasi",
      characters: [char1, char2],
      baseDuration: 3,
      actionDesc: (s) =>
        s
          ? `${char1} menolak mundur dan mengambil sikap tegas menghadapi ${s}. Jarak konfrontasi kian merapat.`
          : `Kedua tokoh saling menatap tajam dari seberang meja. Jarak tegang tanpa ada yang mau mundur.`,
      narrationText: (q) => q || `${char1}: "Kau pikir aku datang tanpa persiapan?"`,
      sfx: "Suara dengung tegang / napas berat",
      bgm: "Staccato strings rhythmic",
    },
    {
      type: "Close-up",
      camera: "100mm macro fokus mikro-ekspresi",
      location: "Meja konfrontasi",
      characters: [char2],
      baseDuration: 3,
      actionDesc: (s) =>
        s
          ? `Kamera menangkap perubahan mikro pada raut muka lawan, keyakinannya mulai goyah saat ${char1} bertindak.`
          : `Senyum percaya diri ${char2} mendadak goyah, alisnya berkerut menyadari ada yang salah.`,
      narrationText: (q) => q || "",
      sfx: "Hening menusuk",
      bgm: "Tension drone crescendo",
    },
    {
      type: "POV",
      camera: "35mm Dutch tilt, sudut miring dramatis",
      location: "Sisi ruangan",
      characters: [char3, char1],
      baseDuration: 2,
      actionDesc: (s) =>
        s
          ? `Sudut miring dramatis (Dutch tilt): Menyaksikan dari samping ketegangan batin saat situasi ${s} kian runyam.`
          : `Sudut pandang ${char3} di sudut ruangan: tangan gemetar menyaksikan perdebatan berbahaya ini.`,
      narrationText: (q) => q || `${char3}: "Hentikan... kalian berdua bisa hancur!"`,
      sfx: "Gesekan kursi mundur",
      bgm: "Suspenseful cello tremolo",
    },
    {
      type: "Medium",
      camera: "50mm whip pan cepat ke tangan",
      location: "Meja konfrontasi",
      characters: [char1],
      baseDuration: 3,
      actionDesc: (s) =>
        s
          ? `${char1} melakukan manuver tak terduga yang membalikkan keadaan terkait ${s}.`
          : `${char1} membanting bukti rekaman tandingan tepat di hadapan ${char2}.`,
      narrationText: (q) => q || `${char1}: "Buka matamu dan dengarkan ini baik-baik."`,
      sfx: "Gebrakan meja keras / rekaman audio berputar",
      bgm: "Impact boom hit",
    },
    {
      type: "Close-up",
      camera: "85mm extreme close-up bibir dan tatapan",
      location: "Meja konfrontasi",
      characters: [char2],
      baseDuration: 3,
      actionDesc: (s) =>
        s
          ? `Keringat dingin mengucur dan rahang mengeras saat tak mampu membantah kebenaran dari ${s}.`
          : `${char2} membeku. Keringat dingin menetes di pelipisnya saat menyadari posisinya berbalik total.`,
      narrationText: (q) => q || `${char2}: "Dari mana kau mendapatkan berkas itu?!"`,
      sfx: "Nafas tersengal",
      bgm: "High pitch eerie string",
    },
    {
      type: "Medium",
      camera: "35mm slow push-out, ruang terasa mencekam",
      location: "Ruang pertemuan",
      characters: [char1, char2, char3],
      baseDuration: 3,
      actionDesc: (s) =>
        s
          ? `Kamera bergerak mundur perlahan, memperlihatkan atmosfer sunyi mencekam saat ${char1} menguasai keadaan.`
          : `Situasi berbalik 180 derajat. ${char1} berdiri tegak, sementara ${char2} terpuruk di kursinya.`,
      narrationText: (q) => q || "",
      sfx: "Langkah kaki mendekat di luar lorong",
      bgm: "Building climax tension",
    },
    {
      type: "Close-up",
      camera: "100mm crash zoom cepat ke tatapan",
      location: "Pintu keluar",
      characters: [char1],
      baseDuration: 4,
      actionDesc: (s) =>
        s
          ? `Tiba-tiba situasi berbalik drastis tak terduga! Crash zoom ke mata ${char1} yang terbelalak menatap ancaman baru terkait ${s}. Freeze frame di titik krisis!`
          : `Tiba-tiba pintu belakang terbuka keras. Seseorang tak terduga muncul! ${char1} menoleh syok. Freeze frame tepat di titik kritis!`,
      narrationText: (q) =>
        episodeNumber < totalEpisodes
          ? `Handoff ke Episode ${episodeNumber + 1}: Siapa sosok misterius di balik pintu?`
          : "Resolusi dramatis akhir serial.",
      sfx: "Ledakan pintu dibuka keras / string staccato cliffhanger hit",
      bgm: "Dramatic cliffhanger sting crescendo hening mendadak",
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
  const durations = activeShots.map((s, idx) => {
    if (idx === activeShots.length - 1) {
      return Math.max(2, target - accumulated);
    }
    const d = Math.max(2, Math.min(6, Math.round(s.baseDuration * factor)));
    accumulated += d;
    return d;
  });

  const scenes: DirectorScene[] = activeShots.map((tmpl, index) => {
    const activeChar = allCharacters.find((c) => isSameCharacterName(c.name, tmpl.characters[0])) || allCharacters[0];
    const charVisual = activeChar?.visualAnchor
      ? `[Subjek: ${activeChar.name} (${activeChar.visualAnchor}, pakaian: ${activeChar.wardrobe || "pakaian formal"})]`
      : `[Subjek: ${tmpl.characters.join(" & ")}]`;

    const progress = activeShots.length > 1 ? index / (activeShots.length - 1) : 0;
    const sentenceIndex = sentences.length > 0
      ? Math.min(sentences.length - 1, Math.floor(progress * sentences.length))
      : 0;
    const currentSentence = sentences[sentenceIndex] || "";
    const actionText = tmpl.actionDesc(currentSentence);

    const quoteIndex = quotes.length > 0
      ? Math.min(quotes.length - 1, Math.floor(progress * quotes.length))
      : 0;
    const narrationText = tmpl.narrationText(
      quotes.length > 0 && (index === 0 || index === activeShots.length - 2 || index === activeShots.length - 1)
        ? quotes[quoteIndex]
        : undefined
    );

    return {
      id: `ep${episodeNumber}-sc${index + 1}`,
      shotNumber: index + 1,
      shotType: tmpl.type,
      camera: tmpl.camera,
      location: tmpl.location,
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
      sfxCue: tmpl.sfx,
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
    if (sc.narration) lines.push(`DIALOG / VO: ${sc.narration}`);
    if (sc.sfxCue) lines.push(`SFX: ${sc.sfxCue}`);
    return lines.join("\n");
  });

  const screenplay = [
    `# ${episodeNumber === 1 ? "EPISODE 1: PEMBUKAAN" : `EPISODE ${episodeNumber}`}`,
    `LOGLINE: ${concept.slice(0, 180)} (${escalation})`,
    `HOOK 0-3 DETIK: ${char1} langsung menghadapi situasi darurat tanpa eksposisi lambat.`,
    "",
    "---",
    "",
    shotBlocks.join("\n\n"),
    "",
    "---",
    `HANDOFF KONTINUITAS: ${
      episodeNumber < totalEpisodes
        ? `Layar freeze pada reaksi syok ${char1}. Dioper ke detik 0 Episode ${episodeNumber + 1}.`
        : "Resolusi dramatis akhir serial."
    }`,
  ].join("\n");

  return {
    id: `ep-${episodeNumber}`,
    number: episodeNumber,
    title: episodeNumber === 1 ? "Pembukaan" : episodeNumber === totalEpisodes ? "Keputusan" : `Eskalasi ${episodeNumber}`,
    logline: `${concept.slice(0, 180)} (${escalation})`,
    hook:
      episodeNumber === 1
        ? `Mulai saat konflik sudah berjalan: ${char1} langsung menghadapi situasi darurat tanpa eksposisi.`
        : `Buka tepat melanjutkan akhir Episode ${episodeNumber - 1}, tanpa rekap.`,
    screenplay,
    handoffState:
      episodeNumber < totalEpisodes
        ? `Layar freeze pada reaksi syok ${char1}. Dioper ke detik 0 Episode ${episodeNumber + 1}.`
        : "Resolusi dramatis akhir serial.",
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
            ? episode.scenes.slice(0, 30).map((scene: any, i: number) =>
                normalizeScene(
                  scene,
                  i,
                  episode.scenes.length,
                  input.targetEpisodeSeconds || 60,
                  fallback.scenes[i % fallback.scenes.length]
                )
              )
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
    targetEpisodeSeconds: Math.max(15, Math.min(600, input.targetEpisodeSeconds || 60)),
    activeEpisodeId: episodes[0].id,
    characters: uniqueCharacters,
    episodes,
    skills,
    lastGeneration: { engine: "browser-session", at: Date.now() },
  };
}

export function buildDirectorPrompt(input: DirectorGenerateInput): string {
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
              location: "Interior/Exterior spesifik",
              characters: ["Nama Tokoh"],
              action: "Deskripsi aksi konkret adegan (awal -> eskalasi -> titik henti)",
              narration: "Dialog atau voiceover karakter",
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
    "8. FORMAT SCREENPLAY / NASKAH: Format penulisin screenplay harus memisahkan setiap shot dengan BARIS KOSONG (pemisah paragraf) agar rapi dan mudah dibaca:\n[SHOT 1: LOKASI - TIPE_SHOT]\nKAMERA: ... | DURASI: ...s\nKARAKTER: ...\nAKSI: ...\nDIALOG / VO: ...\nSFX: ...\n\n[SHOT 2: LOKASI - TIPE_SHOT]\nKAMERA: ...\n...\n(Wajib ada 1 baris kosong pemisah antar shot!).",
    "9. PROGRESI SHOT & ANTI-DUPLIKASI: Setiap shot harus merekam aksi fisik, framing kamera, dan perkembangan emosi yang BERBEDA dan PROGRESIF mengikuti alur cerita (Hook -> Reaksi -> Observasi Detail -> Konfrontasi -> Titik Balik -> Cliffhanger). DILARANG KERAS menduplikasi atau mengulang deskripsi aksi atau shot yang sama!",
    "PRINSIP SKILL TERPILIH:",
    ...skills.map((skill) => `- ${skill.name}: ${skill.prompt}`),
  ].join("\n");
}

export async function generateDirectorData(
  input: DirectorGenerateInput,
  sessionRunner?: (prompt: string, accountId: string) => Promise<string>
): Promise<DirectorGenerateResult> {
  const local = generateLocalDirectorData(input);
  if (input.mode === "session" && input.accountId && sessionRunner) {
    try {
      const text = await sessionRunner(buildDirectorPrompt(input), input.accountId);
      const match = text.match(/\{[\s\S]*\}/);
      if (!match) throw new Error("Sesi browser tidak mengembalikan JSON.");
      const parsed = JSON.parse(match[0]);
      const data = normalizeDirectorData(parsed, input);
      data.lastGeneration = { engine: "browser-session", at: Date.now() };
      return { data, engine: "browser-session" };
    } catch (error: any) {
      return {
        data: local,
        engine: "local-rules",
        sessionError: error?.message || String(error),
      };
    }
  }
  return { data: local, engine: "local-rules" };
}
