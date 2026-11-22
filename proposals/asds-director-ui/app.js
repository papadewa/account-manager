// ASDS Director UI v3 — proposal, fully isolated.
// No imports, no IPC, no network. Edits live in this browser's localStorage.

const PROJECT = {
  title: "Warisan Terkunci",
  totalEpisodes: 24,
  styleAnchor: "sinematik",
  maxShotSeconds: 8,
  hookSeconds: 3,
  defaultTarget: 72,
};

const PROJECT_META = {
  concept:
    "Nadia menikah untuk menyelamatkan nama ayahnya, lalu menemukan berkas tanah ayahnya di laci suaminya dengan tanda tangan yang mustahil.",
  genre: "Drama keluarga",
  audience: "Wanita 18–34",
  tone: "Dingin, tertahan, cepat",
  visualStyle: "Sinematik realistis, kontras hangat, 9:16 vertikal",
};

const STORE_KEY = "asds-director-ui:data:v3";
const LEGACY_KEYS = ["asds-director-ui:data:v2"];
const SHOT_TYPES = ["Wide", "Close-up", "Medium", "Drone", "POV", "Over-the-shoulder"];
const SKILLS = [
  "short-drama-develop",
  "short-drama-write",
  "short-drama-storyboard",
  "short-drama-video-prompts",
  "short-drama-edit",
];

const FILTERS = {
  over: {
    label: `shot melewati ${PROJECT.maxShotSeconds} dtk`,
    test: (shot) => Number(shot.dur) > PROJECT.maxShotSeconds,
  },
  action: {
    label: "shot tanpa aksi adegan",
    test: (shot) => !shot.action || !shot.action.trim(),
  },
  noprompt: {
    label: "shot tanpa prompt",
    test: (shot) => !shot.prompt || !shot.prompt.trim(),
  },
  thin: {
    label: "prompt belum lengkap",
    test: (shot) =>
      Boolean(shot.prompt && shot.prompt.trim()) &&
      (!/9\s*:\s*16/.test(shot.prompt) || !new RegExp(PROJECT.styleAnchor, "i").test(shot.prompt)),
  },
  hook: {
    label: "shot pembuka hook",
    test: (shot, index) => index === 0,
  },
  coverage: {
    label: "shot di luar peta beat",
    test: (shot, index) => !coverageOf(currentEpisode()).covered.has(index),
  },
};

const state = {
  mode: "director",
  episode: 0,
  shot: 0,
  tab: "pacing",
  filter: null,
  compare: [0, 1],
  sheetEpisode: 0,
  playhead: null,
  playing: false,
};

const history = { stack: [], index: -1 };
let lastPush = 0;

/* ---------- data ---------- */

function cloneSeed() {
  return JSON.parse(JSON.stringify(SEED_EPISODES));
}

function str(value) {
  return typeof value === "string" ? value : "";
}

function nameList(value) {
  if (Array.isArray(value)) return value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim());
  if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter(Boolean);
  return [];
}

function safeDuration(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 4;
  return Math.max(1, Math.min(60, Math.round(parsed)));
}

function normalizeEpisode(raw, index) {
  const episode = raw && typeof raw === "object" ? raw : {};
  const shots = Array.isArray(episode.shots) ? episode.shots : [];
  const script = Array.isArray(episode.script) ? episode.script : [];
  const beats = Array.isArray(episode.beats) ? episode.beats : [];
  return {
    number: Number.isFinite(Number(episode.number)) && Number(episode.number) > 0 ? Number(episode.number) : index + 1,
    title: str(episode.title) || `Episode ${index + 1}`,
    cliffhanger: Boolean(episode.cliffhanger),
    logline: str(episode.logline),
    targetSeconds: Number(episode.targetSeconds) > 0 ? Math.round(Number(episode.targetSeconds)) : PROJECT.defaultTarget,
    shots: shots.map((shot) => {
      const source = shot && typeof shot === "object" ? shot : {};
      return {
        type: SHOT_TYPES.includes(source.type) ? source.type : "Medium",
        dur: safeDuration(source.dur),
        camera: str(source.camera),
        loc: str(source.loc),
        chars: nameList(source.chars),
        props: nameList(source.props),
        action: str(source.action),
        prompt: str(source.prompt),
        promptParts: source.promptParts && typeof source.promptParts === "object" ? { ...source.promptParts } : {},
        sfx: str(source.sfx),
        bgm: str(source.bgm),
        lastFrameReference: str(source.lastFrameReference),
      };
    }),
    script: script
      .filter((block) => block && typeof block === "object" && typeof block.text === "string")
      .map((block) => ({ kind: str(block.kind) || "action", text: block.text })),
    beats: beats
      .filter((beat) => beat && typeof beat === "object")
      .map((beat, beatIndex) => ({
        id: str(beat.id) || `b${beatIndex + 1}`,
        label: str(beat.label) || `Beat ${beatIndex + 1}`,
        from: Math.max(0, Number(beat.from) || 0),
        to: Math.max(0, Number(beat.to) || 0),
        shots: Array.isArray(beat.shots) ? beat.shots.filter((value) => Number.isFinite(Number(value))).map(Number) : [],
      })),
  };
}

function normalizeAll(rawList) {
  const list = Array.isArray(rawList) ? rawList : [];
  const normalized = list
    .filter((episode) => episode && typeof episode === "object")
    .map((episode, index) => normalizeEpisode(episode, index));
  return normalized.length ? normalized : cloneSeed().map((episode, index) => normalizeEpisode(episode, index));
}

function loadData() {
  const keys = [STORE_KEY, ...LEGACY_KEYS];
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return normalizeAll(parsed);
    } catch {
      /* corrupt store falls back to the next source, then to the sample */
    }
  }
  return normalizeAll(cloneSeed());
}

let EPISODES = loadData();

let savedTimer = 0;
function persist(announce = true) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(EPISODES));
  } catch {
    /* storage full or blocked: the UI keeps working in memory */
  }
  if (!announce) return;
  const label = document.getElementById("saveState");
  if (!label) return;
  label.textContent = "tersimpan";
  window.clearTimeout(savedTimer);
  savedTimer = window.setTimeout(() => {
    label.textContent = "tersimpan di browser";
  }, 1400);
}

/* ---------- history (undo / redo) ---------- */

function syncHistoryButtons() {
  const undo = document.getElementById("undoBtn");
  const redo = document.getElementById("redoBtn");
  if (undo) undo.disabled = history.index <= 0;
  if (redo) redo.disabled = history.index >= history.stack.length - 1;
}

function commitHistory(force = false) {
  const now = Date.now();
  if (!force && now - lastPush < 500) return;
  lastPush = now;
  const snapshot = JSON.stringify(EPISODES);
  if (history.stack[history.index] === snapshot) return;
  history.stack = history.stack.slice(0, history.index + 1);
  history.stack.push(snapshot);
  if (history.stack.length > 80) history.stack.shift();
  history.index = history.stack.length - 1;
  syncHistoryButtons();
}

function restoreSnapshot() {
  try {
    EPISODES = normalizeAll(JSON.parse(history.stack[history.index]));
  } catch {
    return;
  }
  lastPush = 0;
  clampSelection();
  stopPlay(true);
  persist(false);
  renderAll();
  syncHistoryButtons();
}

function undo() {
  if (history.index <= 0) return;
  history.index -= 1;
  restoreSnapshot();
}

function redo() {
  if (history.index >= history.stack.length - 1) return;
  history.index += 1;
  restoreSnapshot();
}

/* ---------- small helpers ---------- */

function esc(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function currentEpisode() {
  return EPISODES[state.episode] || EPISODES[0];
}

function targetOf(episode) {
  return Number(episode.targetSeconds) > 0 ? Number(episode.targetSeconds) : PROJECT.defaultTarget;
}

function totalDuration(episode) {
  return episode.shots.reduce((sum, shot) => sum + (Number(shot.dur) || 0), 0);
}

function shotStart(episode, index) {
  return episode.shots.slice(0, index).reduce((sum, shot) => sum + (Number(shot.dur) || 0), 0);
}

function timecode(seconds) {
  const safe = Math.max(0, Math.round(seconds));
  return `${pad2(Math.floor(safe / 60))}:${pad2(safe % 60)}`;
}

function averageDuration(episode) {
  const count = episode.shots.length;
  return count ? totalDuration(episode) / count : 0;
}

function longestShot(episode) {
  return episode.shots.reduce(
    (best, shot, index) =>
      !best || Number(shot.dur) > best.dur ? { number: index + 1, dur: Number(shot.dur) || 0 } : best,
    null,
  );
}

function episodeHookOk(episode) {
  const first = episode.shots[0];
  return Boolean(first && first.chars.length > 0);
}

function promptReady(episode) {
  return episode.shots.filter(
    (shot) =>
      shot.prompt &&
      shot.prompt.trim() &&
      /9\s*:\s*16/.test(shot.prompt) &&
      new RegExp(PROJECT.styleAnchor, "i").test(shot.prompt),
  ).length;
}

function shotFlags(shot) {
  const flags = [];
  if (Number(shot.dur) > PROJECT.maxShotSeconds) {
    flags.push({ kind: "fail", text: `${shot.dur} dtk melewati batas ${PROJECT.maxShotSeconds} dtk untuk vertikal` });
  } else if (Number(shot.dur) < 2) {
    flags.push({ kind: "warn", text: `${shot.dur} dtk terlalu pendek untuk satu shot` });
  }
  if (!shot.prompt || !shot.prompt.trim()) {
    flags.push({ kind: "fail", text: "prompt video belum diisi" });
  } else {
    if (!/9\s*:\s*16/.test(shot.prompt)) flags.push({ kind: "warn", text: "prompt tanpa rasio 9:16" });
    if (!new RegExp(PROJECT.styleAnchor, "i").test(shot.prompt)) flags.push({ kind: "warn", text: "prompt tanpa anchor gaya" });
  }
  if (!shot.action || !shot.action.trim()) flags.push({ kind: "warn", text: "aksi adegan belum ditulis" });
  if (!shot.loc || !shot.loc.trim()) flags.push({ kind: "warn", text: "lokasi shot belum diisi" });
  if (!shot.chars.length) flags.push({ kind: "warn", text: "tidak ada tokoh tercatat" });
  return flags;
}

/* ---------- derived: checks, stages, coverage, continuity ---------- */

function episodeChecks(episode) {
  const total = totalDuration(episode);
  const target = targetOf(episode);
  const delta = total - target;
  const tolerance = Math.max(3, Math.round(target * 0.08));
  const first = episode.shots[0];
  const longest = longestShot(episode);
  const promptGaps = episode.shots.length - promptReady(episode);
  const coverage = coverageOf(episode);
  const coverageState = !coverage.beats.length
    ? "warn"
    : coverage.uncoveredBeats.length || coverage.orphanShots.length
      ? "warn"
      : "pass";

  return [
    {
      state: !episode.shots.length ? "fail" : Math.abs(delta) <= tolerance ? "pass" : Math.abs(delta) <= Math.max(6, target * 0.2) ? "warn" : "fail",
      text: !episode.shots.length
        ? "Belum ada shot untuk dihitung."
        : `Durasi total ${total} dtk terhadap target episode ${target} dtk.`,
      tag: !episode.shots.length ? "kosong" : delta === 0 ? "tepat" : `${delta > 0 ? "+" : ""}${delta} dtk`,
    },
    {
      state: first && first.chars.length > 0 ? "pass" : "warn",
      text: first
        ? `Hook ${PROJECT.hookSeconds} detik pertama ${first.chars.length > 0 ? "memuat tokoh" : "hanya pemandangan — belum ada tokoh atau konflik"}.`
        : "Hook belum punya shot pembuka.",
      tag: first && first.chars.length > 0 ? "lulus" : "catatan",
      filter: "hook",
    },
    {
      state: longest && longest.dur > PROJECT.maxShotSeconds ? "fail" : "pass",
      text: longest
        ? `Shot terpanjang ${longest.dur} dtk (shot ${pad2(longest.number)})${longest.dur > PROJECT.maxShotSeconds ? " — melewati batas 8 dtk" : " — di dalam batas"}.`
        : "Belum ada shot.",
      tag: longest && longest.dur > PROJECT.maxShotSeconds ? "gagal" : "lulus",
      filter: longest && longest.dur > PROJECT.maxShotSeconds ? "over" : undefined,
    },
    {
      state: episode.cliffhanger ? "pass" : "warn",
      text: episode.cliffhanger ? "Shot terakhir menahan penonton ke episode berikutnya." : "Belum ada cliffhanger di shot terakhir.",
      tag: episode.cliffhanger ? "lulus" : "catatan",
    },
    {
      state: promptGaps === 0 ? "pass" : "warn",
      text: promptGaps === 0 ? "Semua prompt memuat rasio 9:16 dan anchor gaya." : `${promptGaps} prompt belum lengkap (rasio 9:16 atau anchor gaya).`,
      tag: promptGaps === 0 ? "lulus" : "catatan",
      filter: promptGaps === 0 ? undefined : "thin",
    },
    {
      state: coverageState,
      text: !coverage.beats.length
        ? "Episode ini belum punya peta beat, jadi cakupan naskah tidak bisa diperiksa."
        : `${coverage.beats.length} beat naskah; ${coverage.beats.length - coverage.uncoveredBeats.length} tercakup shot; ${coverage.orphanShots.length} shot di luar beat.`,
      tag: coverageState === "pass" ? "lulus" : "catatan",
      filter: coverageState === "pass" ? undefined : "coverage",
    },
  ];
}

function buildStages(episode) {
  const target = targetOf(episode);
  const total = totalDuration(episode);
  const written = EPISODES.filter((item) => item.script.length || item.shots.length).length;
  const cast = new Set(EPISODES.flatMap((item) => item.shots.flatMap((shot) => shot.chars)));
  const hooks = EPISODES.filter(episodeHookOk).length;
  const overlong = episode.shots.filter((shot) => Number(shot.dur) > PROJECT.maxShotSeconds);
  const emptyAction = episode.shots.filter((shot) => !shot.action || !shot.action.trim());
  const missingPrompts = episode.shots.filter((shot) => !shot.prompt || !shot.prompt.trim());
  const thinPrompts = episode.shots.length - missingPrompts.length - promptReady(episode);
  const delta = Math.abs(total - target);
  const coverage = coverageOf(episode);

  const developState =
    written >= PROJECT.totalEpisodes ? (cast.size >= 4 ? "pass" : "warn") : written > 0 ? "warn" : "fail";

  const writeState = !episode.script.length
    ? "fail"
    : episodeHookOk(episode) && episode.cliffhanger
      ? "pass"
      : "warn";

  const storyboardState = !episode.shots.length ? "idle" : overlong.length || emptyAction.length ? "fail" : "pass";

  const videoState = !episode.shots.length
    ? "idle"
    : missingPrompts.length
      ? "fail"
      : thinPrompts > 0
        ? "warn"
        : "pass";

  const editState = !episode.shots.length ? "idle" : delta <= 3 ? "pass" : delta <= 9 ? "warn" : "fail";

  return [
    {
      no: "01",
      title: "Develop",
      state: developState,
      status: statusLabel(developState),
      contract: "Premis, karakter, peta episode, target durasi per episode.",
      gate:
        `${written} dari ${PROJECT.totalEpisodes} episode punya naskah atau shot; ` +
        `${cast.size} karakter muncul; ${hooks} episode punya hook yang bekerja. ` +
        (written >= PROJECT.totalEpisodes ? "Peta serial lengkap." : "Peta serial belum lengkap."),
      panel: "pacing",
      jump: { label: "Buka peta serial", mode: "serial" },
    },
    {
      no: "02",
      title: "Write",
      state: writeState,
      status: statusLabel(writeState),
      contract: "Naskah per episode: hook, satu konflik, cliffhanger.",
      gate: !episode.script.length
        ? "Episode ini belum punya naskah."
        : episodeHookOk(episode) && episode.cliffhanger
          ? "Naskah ada, shot pembuka memuat tokoh, dan cliffhanger tercatat."
          : !episodeHookOk(episode)
            ? "Naskah ada, tapi shot pembuka belum memuat tokoh: hook belum bekerja."
            : "Naskah ada dan hook bekerja, tapi cliffhanger belum ditandai.",
      panel: "script",
      jump: episodeHookOk(episode) ? undefined : { label: "Sorot shot pembuka", filter: "hook" },
    },
    {
      no: "03",
      title: "Storyboard",
      state: storyboardState,
      status: statusLabel(storyboardState),
      contract: `Daftar shot, anggaran durasi, batas ${PROJECT.maxShotSeconds} dtk per shot.`,
      gate: !episode.shots.length
        ? "Belum ada shot di episode ini."
        : overlong.length
          ? `${overlong.length} shot melewati ${PROJECT.maxShotSeconds} dtk. Shot terpanjang ${longestShot(episode).dur} dtk.`
          : emptyAction.length
            ? `${emptyAction.length} shot belum punya aksi adegan.`
            : `${episode.shots.length} shot lengkap dengan lensa, lokasi, dan durasi.`,
      panel: "board",
      jump: overlong.length
        ? { label: `Sorot ${overlong.length} shot panjang`, filter: "over" }
        : emptyAction.length
          ? { label: `Sorot ${emptyAction.length} shot kosong`, filter: "action" }
          : undefined,
    },
    {
      no: "04",
      title: "Video prompt",
      state: videoState,
      status: statusLabel(videoState),
      contract: "Prompt per shot: 9:16, gaya, gerak kamera, frame rujukan.",
      gate: !episode.shots.length
        ? "Belum ada shot untuk diprompt."
        : missingPrompts.length
          ? `${missingPrompts.length} dari ${episode.shots.length} shot tanpa prompt.`
          : thinPrompts > 0
            ? `${thinPrompts} prompt belum memuat rasio 9:16 atau anchor gaya.`
            : `${episode.shots.length} prompt siap dipakai generator video.`,
      panel: "board",
      jump: missingPrompts.length
        ? { label: `Sorot ${missingPrompts.length} shot tanpa prompt`, filter: "noprompt" }
        : thinPrompts > 0
          ? { label: `Sorot ${thinPrompts} prompt tipis`, filter: "thin" }
          : undefined,
    },
    {
      no: "05",
      title: "Edit",
      state: editState,
      status: statusLabel(editState),
      contract: `Timeline ${target} dtk, musik, subtitle, ekspor vertikal.`,
      gate: !episode.shots.length
        ? "Belum ada shot untuk disunting."
        : `${total} dtk dirakit dari ${episode.shots.length} shot. ${delta === 0 ? "Tepat pada target." : `${delta} dtk dari target ${target} dtk.`}`,
      panel: "pacing",
      jump: delta > 3 ? { label: "Lihat pacing", mode: "director", tab: "pacing" } : undefined,
    },
  ];
}

function statusLabel(stateValue) {
  if (stateValue === "pass") return "lulus";
  if (stateValue === "warn") return "catatan";
  if (stateValue === "fail") return "gagal";
  return "menunggu";
}

function coverageOf(episode) {
  const beats = (episode.beats || []).map((beat) => ({
    ...beat,
    shots: (beat.shots || []).filter((index) => episode.shots[index]),
  }));
  const covered = new Set(beats.flatMap((beat) => beat.shots));
  const orphanShots = episode.shots.map((_, index) => index).filter((index) => !covered.has(index));
  return { beats, covered, uncoveredBeats: beats.filter((beat) => !beat.shots.length), orphanShots };
}

function continuityOf(episode) {
  const characters = new Map();
  const props = new Map();
  episode.shots.forEach((shot, index) => {
    shot.chars.forEach((name) => {
      if (!characters.has(name)) characters.set(name, []);
      characters.get(name).push(index);
    });
    shot.props.forEach((name) => {
      if (!props.has(name)) props.set(name, []);
      props.get(name).push(index);
    });
  });

  const notes = [];
  characters.forEach((list, name) => {
    list.slice(1).forEach((index, offset) => {
      const previous = list[offset];
      if (!episode.shots[index].lastFrameReference) {
        notes.push({
          kind: "warn",
          index,
          text: `${name} muncul lagi di shot ${pad2(index + 1)} tanpa frame rujukan dari shot ${pad2(previous + 1)}.`,
        });
      }
    });
  });

  const missingProps = episode.shots
    .map((shot, index) => ({ shot, index }))
    .filter((entry) => entry.shot.chars.length && !entry.shot.props.length);
  if (missingProps.length) {
    notes.push({
      kind: "warn",
      index: missingProps[0].index,
      text: `${missingProps.length} shot berisi tokoh tapi belum mencatat properti (shot ${missingProps.map((entry) => pad2(entry.index + 1)).join(", ")}).`,
    });
  }

  const locationRuns = new Map();
  episode.shots.forEach((shot, index) => {
    if (!shot.loc) return;
    if (!locationRuns.has(shot.loc)) locationRuns.set(shot.loc, []);
    locationRuns.get(shot.loc).push(index);
  });

  return { characters, props, notes, locationRuns };
}

/* ---------- render: masthead + reel ---------- */

function renderMasthead() {
  const episode = currentEpisode();
  const written = EPISODES.filter((item) => item.shots.length).length;
  const stages = buildStages(episode);

  document.getElementById("specEpisodes").innerHTML = `${written}<span>/${PROJECT.totalEpisodes}</span>`;
  document.getElementById("specTarget").innerHTML = `${targetOf(episode)}<span>dtk</span>`;
  document.getElementById("specShots").textContent = String(episode.shots.length);
  document.getElementById("reelCount").textContent = `${written} / ${PROJECT.totalEpisodes}`;
  document.getElementById("handoffSub").textContent = `${episode.shots.length} shot · ${totalDuration(episode)} dtk`;
  document.getElementById("handoffNote").textContent =
    stages[2].state === "pass" ? `Gerbang storyboard lulus. ${stages[2].gate}` : `Gerbang storyboard belum lulus. ${stages[2].gate}`;
}

function renderReel() {
  const root = document.getElementById("reelList");
  root.innerHTML = EPISODES.map((episode, index) => {
    const total = totalDuration(episode);
    return `
      <button class="ep" type="button" data-episode="${index}" aria-current="${index === state.episode}">
        <span class="ep__no">${pad2(episode.number)}</span>
        <span>
          <span class="ep__title">${esc(episode.title)}</span>
          <span class="ep__dur">${episode.shots.length} shot · ${total} dtk</span>
        </span>
      </button>`;
  }).join("");

  root.querySelectorAll(".ep").forEach((button) => {
    button.addEventListener("click", () => selectEpisode(Number(button.dataset.episode)));
  });
}

/* ---------- render: stages ---------- */

let openStage = 0;

function renderStages() {
  const root = document.getElementById("stages");
  const stages = buildStages(currentEpisode());

  root.innerHTML = stages
    .map(
      (item, index) => `
      <div class="stage${index === openStage ? " is-open is-current" : ""}" data-stage="${index}">
        <button class="stage__head" type="button" aria-expanded="${index === openStage}">
          <span class="stage__no">${item.no}</span>
          <span class="stage__title">${esc(item.title)}</span>
          <span class="stage__status" data-state="${item.state}">${esc(item.status)}</span>
        </button>
        <div class="stage__body">
          <strong>Kontrak keluaran</strong>
          <p>${esc(item.contract)}</p>
          <strong>Gerbang</strong>
          <p>${esc(item.gate)}</p>
          ${
            item.jump
              ? `<button class="stage__jump" type="button" data-filter="${item.jump.filter || ""}" data-mode="${item.jump.mode || ""}" data-tab="${item.jump.tab || ""}">${esc(item.jump.label)}</button>`
              : ""
          }
        </div>
      </div>`,
    )
    .join("");

  root.querySelectorAll(".stage__head").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest(".stage");
      const index = Number(card.dataset.stage);
      openStage = openStage === index ? -1 : index;
      renderStages();
      const panel = stages[index] && stages[index].panel;
      if (panel) setTab(panel);
    });
  });

  root.querySelectorAll(".stage__jump").forEach((button) => {
    button.addEventListener("click", () => {
      const mode = button.dataset.mode;
      if (mode === "serial") return setMode("serial");
      if (button.dataset.tab) setTab(button.dataset.tab);
      if (button.dataset.filter) setFilter(button.dataset.filter);
    });
  });
}

/* ---------- render: pacing + playback ---------- */

function renderPacing() {
  const episode = currentEpisode();
  const total = totalDuration(episode);
  const target = targetOf(episode);
  const delta = total - target;

  document.getElementById("pacingSummary").textContent = !episode.shots.length
    ? "Episode ini belum punya shot. Tambahkan dari tab Storyboard."
    : `${episode.shots.length} shot, ${total} dtk terhadap target ${target} dtk. ${
        delta === 0 ? "Tepat pada target episode." : `${Math.abs(delta)} dtk ${delta > 0 ? "di atas" : "di bawah"} target.`
      }`;

  const ruler = document.getElementById("ruler");
  if (!episode.shots.length || total <= 0) {
    ruler.innerHTML = "";
    document.getElementById("rulerScale").innerHTML = "";
    state.playhead = null;
    stopPlay(true);
  } else {
    ruler.innerHTML =
      `<div class="hookwindow" style="width:${Math.min(100, (PROJECT.hookSeconds / total) * 100)}%"><span>hook 0–${PROJECT.hookSeconds}</span></div>` +
      episode.shots
        .map(
          (shot, index) => `
        <button class="ruler__seg" type="button" data-shot="${index}" aria-pressed="${index === state.shot}"
          style="flex:0 0 ${(shot.dur / total) * 100}%" title="Shot ${index + 1} — ${esc(shot.type)}, ${shot.dur} dtk">
          <span class="ruler__bar${Number(shot.dur) > PROJECT.maxShotSeconds ? " is-over" : ""}"></span>
          <span class="ruler__no">${pad2(index + 1)}</span>
        </button>`,
        )
        .join("");

    document.getElementById("rulerScale").innerHTML =
      `<span>00:00</span><span>${timecode(total / 2)}</span><span>${timecode(total)}</span>`;

    ruler.querySelectorAll(".ruler__seg").forEach((button) => {
      button.addEventListener("click", () => selectShot(Number(button.dataset.shot)));
    });
  }

  const longest = longestShot(episode);
  const ready = promptReady(episode);
  const metrics = [
    { value: String(total), unit: "dtk", label: "durasi total" },
    { value: averageDuration(episode).toFixed(1).replace(".", ","), unit: "dtk", label: "rata-rata per shot" },
    {
      value: longest ? String(longest.dur) : "—",
      unit: longest ? `dtk · shot ${pad2(longest.number)}` : "",
      label: "shot terpanjang",
    },
    { value: String(ready), unit: `dari ${episode.shots.length}`, label: "prompt siap" },
  ];
  document.getElementById("metrics").innerHTML = metrics
    .map(
      (metric) => `
      <div class="metric">
        <b>${esc(metric.value)}<span>${esc(metric.unit)}</span></b>
        <small>${esc(metric.label)}</small>
      </div>`,
    )
    .join("");

  document.getElementById("checksList").innerHTML = episodeChecks(episode)
    .map(
      (check) => `
      <li data-state="${check.state}">
        <span>${esc(check.text)}</span>
        ${check.filter ? `<button class="check__go" type="button" data-filter="${check.filter}">Sorot</button>` : "<span></span>"}
        <em>${esc(check.tag)}</em>
      </li>`,
    )
    .join("");

  document.querySelectorAll("#checksList .check__go").forEach((button) => {
    button.addEventListener("click", () => setFilter(button.dataset.filter));
  });

  document.getElementById("tabsEpisode").textContent = `EP ${pad2(episode.number)} — ${episode.title}`;
  renderPlayhead();
}

function playIndex(episode, at) {
  let acc = 0;
  for (let index = 0; index < episode.shots.length; index += 1) {
    acc += Number(episode.shots[index].dur) || 0;
    if (at < acc) return index;
  }
  return episode.shots.length - 1;
}

function renderPlayhead() {
  const marker = document.getElementById("playhead");
  const readout = document.getElementById("playReadout");
  const label = document.getElementById("playLabel");
  const button = document.getElementById("playBtn");
  if (!marker || !readout) return;

  const episode = currentEpisode();
  const total = totalDuration(episode);
  const at = state.playhead == null ? 0 : Math.min(state.playhead, total);

  if (!total) {
    marker.hidden = true;
    readout.textContent = "00:00 / 00:00";
    if (button) button.setAttribute("aria-pressed", "false");
    if (label) label.textContent = "Putar";
    return;
  }

  marker.hidden = state.playhead == null && !state.playing;
  marker.style.left = `${(at / total) * 100}%`;
  readout.textContent = `${timecode(at)} / ${timecode(total)}`;
  document.getElementById("playBtn").setAttribute("aria-pressed", String(state.playing));
  document.getElementById("playLabel").textContent = state.playing ? "Jeda" : "Putar";

  const live = playIndex(episode, state.playing || state.playhead != null ? at : shotStart(episode, state.shot));
  document.querySelectorAll(".ruler__seg").forEach((segment) => {
    segment.classList.toggle("is-live", Number(segment.dataset.shot) === live && (state.playing || state.playhead != null));
  });

  const shot = episode.shots[live];
  if (shot && state.playing) {
    document.getElementById("frameTc").textContent = `${timecode(at)} ▸ ${timecode(total)}`;
    document.getElementById("frameShot").textContent = `SHOT ${pad2(live + 1)}`;
    document.getElementById("frameType").textContent = `${shot.type} · ${shot.dur} dtk`;
  }
}

let playTimer = 0;

function startPlay() {
  const episode = currentEpisode();
  const total = totalDuration(episode);
  if (!total) return;
  if (!state.shot && state.shot !== 0) state.shot = 0;
  state.playing = true;
  if (state.playhead == null || state.playhead >= total) state.playhead = 0;
  window.clearInterval(playTimer);
  playTimer = window.setInterval(tickPlay, 100);
  renderPlayhead();
}

function tickPlay() {
  const total = totalDuration(currentEpisode());
  state.playhead = Math.min(total, (state.playhead || 0) + 0.1);
  if (state.playhead >= total) {
    stopPlay(false);
    state.playhead = total;
  }
  renderPlayhead();
}

function stopPlay(reset = false) {
  window.clearInterval(playTimer);
  playTimer = 0;
  if (state.playing) state.playing = false;
  if (reset) state.playhead = null;
  const episode = currentEpisode();
  const shot = episode.shots[state.shot];
  if (shot && !state.playing) {
    const start = shotStart(episode, state.shot);
    document.getElementById("frameTc").textContent = `${timecode(start)} – ${timecode(start + Number(shot.dur))}`;
    document.getElementById("frameShot").textContent = `SHOT ${pad2(state.shot + 1)}`;
    document.getElementById("frameType").textContent = `${shot.type} · ${shot.dur} dtk`;
  }
  renderPlayhead();
}

function togglePlay() {
  if (state.playing) stopPlay(false);
  else startPlay();
}

/* ---------- render: screenplay + coverage ---------- */

function renderScript() {
  const episode = currentEpisode();
  const coverage = coverageOf(episode);

  document.getElementById("scriptNote").textContent = episode.script.length
    ? "Naskah disimpan per episode. Pemeriksaan tetap dijalankan dari data shot dan peta beat, bukan dari teks ini."
    : "Episode ini belum punya naskah.";

  const coverageRoot = document.getElementById("coverage");
  if (!coverage.beats.length) {
    coverageRoot.innerHTML = `<p class="coverage__empty">Belum ada peta beat. Setiap beat menghubungkan rentang blok naskah ke nomor shot.</p>`;
  } else {
    coverageRoot.innerHTML = `
      <div class="coverage__head">
        <h3>Cakupan naskah</h3>
        <p>${coverage.beats.length} beat · ${coverage.beats.length - coverage.uncoveredBeats.length} tercakup · ${coverage.orphanShots.length} shot di luar peta</p>
      </div>
      <ul class="coverage__list">
        ${coverage.beats
          .map(
            (beat) => `
          <li data-state="${beat.shots.length ? "pass" : "warn"}">
            <span class="coverage__label">${esc(beat.label)}</span>
            <span class="coverage__shots">${
              beat.shots.length
                ? beat.shots.map((index) => `<button type="button" data-shot="${index}">${pad2(index + 1)}</button>`).join("")
                : "belum ada shot"
            }</span>
          </li>`,
          )
          .join("")}
      </ul>`;

    coverageRoot.querySelectorAll("button[data-shot]").forEach((button) => {
      button.addEventListener("click", () => {
        setTab("board");
        selectShot(Number(button.dataset.shot));
      });
    });
  }

  const uncoveredRanges = coverage.uncoveredBeats.map((beat) => [beat.from, beat.to]);
  const beatByStart = new Map(coverage.beats.map((beat) => [beat.from, beat]));

  document.getElementById("script").innerHTML = episode.script
    .map((block, index) => {
      const cls = { slug: "slug", action: "action", cue: "cue", paren: "paren", line: "line", beat: "beat" }[block.kind] || "action";
      const marker = beatByStart.get(index);
      const uncovered = uncoveredRanges.some(([from, to]) => index >= from && index <= to);
      return `${
        marker
          ? `<p class="beatmark"><span>${esc(marker.label)}</span>${
              marker.shots.length ? marker.shots.map((shotIndex) => pad2(shotIndex + 1)).join(" · ") : "tanpa shot"
            }</p>`
          : ""
      }<p class="${cls}${uncovered ? " is-uncovered" : ""}">${esc(block.text)}</p>`;
    })
    .join("");
}

/* ---------- render: storyboard + filter ---------- */

function renderBoard() {
  const episode = currentEpisode();
  const total = totalDuration(episode);
  const activeFilter = state.filter && FILTERS[state.filter] ? state.filter : null;
  const visible = episode.shots
    .map((shot, index) => ({ shot, index }))
    .filter((entry) => !activeFilter || FILTERS[activeFilter].test(entry.shot, entry.index, episode));

  document.getElementById("boardNote").textContent = episode.shots.length
    ? `${episode.shots.length} shot, ${total} dtk. Pilih satu baris untuk menyuntingnya di monitor.`
    : "Belum ada shot. Tambahkan satu untuk mulai menyusun episode.";

  const filterBar = document.getElementById("filterBar");
  if (activeFilter) {
    filterBar.hidden = false;
    filterBar.innerHTML = `
      <span class="filterbar__label">Filter</span>
      <span class="filterbar__chip">${esc(FILTERS[activeFilter].label)} · ${visible.length} shot</span>
      <button class="filterbar__clear" type="button">Tampilkan semua</button>`;
    filterBar.querySelector(".filterbar__clear").addEventListener("click", () => setFilter(null));
  } else {
    filterBar.hidden = true;
    filterBar.innerHTML = "";
  }

  document.getElementById("board").innerHTML = visible.length
    ? visible
        .map(({ shot, index }) => {
          const flags = shotFlags(shot);
          return `
      <li>
        <button class="shot" type="button" data-shot="${index}" aria-pressed="${index === state.shot}">
          <span class="shot__no">${pad2(index + 1)}</span>
          <span class="shot__thumb" aria-hidden="true"><i>${esc(shot.type)}</i></span>
          <span class="shot__copy">
            <span class="shot__type">${esc(shot.type)} · ${esc(shot.camera || "kamera belum diisi")}</span>
            <span class="shot__action">${esc(shot.action || "Aksi adegan belum ditulis.")}</span>
            <span class="shot__flags">${flags
              .map((flag) => `<span class="flag" data-kind="${flag.kind}">${esc(flag.text)}</span>`)
              .join("")}</span>
          </span>
          <span class="shot__dur">${esc(shot.dur)}<small>dtk</small></span>
        </button>
      </li>`;
        })
        .join("")
    : `<li class="board__empty">Tidak ada shot pada filter ini.</li>`;

  document.querySelectorAll("#board .shot").forEach((button) => {
    button.addEventListener("click", () => selectShot(Number(button.dataset.shot)));
  });
}

/* ---------- render: continuity ---------- */

function renderContinuity() {
  const episode = currentEpisode();
  const report = continuityOf(episode);
  const root = document.getElementById("continuity");

  document.getElementById("continuityNote").textContent = episode.shots.length
    ? "Karakter dan properti dilacak dari data shot. Frame rujukan diisi di panel sunting untuk menjaga sambungan antar shot."
    : "Belum ada shot untuk dilacak.";

  const lane = (title, note, map) => `
    <section class="lane">
      <div class="lane__head">
        <h3>${esc(title)}</h3>
        <p>${esc(note)}</p>
      </div>
      ${
        map.size
          ? `<ul class="lane__list">${[...map.entries()]
              .map(([name, list]) => {
                const withRef = list.filter((index) => episode.shots[index].lastFrameReference).length;
                return `
                <li class="laneitem">
                  <span class="laneitem__name">${esc(name)}</span>
                  <span class="laneitem__chips">${list
                    .map((index) => `<button type="button" data-shot="${index}">${pad2(index + 1)}</button>`)
                    .join("")}</span>
                  <span class="laneitem__note">${list.length} shot · ${withRef} frame rujukan</span>
                </li>`;
              })
              .join("")}</ul>`
          : `<p class="lane__empty">Belum ada data.</p>`
      }
    </section>`;

  root.innerHTML = `
    <div class="lanes">
      ${lane("Karakter", "Urutan kemunculan per shot", report.characters)}
      ${lane("Properti", "Benda yang harus tetap sama antar shot", report.props)}
    </div>
    <section class="contnotes">
      <div class="contnotes__head">
        <h3>Catatan kontinuitas</h3>
        <p>${report.notes.length} catatan</p>
      </div>
      <ul>
        ${
          report.notes.length
            ? report.notes
                .map(
                  (note) => `<li data-kind="${note.kind}">
                    <span>${esc(note.text)}</span>
                    <button type="button" data-shot="${note.index}">Buka shot</button>
                  </li>`,
                )
                .join("")
            : `<li data-kind="pass"><span>Tidak ada sambungan yang terlewat.</span></li>`
        }
      </ul>
    </section>`;

  root.querySelectorAll("button[data-shot]").forEach((button) => {
    button.addEventListener("click", () => selectShot(Number(button.dataset.shot)));
  });
}

/* ---------- render: monitor + prompt builder ---------- */

function renderMonitorFrame(shot, index) {
  const episode = currentEpisode();
  const start = shotStart(episode, index);
  document.getElementById("frameTc").textContent = `${timecode(start)} – ${timecode(start + Number(shot.dur))}`;
  document.getElementById("frameShot").textContent = `SHOT ${pad2(index + 1)}`;
  document.getElementById("frameType").textContent = `${shot.type} · ${shot.dur} dtk`;
}

function composePrompt(shot, parts) {
  const source = parts || shot.promptParts || {};
  const pieces = [
    str(source.subject).trim(),
    str(source.wardrobe).trim(),
    str(source.lens).trim(),
    str(source.light).trim(),
    str(source.movement).trim() || shot.camera,
    str(source.negative).trim(),
  ].filter(Boolean);
  const body = pieces.join(", ");
  return `${body}${body ? ", " : ""}format 9:16 vertikal, ${PROJECT.styleAnchor}`;
}

function renderMonitorView(shot, index) {
  const flags = shotFlags(shot);
  document.getElementById("shotAction").textContent = shot.action || "Aksi adegan belum ditulis.";
  document.getElementById("shotMeta").innerHTML = `
    <dt>Kamera</dt><dd>${esc(shot.camera || "—")}</dd>
    <dt>Lokasi</dt><dd>${esc(shot.loc || "—")}</dd>
    <dt>Karakter</dt><dd>${shot.chars.length ? esc(shot.chars.join(" · ")) : "tidak ada tokoh"}</dd>
    <dt>Properti</dt><dd>${shot.props.length ? esc(shot.props.join(" · ")) : "belum dicatat"}</dd>
    <dt>Frame rujukan</dt><dd>${esc(shot.lastFrameReference || "belum diisi")}</dd>
    <dt>SFX</dt><dd>${esc(shot.sfx || "—")}</dd>
    <dt>BGM</dt><dd>${esc(shot.bgm || "—")}</dd>`;
  document.getElementById("shotPrompt").textContent = shot.prompt || "Prompt video belum diisi.";
  document.getElementById("shotIssues").innerHTML = flags.length
    ? flags.map((flag) => `<li data-kind="${flag.kind}">${esc(flag.text)}</li>`).join("")
    : `<li data-kind="pass">Tidak ada masalah terdeteksi pada shot ini.</li>`;
  renderPlayhead();
}

function fillBuilder(shot) {
  const parts = shot.promptParts || {};
  document.getElementById("pbSubject").value = str(parts.subject);
  document.getElementById("pbWardrobe").value = str(parts.wardrobe);
  document.getElementById("pbLens").value = str(parts.lens);
  document.getElementById("pbLight").value = str(parts.light);
  document.getElementById("pbMovement").value = str(parts.movement);
  document.getElementById("pbNegative").value = str(parts.negative);
  document.getElementById("builderStatus").textContent = "";
  updateBuilderPreview();
}

function readBuilder() {
  return {
    subject: document.getElementById("pbSubject").value,
    wardrobe: document.getElementById("pbWardrobe").value,
    lens: document.getElementById("pbLens").value,
    light: document.getElementById("pbLight").value,
    movement: document.getElementById("pbMovement").value,
    negative: document.getElementById("pbNegative").value,
  };
}

function updateBuilderPreview() {
  const shot = activeShot();
  const preview = composePrompt(shot || { camera: "" }, readBuilder());
  document.getElementById("builderPreview").textContent = preview;
}

function fillEditor(shot) {
  document.getElementById("editType").value = SHOT_TYPES.includes(shot.type) ? shot.type : "Medium";
  document.getElementById("editDur").value = String(shot.dur);
  document.getElementById("editCamera").value = shot.camera || "";
  document.getElementById("editLoc").value = shot.loc || "";
  document.getElementById("editChars").value = (shot.chars || []).join(", ");
  document.getElementById("editProps").value = (shot.props || []).join(", ");
  document.getElementById("editAction").value = shot.action || "";
  document.getElementById("editPrompt").value = shot.prompt || "";
  document.getElementById("editFrameRef").value = shot.lastFrameReference || "";
}

function renderMonitor(shot, index) {
  if (!shot) {
    document.getElementById("frameTc").textContent = "00:00";
    document.getElementById("frameShot").textContent = "SHOT —";
    document.getElementById("frameType").textContent = "belum ada shot";
    document.getElementById("shotAction").textContent = "Belum ada shot di episode ini.";
    document.getElementById("shotMeta").innerHTML = "";
    document.getElementById("shotPrompt").textContent = "Tambahkan shot dari tab Storyboard.";
    document.getElementById("shotIssues").innerHTML = "";
    fillEditor({ type: "Medium", dur: 4, camera: "", loc: "", chars: [], props: [], action: "", prompt: "" });
    fillBuilder({ promptParts: {} });
    return;
  }
  renderMonitorFrame(shot, index);
  renderMonitorView(shot, index);
  fillEditor(shot);
  fillBuilder(shot);
}

/* ---------- render: serial map ---------- */

function renderSerial() {
  const written = EPISODES.filter((episode) => episode.shots.length || episode.script.length);
  const hooks = EPISODES.filter(episodeHookOk).length;
  const cliffs = EPISODES.filter((episode) => episode.cliffhanger).length;
  const over = EPISODES.filter((episode) =>
    episode.shots.some((shot) => Number(shot.dur) > PROJECT.maxShotSeconds),
  ).length;

  document.getElementById("serialSummary").textContent =
    `${written.length} dari ${PROJECT.totalEpisodes} episode punya isi · ${hooks} hook bekerja · ` +
    `${cliffs} cliffhanger ditandai · ${over} episode melewati batas shot.`;

  const rows = [];
  for (let number = 1; number <= PROJECT.totalEpisodes; number += 1) {
    const index = EPISODES.findIndex((episode) => episode.number === number);
    const episode = index >= 0 ? EPISODES[index] : null;
    if (!episode) {
      rows.push(`
        <li class="serialrow" data-state="idle">
          <span class="serialrow__no">${pad2(number)}</span>
          <span class="serialrow__title">belum ditulis</span>
          <span class="serialrow__bar"><i style="width:0%"></i></span>
          <span class="serialrow__dur">—</span>
          <span class="serialrow__flags">—</span>
          <span class="serialrow__go"></span>
        </li>`);
      continue;
    }

    const total = totalDuration(episode);
    const target = targetOf(episode);
    const ratio = Math.min(100, (total / target) * 100);
    const delta = total - target;
    const rowState = !episode.shots.length
      ? "idle"
      : Math.abs(delta) <= 3 && episodeHookOk(episode) && episode.cliffhanger
        ? "pass"
        : "warn";
    rows.push(`
      <li class="serialrow" data-state="${rowState}">
        <span class="serialrow__no">${pad2(number)}</span>
        <span class="serialrow__title">${esc(episode.title)}</span>
        <span class="serialrow__bar" title="${total} dari ${target} dtk"><i style="width:${ratio}%"></i></span>
        <span class="serialrow__dur">${total} / ${target} dtk</span>
        <span class="serialrow__flags">
          <span data-state="${episodeHookOk(episode) ? "pass" : "warn"}">hook ${episodeHookOk(episode) ? "bekerja" : "lemah"}</span>
          <span data-state="${episode.cliffhanger ? "pass" : "warn"}">cliffhanger ${episode.cliffhanger ? "ada" : "belum"}</span>
          <span data-state="${episode.shots.length ? "pass" : "idle"}">${episode.shots.length} shot</span>
        </span>
        <span class="serialrow__go"><button type="button" data-episode="${index}">Buka</button></span>
      </li>`);
  }

  const root = document.getElementById("serialMap");
  root.innerHTML = rows.join("");
  root.querySelectorAll("button[data-episode]").forEach((button) => {
    button.addEventListener("click", () => {
      selectEpisode(Number(button.dataset.episode));
      setMode("director");
    });
  });
}

/* ---------- render: compare cuts ---------- */

function compareSummary(episode) {
  const total = totalDuration(episode);
  const target = targetOf(episode);
  const longest = longestShot(episode);
  return {
    total,
    target,
    delta: total - target,
    average: averageDuration(episode),
    longest: longest ? longest.dur : 0,
    hook: episodeHookOk(episode),
    cliffhanger: episode.cliffhanger,
    ready: promptReady(episode),
    shots: episode.shots.length,
  };
}

function renderCompareOptions() {
  const options = EPISODES.map(
    (episode, index) => `<option value="${index}">EP ${pad2(episode.number)} — ${esc(episode.title)}</option>`,
  ).join("");
  const a = document.getElementById("cmpA");
  const b = document.getElementById("cmpB");
  a.innerHTML = options;
  b.innerHTML = options;
  a.value = String(Math.min(state.compare[0], EPISODES.length - 1));
  b.value = String(Math.min(state.compare[1], EPISODES.length - 1));
}

function renderCompare() {
  renderCompareOptions();
  const a = EPISODES[Number(document.getElementById("cmpA").value)] || EPISODES[0];
  const b = EPISODES[Number(document.getElementById("cmpB").value)] || EPISODES[EPISODES.length - 1];
  const sa = compareSummary(a);
  const sb = compareSummary(b);

  const row = (label, left, right, diff) => `
    <tr>
      <th scope="row">${esc(label)}</th>
      <td>${esc(left)}</td>
      <td>${esc(right)}</td>
      <td class="${diff && diff !== "—" && String(diff).startsWith("-") ? "is-short" : ""}">${esc(String(diff))}</td>
    </tr>`;

  const signed = (value) => (value > 0 ? `+${value}` : String(value));
  const shotCount = Math.max(a.shots.length, b.shots.length);
  const shotRows = [];
  for (let index = 0; index < shotCount; index += 1) {
    const shotA = a.shots[index];
    const shotB = b.shots[index];
    const diff = (shotA ? shotA.dur : 0) - (shotB ? shotB.dur : 0);
    shotRows.push(`
      <tr data-state="${!shotA || !shotB ? "warn" : ""}">
        <th scope="row">${pad2(index + 1)}</th>
        <td>${shotA ? `${esc(shotA.type)} · ${shotA.dur} dtk` : "—"}</td>
        <td>${shotB ? `${esc(shotB.type)} · ${shotB.dur} dtk` : "—"}</td>
        <td class="${diff < 0 ? "is-short" : ""}">${!shotA || !shotB ? "—" : signed(diff)}</td>
      </tr>`);
  }

  document.getElementById("compare").innerHTML = `
    <div class="compare__pair">
      <div class="compare__card">
        <p class="compare__tag">Cut A</p>
        <h3>${esc(a.title)}</h3>
        <p>${esc(a.logline || "Tanpa logline.")}</p>
      </div>
      <div class="compare__card">
        <p class="compare__tag">Cut B</p>
        <h3>${esc(b.title)}</h3>
        <p>${esc(b.logline || "Tanpa logline.")}</p>
      </div>
    </div>

    <div class="compare__tables">
      <section>
        <h3 class="compare__head">Ringkasan</h3>
        <table class="cmp">
          <thead><tr><th scope="col">Ukuran</th><th scope="col">A</th><th scope="col">B</th><th scope="col">Selisih</th></tr></thead>
          <tbody>
            ${row("Durasi total", `${sa.total} dtk`, `${sb.total} dtk`, signed(sa.total - sb.total))}
            ${row("Target", `${sa.target} dtk`, `${sb.target} dtk`, signed(sa.target - sb.target))}
            ${row("Selisih target", signed(sa.delta), signed(sb.delta), signed(sa.delta - sb.delta))}
            ${row("Rata-rata shot", sa.average.toFixed(1).replace(".", ","), sb.average.toFixed(1).replace(".", ","), (sa.average - sb.average).toFixed(1).replace(".", ","))}
            ${row("Shot terpanjang", `${sa.longest} dtk`, `${sb.longest} dtk`, signed(sa.longest - sb.longest))}
            ${row("Jumlah shot", String(sa.shots), String(sb.shots), signed(sa.shots - sb.shots))}
            ${row("Prompt siap", `${sa.ready}/${sa.shots}`, `${sb.ready}/${sb.shots}`, "—")}
            ${row("Hook", sa.hook ? "bekerja" : "lemah", sb.hook ? "bekerja" : "lemah", "—")}
            ${row("Cliffhanger", sa.cliffhanger ? "ada" : "belum", sb.cliffhanger ? "ada" : "belum", "—")}
          </tbody>
        </table>
      </section>

      <section>
        <h3 class="compare__head">Per shot</h3>
        <table class="cmp">
          <thead><tr><th scope="col">Shot</th><th scope="col">A</th><th scope="col">B</th><th scope="col">A − B</th></tr></thead>
          <tbody>${shotRows.join("")}</tbody>
        </table>
      </section>
    </div>`;
}

/* ---------- render: production sheet ---------- */

function renderSheetOptions() {
  const select = document.getElementById("sheetEpisode");
  select.innerHTML = EPISODES.map(
    (episode, index) => `<option value="${index}">EP ${pad2(episode.number)} — ${esc(episode.title)}</option>`,
  ).join("");
  select.value = String(Math.min(state.sheetEpisode, EPISODES.length - 1));
}

function renderSheet() {
  renderSheetOptions();
  const index = Number(document.getElementById("sheetEpisode").value) || 0;
  const episode = EPISODES[index] || EPISODES[0];
  const total = totalDuration(episode);
  const target = targetOf(episode);

  document.getElementById("sheetNote").textContent = `${episode.shots.length} shot · ${total} dtk dari target ${target} dtk. Lembar ini mengikuti data yang sama dengan editor.`;

  let cursor = 0;
  const rows = episode.shots
    .map((shot, shotIndex) => {
      const start = cursor;
      cursor += Number(shot.dur) || 0;
      return `
      <tr>
        <td class="num">${pad2(shotIndex + 1)}</td>
        <td class="num">${timecode(start)}</td>
        <td class="num">${timecode(cursor)}</td>
        <td class="num">${shot.dur}</td>
        <td>${esc(shot.type)}</td>
        <td>${esc(shot.camera || "—")}</td>
        <td>${esc(shot.loc || "—")}</td>
        <td>${shot.chars.length ? esc(shot.chars.join(", ")) : "—"}</td>
        <td>${shot.props.length ? esc(shot.props.join(", ")) : "—"}</td>
        <td class="wide">${esc(shot.action || "—")}</td>
        <td class="wide mono">${esc(shot.prompt || "—")}</td>
      </tr>`;
    })
    .join("");

  document.getElementById("sheet").innerHTML = `
    <header class="sheet__head">
      <div>
        <p class="sheet__brand">ASDS · ${esc(PROJECT.title)}</p>
        <h2>EP ${pad2(episode.number)} — ${esc(episode.title)}</h2>
        <p class="sheet__logline">${esc(episode.logline || "")}</p>
      </div>
      <dl class="sheet__specs">
        <div><dt>Format</dt><dd>9:16</dd></div>
        <div><dt>Target</dt><dd>${target} dtk</dd></div>
        <div><dt>Total</dt><dd>${total} dtk</dd></div>
        <div><dt>Shot</dt><dd>${episode.shots.length}</dd></div>
      </dl>
    </header>
    <table class="sheet__table">
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">Masuk</th>
          <th scope="col">Keluar</th>
          <th scope="col">Dur</th>
          <th scope="col">Tipe</th>
          <th scope="col">Kamera</th>
          <th scope="col">Lokasi</th>
          <th scope="col">Tokoh</th>
          <th scope="col">Properti</th>
          <th scope="col">Aksi</th>
          <th scope="col">Prompt</th>
        </tr>
      </thead>
      <tbody>${rows || `<tr><td colspan="11">Episode belum punya shot.</td></tr>`}</tbody>
    </table>
    <footer class="sheet__foot">
      <span>Total ${total} dtk · target ${target} dtk · ${episode.cliffhanger ? "cliffhanger ditandai" : "tanpa cliffhanger"}</span>
      <span>asds-director-ui · v3</span>
    </footer>`;
}

/* ---------- editing ---------- */

function activeShot() {
  return currentEpisode().shots[state.shot];
}

function refreshDerived() {
  renderMasthead();
  renderReel();
  renderStages();
  renderPacing();
  renderBoard();
  renderContinuity();
  renderSerial();
  renderCompare();
  renderSheet();
  const shot = activeShot();
  if (shot) {
    renderMonitorFrame(shot, state.shot);
    renderMonitorView(shot, state.shot);
  }
}

function patchShot(patch, force = false) {
  const shot = activeShot();
  if (!shot) return;
  Object.assign(shot, patch);
  persist();
  commitHistory(force);
  refreshDerived();
}

function applyOperation(op) {
  const episode = currentEpisode();
  const index = state.shot;
  const shot = episode.shots[index];
  if (!shot) return;

  if (op === "up" && index > 0) {
    episode.shots.splice(index - 1, 0, episode.shots.splice(index, 1)[0]);
    state.shot = index - 1;
  } else if (op === "down" && index < episode.shots.length - 1) {
    episode.shots.splice(index + 1, 0, episode.shots.splice(index, 1)[0]);
    state.shot = index + 1;
  } else if (op === "duplicate") {
    const copy = JSON.parse(JSON.stringify(shot));
    copy.lastFrameReference = "";
    episode.shots.splice(index + 1, 0, copy);
    state.shot = index + 1;
  } else if (op === "delete") {
    if (episode.shots.length <= 1) {
      document.getElementById("shotIssues").innerHTML = '<li data-kind="warn">Episode harus punya minimal satu shot.</li>';
      return;
    }
    if (!window.confirm(`Hapus shot ${pad2(index + 1)}? Tindakan ini bisa diurungkan dengan Ctrl+Z.`)) return;
    episode.shots.splice(index, 1);
    state.shot = Math.max(0, Math.min(index, episode.shots.length - 1));
  } else {
    return;
  }

  state.playhead = null;
  persist();
  commitHistory(true);
  renderAll();
}

function addShot() {
  const episode = currentEpisode();
  episode.shots.push({
    type: "Medium",
    dur: 4,
    camera: "Handheld, dorong pelan",
    loc: "Lokasi baru",
    chars: [],
    props: [],
    action: "",
    prompt: `Lokasi baru, dorong pelan, cahaya hangat, format 9:16 vertikal, ${PROJECT.styleAnchor}, tanpa teks di layar`,
    promptParts: { movement: "Handheld, dorong pelan", negative: "tanpa teks di layar" },
    sfx: "",
    bgm: "",
    lastFrameReference: "",
  });
  state.shot = episode.shots.length - 1;
  state.filter = null;
  persist();
  commitHistory(true);
  renderAll();
  setTab("board");
  document.getElementById("editAction").focus();
}

function selectShot(index) {
  const episode = currentEpisode();
  if (!episode.shots[index]) return;
  state.shot = index;
  state.playhead = state.playing ? shotStart(episode, index) : null;
  document.querySelectorAll(".ruler__seg").forEach((button) => {
    button.setAttribute("aria-pressed", String(Number(button.dataset.shot) === index));
  });
  document.querySelectorAll("#board .shot").forEach((button) => {
    button.setAttribute("aria-pressed", String(Number(button.dataset.shot) === index));
  });
  renderMonitor(episode.shots[index], index);
  renderPlayhead();
}

function selectEpisode(index) {
  if (!EPISODES[index]) return;
  state.episode = index;
  state.shot = 0;
  state.filter = null;
  state.playhead = null;
  state.sheetEpisode = index;
  stopPlay(true);
  renderAll();
}

function setFilter(key) {
  if (!key || !FILTERS[key]) {
    state.filter = null;
    renderBoard();
    return;
  }
  state.filter = state.filter === key ? null : key;
  setTab("board");
  renderBoard();
}

/* ---------- modes + tabs ---------- */

function setMode(mode) {
  state.mode = mode;
  ["director", "serial", "compare", "sheet"].forEach((name) => {
    const section = document.getElementById(`mode-${name}`);
    if (section) section.hidden = name !== mode;
  });
  document.querySelectorAll("#modes .mode").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  });
  if (mode === "director") {
    renderReel();
    renderStages();
    renderPacing();
    renderScript();
    renderBoard();
    renderContinuity();
  }
  if (mode === "serial") renderSerial();
  if (mode === "compare") renderCompare();
  if (mode === "sheet") renderSheet();
  if (mode !== "director") stopPlay(true);
}

function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll(".tab").forEach((button) => {
    const active = button.id === `tab-${tab}`;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  ["pacing", "script", "board", "continuity"].forEach((name) => {
    document.getElementById(`panel-${name}`).hidden = name !== tab;
  });
}

/* ---------- export / import (DirectorData-compatible) ---------- */

function toDirectorData() {
  const active = currentEpisode();
  const cast = [...new Set(EPISODES.flatMap((episode) => episode.shots.flatMap((shot) => shot.chars)))];
  return {
    schemaVersion: 1,
    concept: PROJECT_META.concept,
    genre: PROJECT_META.genre,
    audience: PROJECT_META.audience,
    tone: PROJECT_META.tone,
    visualStyle: PROJECT_META.visualStyle,
    targetEpisodeSeconds: targetOf(active),
    activeEpisodeId: `ep-${active.number}`,
    characters: cast.map((name, index) => ({
      id: `char-${index + 1}`,
      name,
      role: "",
      visualAnchor: "",
      wardrobe: "",
    })),
    episodes: EPISODES.map((episode) => ({
      id: `ep-${episode.number}`,
      number: episode.number,
      title: episode.title,
      logline: episode.logline,
      hook: episode.shots[0] ? episode.shots[0].action : "",
      screenplay: episode.script
        .map((block) => (block.kind === "cue" ? block.text.toUpperCase() : block.text))
        .join("\n"),
      handoffState: "",
      lastFrameReference: episode.shots.length ? episode.shots[episode.shots.length - 1].lastFrameReference : "",
      scenes: episode.shots.map((shot, index) => ({
        id: `sc-${episode.number}-${index + 1}`,
        shotNumber: index + 1,
        shotType: shot.type,
        camera: shot.camera,
        location: shot.loc,
        characters: shot.chars,
        action: shot.action,
        narration: "",
        visualPrompt: shot.prompt,
        durationSeconds: shot.dur,
        sfxCue: shot.sfx,
        bgmCue: shot.bgm,
        referenceImage: shot.lastFrameReference || undefined,
      })),
    })),
    skills: SKILLS,
  };
}

function screenplayToBlocks(screenplay) {
  return String(screenplay || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (/^(INT|EXT)[.\s]/i.test(line)) return { kind: "slug", text: line };
      if (/^\(.*\)$/.test(line)) return { kind: "paren", text: line };
      if (line.length <= 32 && line === line.toUpperCase()) return { kind: "cue", text: line };
      return { kind: "action", text: line };
    });
}

function fromDirectorData(data) {
  const episodes = Array.isArray(data.episodes) ? data.episodes : [];
  return episodes.map((episode, index) =>
    normalizeEpisode(
      {
        number: episode.number,
        title: episode.title,
        logline: episode.logline,
        cliffhanger: Boolean(episode.cliffhanger),
        targetSeconds: data.targetEpisodeSeconds,
        shots: (Array.isArray(episode.scenes) ? episode.scenes : []).map((scene) => ({
          type: scene.shotType,
          dur: scene.durationSeconds,
          camera: scene.camera,
          loc: scene.location,
          chars: scene.characters,
          props: [],
          action: scene.action,
          prompt: scene.visualPrompt,
          sfx: scene.sfxCue,
          bgm: scene.bgmCue,
          lastFrameReference: scene.referenceImage || "",
        })),
        script: screenplayToBlocks(episode.screenplay),
        beats: [],
      },
      index,
    ),
  );
}

function exportJson() {
  const payload = toDirectorData();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  link.href = url;
  link.download = `asds-director-${stamp}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  document.getElementById("saveState").textContent = "JSON diekspor";
}

function importJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      let next;
      if (Array.isArray(parsed)) next = normalizeAll(parsed);
      else if (parsed && Array.isArray(parsed.episodes)) next = fromDirectorData(parsed);
      else throw new Error("format tidak dikenali");
      if (!next || !next.length) throw new Error("tidak ada episode");
      EPISODES = next;
      state.episode = 0;
      state.shot = 0;
      state.filter = null;
      state.compare = [0, Math.min(1, EPISODES.length - 1)];
      stopPlay(true);
      persist();
      commitHistory(true);
      renderAll();
      document.getElementById("saveState").textContent = `diimpor: ${next.length} episode`;
    } catch (error) {
      document.getElementById("saveState").textContent = `impor gagal: ${error.message}`;
    }
  };
  reader.readAsText(file);
}

/* ---------- wiring ---------- */

function clampSelection() {
  if (state.episode >= EPISODES.length) state.episode = EPISODES.length - 1;
  if (state.episode < 0) state.episode = 0;
  const shots = currentEpisode().shots.length;
  if (state.shot >= shots) state.shot = Math.max(0, shots - 1);
  if (state.shot < 0) state.shot = 0;
  if (state.sheetEpisode >= EPISODES.length) state.sheetEpisode = 0;
  state.compare = [Math.min(state.compare[0], EPISODES.length - 1), Math.min(state.compare[1], EPISODES.length - 1)];
}

function renderAll() {
  clampSelection();
  renderMasthead();
  renderReel();
  renderStages();
  renderPacing();
  renderScript();
  renderBoard();
  renderContinuity();
  renderSerial();
  renderCompare();
  renderSheet();
  renderMonitor(activeShot(), state.shot);
  syncHistoryButtons();
}

function wireEditor() {
  const bind = (id, key, transform, options = {}) => {
    const field = document.getElementById(id);
    field.addEventListener("input", () => {
      const value = transform ? transform(field.value) : field.value;
      patchShot({ [key]: value });
      if (key === "promptParts") updateBuilderPreview();
    });
    if (options.commitOnChange) {
      field.addEventListener("change", () => commitHistory(true));
    }
  };

  bind("editType", "type");
  bind(
    "editDur",
    "dur",
    (value) => {
      const parsed = Number.parseInt(value, 10);
      return Number.isFinite(parsed) ? Math.max(1, Math.min(30, parsed)) : 1;
    },
    { commitOnChange: true },
  );
  bind("editCamera", "camera");
  bind("editLoc", "loc");
  bind("editChars", "chars", nameList);
  bind("editProps", "props", nameList);
  bind("editAction", "action");
  bind("editPrompt", "prompt");
  bind("editFrameRef", "lastFrameReference");

  document.querySelectorAll("#shotEditor [data-op]").forEach((button) => {
    button.addEventListener("click", () => applyOperation(button.dataset.op));
  });

  const builderFields = ["pbSubject", "pbWardrobe", "pbLens", "pbLight", "pbMovement", "pbNegative"];
  builderFields.forEach((id) => {
    document.getElementById(id).addEventListener("input", updateBuilderPreview);
  });

  document.getElementById("builderApply").addEventListener("click", () => {
    const shot = activeShot();
    if (!shot) return;
    const parts = readBuilder();
    patchShot({ promptParts: parts, prompt: composePrompt(shot, parts) }, true);
    document.getElementById("builderStatus").textContent = "prompt diperbarui";
  });

  document.getElementById("builderCopy").addEventListener("click", () => {
    const shot = activeShot();
    if (!shot) return;
    const text = shot.prompt || "";
    const done = () => {
      document.getElementById("builderStatus").textContent = "prompt tersalin";
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, () => {
        document.getElementById("builderStatus").textContent = "klipboard diblokir browser";
      });
    } else {
      document.getElementById("builderStatus").textContent = "klipboard tidak tersedia";
    }
  });

  document.getElementById("addShot").addEventListener("click", addShot);
  document.getElementById("playBtn").addEventListener("click", togglePlay);

  document.getElementById("resetData").addEventListener("click", () => {
    if (!window.confirm("Kembalikan data contoh dan buang suntingan di browser ini?")) return;
    EPISODES = normalizeAll(cloneSeed());
    state.episode = 0;
    state.shot = 0;
    state.filter = null;
    state.compare = [0, 1];
    state.sheetEpisode = 0;
    openStage = 0;
    stopPlay(true);
    try {
      localStorage.removeItem(STORE_KEY);
      LEGACY_KEYS.forEach((key) => localStorage.removeItem(key));
    } catch {
      /* ignore */
    }
    history.stack = [];
    history.index = -1;
    document.getElementById("saveState").textContent = "data contoh dipulihkan";
    persist(false);
    commitHistory(true);
    renderAll();
    setTab("pacing");
  });

  document.getElementById("handoff").addEventListener("click", () => {
    const episode = currentEpisode();
    document.getElementById("handoffNote").textContent =
      `Handoff disimulasikan: ${episode.shots.length} shot · ${totalDuration(episode)} dtk. ` + "UI ini tidak punya Flow Canvas tujuan.";
  });

  document.getElementById("undoBtn").addEventListener("click", undo);
  document.getElementById("redoBtn").addEventListener("click", redo);
  document.getElementById("exportBtn").addEventListener("click", exportJson);
  document.getElementById("importBtn").addEventListener("click", () => document.getElementById("importFile").click());
  document.getElementById("importFile").addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) importJson(file);
    event.target.value = "";
  });

  const onCompareChange = () => {
    state.compare = [
      Number(document.getElementById("cmpA").value) || 0,
      Number(document.getElementById("cmpB").value) || 0,
    ];
    renderCompare();
  };
  document.getElementById("cmpA").addEventListener("change", onCompareChange);
  document.getElementById("cmpB").addEventListener("change", onCompareChange);
  document.getElementById("sheetEpisode").addEventListener("change", () => {
    state.sheetEpisode = Number(document.getElementById("sheetEpisode").value) || 0;
    renderSheet();
  });
  document.getElementById("printSheet").addEventListener("click", () => window.print());

  document.querySelectorAll("#modes .mode").forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });

  document.addEventListener("keydown", (event) => {
    const tag = event.target && event.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) {
      event.preventDefault();
      undo();
    } else if ((key === "z" && event.shiftKey) || key === "y") {
      event.preventDefault();
      redo();
    }
  });
}

function init() {
  buildStages(currentEpisode());
  setTab("pacing");
  wireEditor();
  clampSelection();
  history.stack = [JSON.stringify(EPISODES)];
  history.index = 0;
  renderAll();
  setMode("director");
  selectShot(state.shot);
  setMode("director");
  syncHistoryButtons();

  document.querySelectorAll(".tab").forEach((button) => {
    button.addEventListener("click", () => setTab(button.id.replace("tab-", "")));
    button.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      const tabs = [...document.querySelectorAll(".tab")];
      const next = tabs[(tabs.indexOf(button) + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      next.focus();
      setTab(next.id.replace("tab-", ""));
    });
  });
}

init();
