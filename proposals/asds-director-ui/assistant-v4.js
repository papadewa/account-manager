// ASDS Director v4 — lima tahap sebagai navigasi, dock sebagai asisten.
// Semua aksi agen di sini SIMULASI: tidak ada panggilan model.
// Di aplikasi, aksi yang sama diteruskan ke directorAgent per tahap.

(function () {
  const $ = (id) => document.getElementById(id);
  const app = $("app");
  const agent = $("agent");
  if (!agent) return;

  const STAGES = ["Develop", "Write", "Storyboard", "Video prompt", "Edit"];
  const PANELS = ["develop", "script", "board", "prompts", "pacing"];
  const BRIEF_KEY = "asds-director-ui:brief:v1";

  const STAGE_WORK = [
    (ep, cast) =>
      `Blueprint ${PROJECT.totalEpisodes} episode disusun: premis, ${cast} tokoh, ${PROJECT.totalEpisodes} logline.`,
    (ep) => `Naskah ${ep.title} ditulis ulang: ${ep.script.length} blok, hook 0–3 dtk dijaga.`,
    (ep) => `${ep.shots.length} shot dipecah dengan lensa, lokasi, dan durasi 2–5 dtk.`,
    (ep) => `${ep.shots.length} prompt disusun dari anchor gaya dan wardrobe tokoh.`,
    (ep) => `Cut disusun pada ${totalDuration(ep)} dtk terhadap target ${targetOf(ep)} dtk.`,
  ];

  const ACTION_VARIANTS = [
    (name) => `${name} menutup laci tanpa suara. Di cermin, bayangan suaminya sudah berdiri di ambang pintu.`,
    (name) => `${name} berhenti di tengah kalimat. Tangannya turun ke berkas yang tertinggal di meja.`,
    (name) => `${name} menatap tanda tangan itu lebih lama dari yang seharusnya. Napasnya tertahan.`,
    (name) => `${name} melipat dokumen dan menyelipkannya kembali. Langkah di lorong mendekat.`,
  ];

  const log = [];
  let pending = null;
  let signature = "";
  let activePanel = "develop";

  /* ---------- log ---------- */

  function addLog(text, kind) {
    log.unshift({ text: text, kind: kind || "", at: new Date() });
    if (log.length > 9) log.pop();
    renderLog();
  }

  function renderLog() {
    const root = $("agentLog");
    if (!root) return;
    if (!log.length) {
      root.innerHTML = `<li>Belum ada pekerjaan. Pilih satu tahap, lalu jalankan agennya.</li>`;
      return;
    }
    root.innerHTML = log
      .map((entry) => {
        const hh = String(entry.at.getHours()).padStart(2, "0");
        const mm = String(entry.at.getMinutes()).padStart(2, "0");
        return `<li data-kind="${entry.kind}">${entry.text}<time>${hh}:${mm} · simulasi</time></li>`;
      })
      .join("");
  }

  function setAgentState(text, writing) {
    const el = $("agentState");
    if (!el) return;
    el.className = `agent__state${writing ? " is-writing" : ""}`;
    el.innerHTML = `<i class="dot${writing ? "" : " dot--ok"}" aria-hidden="true"></i>${esc(text)}`;
  }

  /* ---------- tahap → panel ---------- */

  function openStageAt(index) {
    const safe = Math.max(0, Math.min(PANELS.length - 1, index));
    openStage = safe;
    renderStages();
    showPanel(PANELS[safe]);
    syncAll();
  }

  function syncStageAria() {
    document.querySelectorAll("#stages .stage").forEach((card) => {
      const head = card.querySelector(".stage__head");
      if (head) head.setAttribute("aria-expanded", "false");
    });
  }

  function showPanel(name) {
    activePanel = name;
    // setTab menangani state internal app.js dan menyembunyikan panel lamanya.
    setTab(name);
    PANELS.concat("continuity").forEach((panel) => {
      const section = $(`panel-${panel}`);
      if (section) section.hidden = panel !== name;
    });
  }

  function stageForPanel(name) {
    if (name === "continuity") return 2;
    return Math.max(0, PANELS.indexOf(name));
  }

  function renderGates() {
    const stages = buildStages(currentEpisode());
    const map = { develop: 0, script: 1, board: 2, continuity: 2, prompts: 3, pacing: 4 };
    Object.keys(map).forEach((panel) => {
      const el = $(`gate-${panel}`);
      if (!el) return;
      const stage = stages[map[panel]];
      if (!stage) return;
      el.textContent = stage.gate;
      el.dataset.state = stage.state;
      el.title = `${stage.title} · ${stage.status}`;
    });
  }

  /* ---------- navigasi: klik tahap ---------- */

  function wireStageBar() {
    const nav = $("stages");
    if (!nav) return;

    nav.addEventListener(
      "click",
      (event) => {
        const head = event.target.closest(".stage__head");
        if (!head) return;
        const card = head.closest(".stage");
        if (!card) return;
        // app.js punya handler sendiri yang membuka popover dan memilih panel lama.
        event.preventDefault();
        event.stopPropagation();
        openStageAt(Number(card.dataset.stage));
      },
      true,
    );
  }

  /* ---------- gate ringkas untuk panel aktif ---------- */

  function syncStageMarks() {
    document.querySelectorAll("#stages .stage").forEach((card) => {
      card.classList.toggle("is-current", Number(card.dataset.stage) === stageForPanel(activePanel));
    });
  }

  /* ---------- brief cerita ---------- */

  const brief = {
    concept: PROJECT_META.concept,
    genre: PROJECT_META.genre,
    target: PROJECT.defaultTarget,
    tone: PROJECT_META.tone,
    visualStyle: PROJECT_META.visualStyle,
    provider: "Dola · Dola 1",
    stored: true,
  };

  try {
    const raw = localStorage.getItem(BRIEF_KEY);
    if (raw) Object.assign(brief, JSON.parse(raw));
  } catch {
    /* brief rusak: pakai nilai bawaan */
  }

  function saveBrief() {
    try {
      localStorage.setItem(BRIEF_KEY, JSON.stringify(brief));
    } catch {
      /* storage penuh: brief tetap hidup di memori */
    }
  }

  function applyBriefToProject() {
    PROJECT_META.concept = brief.concept;
    PROJECT_META.genre = brief.genre;
    PROJECT_META.tone = brief.tone;
    PROJECT_META.visualStyle = brief.visualStyle;
    if (Number(brief.target) > 0) PROJECT.defaultTarget = Number(brief.target);
  }

  function fillBrief() {
    applyBriefToProject();

    if ($("briefConcept")) $("briefConcept").value = brief.concept;
    if ($("briefTone")) $("briefTone").value = brief.tone;
    if ($("briefStyle")) $("briefStyle").value = brief.visualStyle;
    if ($("briefTarget")) $("briefTarget").value = String(brief.target);

    const genre = $("briefGenre");
    if (genre) {
      const exists = [...genre.options].some((option) => option.value === brief.genre);
      if (!exists) {
        const option = document.createElement("option");
        option.textContent = brief.genre;
        genre.appendChild(option);
      }
      genre.value = brief.genre;
    }

    const provider = $("sessionProvider");
    if (provider) {
      const exists = [...provider.options].some((option) => option.value === brief.provider);
      if (!exists) {
        const option = document.createElement("option");
        option.textContent = brief.provider;
        provider.appendChild(option);
      }
      provider.value = brief.provider;
    }
    if ($("sessionStored")) $("sessionStored").checked = brief.stored !== false;
    syncSessionLabel();
  }

  function wireBrief() {
    const bind = (id, key, event) => {
      const field = $(id);
      if (!field) return;
      field.addEventListener(event || "input", () => {
        brief[key] = field.value;
        applyBriefToProject();
        saveBrief();
      });
    };

    bind("briefConcept", "concept");
    bind("briefTone", "tone");
    bind("briefStyle", "visualStyle");
    bind("briefGenre", "genre", "change");

    const target = $("briefTarget");
    if (target) {
      target.addEventListener("change", () => {
        const value = Math.max(30, Math.min(180, Number(target.value) || PROJECT.defaultTarget));
        brief.target = value;
        saveBrief();
        applyBriefToProject();

        // target serial ikut mengubah episode aktif, supaya angka di layar tidak berbohong
        const episode = currentEpisode();
        episode.targetSeconds = value;
        persist();
        commitHistory(true);
        renderAll();
        addLog(`Target episode diubah ke ${value} dtk.`, "brass");
      });
    }
  }

  /* ---------- sesi LLM ---------- */

  function providerLabel() {
    const option = brief.provider || "Dola · Dola 1";
    return option.includes("·") ? option.split("·").pop().trim() : option;
  }

  function syncSessionLabel() {
    const stateEl = $("sessionState");
    const fallback = $("sessionFallback");
    if (!stateEl || !fallback) return;

    if (brief.stored === false) {
      stateEl.textContent = "Local rules";
      stateEl.dataset.state = "warn";
      fallback.hidden = false;
      fallback.textContent =
        "Sesi dimatikan. Blueprint disusun aturan lokal: tanpa model, tanpa API key, hasil mengikuti template.";
    } else {
      stateEl.textContent = providerLabel();
      stateEl.dataset.state = "pass";
      fallback.hidden = true;
      fallback.textContent = "";
    }
  }

  function wireSession() {
    const select = $("sessionProvider");
    if (select) {
      select.addEventListener("change", () => {
        brief.provider = select.value;
        saveBrief();
        syncSessionLabel();
        setAgentState(`sesi ${providerLabel()}`, false);
        addLog(`Sesi LLM dialihkan ke <b>${esc(providerLabel())}</b>.`, "brass");
      });
    }

    const stored = $("sessionStored");
    if (stored) {
      stored.addEventListener("change", () => {
        brief.stored = stored.checked;
        saveBrief();
        syncSessionLabel();
        setAgentState(stored.checked ? `sesi ${providerLabel()}` : "local rules", false);
        addLog(
          stored.checked
            ? `Sesi web tersimpan dipakai. Tidak ada API key yang dibaca.`
            : `Sesi dimatikan. Blueprint akan disusun aturan lokal.`,
          stored.checked ? "ok" : "brass",
        );
      });
    }

    const open = $("sessionOpen");
    if (open) {
      open.addEventListener("click", () => {
        addLog("Di aplikasi: tombol ini membuka tab log-in provider. Proposal ini tidak membuka tab.", "brass");
      });
    }
  }

  /* ---------- aksi agen per tahap ---------- */

  function runStage(index, button) {
    const episode = currentEpisode();
    const cast = new Set(EPISODES.flatMap((item) => item.shots.flatMap((shot) => shot.chars))).size;
    const originalLabel = button ? button.textContent : "";

    if (button) {
      button.disabled = true;
      button.textContent = "menulis…";
    }
    setAgentState("menulis…", true);
    addLog(`<b>${esc(STAGES[index])}</b> dijalankan untuk EP ${String(episode.number).padStart(2, "0")}.`, "brass");

    window.setTimeout(() => {
      if (button) {
        button.disabled = false;
        button.textContent = originalLabel;
      }
      setAgentState("sesi siap", false);
      addLog(STAGE_WORK[index](episode, cast), "ok");
      syncAll();
    }, 1300);
  }

  function wireStageActions() {
    ["develop", "script", "board", "prompts", "pacing"].forEach((panel, index) => {
      const button = $(`run-${panel}`);
      if (button) button.addEventListener("click", () => runStage(index, button));
    });

    const toContinuity = $("toContinuity");
    if (toContinuity) {
      toContinuity.addEventListener("click", () => {
        showPanel("continuity");
        syncStageMarks();
      });
    }

    const toBoard = $("toBoard");
    if (toBoard) {
      toBoard.addEventListener("click", () => {
        showPanel("board");
        syncStageMarks();
      });
    }
  }

  /* ---------- prompt sheet ---------- */

  function promptState(shot) {
    if (!shot.prompt || !shot.prompt.trim()) return { state: "fail", label: "kosong" };
    const missing = [];
    if (!/9\s*:\s*16/.test(shot.prompt)) missing.push("tanpa 9:16");
    if (!new RegExp(PROJECT.styleAnchor, "i").test(shot.prompt)) missing.push("tanpa anchor gaya");
    return missing.length ? { state: "warn", label: missing.join(", ") } : { state: "pass", label: "siap" };
  }

  function renderPrompts() {
    const root = $("promptsList");
    if (!root) return;

    const episode = currentEpisode();

    if (!episode.shots.length) {
      root.innerHTML = `<li class="prompts__empty">Belum ada shot. Susun storyboard dulu, lalu prompt bisa ditulis per shot.</li>`;
      return;
    }

    root.innerHTML = episode.shots
      .map((shot, index) => {
        const status = promptState(shot);
        return `
        <li>
          <button class="promptrow" type="button" data-shot="${index}" aria-pressed="${index === state.shot}">
            <span class="promptrow__no">${pad2(index + 1)}</span>
            <span class="promptrow__body">
              <span class="promptrow__meta">${esc(shot.type)} · ${shot.dur} dtk · ${esc(shot.camera || "kamera belum diisi")}</span>
              <span class="promptrow__text">${esc(shot.prompt || "Prompt belum ditulis.")}</span>
            </span>
            <span class="promptrow__state" data-state="${status.state}">${esc(status.label)}</span>
          </button>
        </li>`;
      })
      .join("");

    root.querySelectorAll("[data-shot]").forEach((button) => {
      button.addEventListener("click", () => selectShot(Number(button.dataset.shot)));
    });
  }

  /* ---------- shot terpilih ---------- */

  function renderShot() {
    const root = $("agentShot");
    if (!root) return;
    const episode = currentEpisode();
    const shot = episode.shots[state.shot];

    if (!shot) {
      root.innerHTML = `<p class="agent__shottext">Belum ada shot di episode ini. Tambahkan satu di tahap Storyboard.</p>`;
      return;
    }

    root.innerHTML = `
      <div class="agent__shothead">
        <b>Shot ${String(state.shot + 1).padStart(2, "0")} · ${esc(shot.type)}</b>
        <span>${shot.dur} dtk</span>
      </div>
      <p class="agent__shottext">${esc(shot.action || "Aksi adegan belum ditulis.")}</p>
      <div class="agent__actions">
        <button type="button" data-propose="action">Tulis ulang aksi</button>
        <button type="button" data-propose="prompt">Tulis prompt</button>
      </div>
      ${pending ? proposalMarkup(pending) : ""}`;

    root.querySelectorAll("[data-propose]").forEach((button) => {
      button.addEventListener("click", () => propose(button.dataset.propose));
    });
    root.querySelectorAll("[data-apply]").forEach((button) => {
      button.addEventListener("click", applyProposal);
    });
    root.querySelectorAll("[data-discard]").forEach((button) => {
      button.addEventListener("click", () => {
        pending = null;
        addLog("Usulan dibuang. Data shot tidak berubah.");
        renderShot();
      });
    });
  }

  function proposalMarkup(item) {
    return `
      <div class="agent__proposal">
        <p>${esc(item.text)}</p>
        <div class="agent__actions">
          <button type="button" data-apply>Terapkan</button>
          <button type="button" data-discard>Abaikan</button>
        </div>
      </div>`;
  }

  function propose(kind) {
    const episode = currentEpisode();
    const shot = episode.shots[state.shot];
    if (!shot) return;
    const name = shot.chars[0] || "Nadia";

    if (kind === "action") {
      pending = {
        kind: "action",
        text: ACTION_VARIANTS[state.shot % ACTION_VARIANTS.length](name),
      };
    } else {
      const body = [
        (shot.chars.length ? shot.chars.join(" & ") : name) + ", " + (shot.camera || "kamera tetap"),
        shot.props.length ? "properti: " + shot.props.join(", ") : "",
        shot.action || "",
        "format 9:16 vertikal, sinematik realistis, kontras hangat",
        "tanpa teks atau watermark di layar",
      ]
        .filter(Boolean)
        .join(", ");
      pending = { kind: "prompt", text: body };
    }

    addLog(
      `Usulan ${kind === "action" ? "aksi" : "prompt"} untuk shot ${String(state.shot + 1).padStart(2, "0")} siap ditinjau.`,
      "brass",
    );
    renderShot();
  }

  function applyProposal() {
    if (!pending) return;
    const shot = currentEpisode().shots[state.shot];
    if (!shot) return;
    const text = pending.text;
    const kind = pending.kind;

    if (kind === "action") {
      patchShot({ action: text }, true);
      addLog(`Aksi shot ${String(state.shot + 1).padStart(2, "0")} diperbarui. Bisa diurungkan dengan Ctrl+Z.`, "ok");
    } else {
      patchShot({ prompt: text }, true);
      addLog(`Prompt shot ${String(state.shot + 1).padStart(2, "0")} diperbarui.`, "ok");
    }

    // refreshDerived() tidak menyentuh editor supaya ketikan tidak hilang.
    const field = $(kind === "action" ? "editAction" : "editPrompt");
    if (field && document.activeElement !== field) field.value = text;

    pending = null;
    renderShot();
  }

  /* ---------- status handoff (tanpa tombol kedua) ---------- */

  function syncHandoff() {
    const root = $("agentHandoff");
    if (!root) return;
    const episode = currentEpisode();
    const shots = episode.shots.length;
    const ready = typeof promptReady === "function" ? promptReady(episode) : 0;
    const cast = new Set(episode.shots.flatMap((shot) => shot.chars)).size;

    root.innerHTML = `
      <div class="agent__ho">
        <div class="agent__horow"><span>Prompt siap</span><b>${ready} / ${shots}</b></div>
        <div class="agent__horow"><span>Tokoh di episode</span><b>${cast}</b></div>
        <div class="agent__horow"><span>Durasi terkunci</span><b>${totalDuration(episode)} dtk</b></div>
        <p class="agent__honote">
          Yang dikirim ke Flow Canvas: shot, prompt, character bible, dan frame rujukan.
          Tombol kirim ada di kepala episode.
        </p>
      </div>`;
  }

  /* ---------- sync ---------- */

  function fixSheetFoot() {
    const foot = document.querySelector(".sheet__foot span:last-child");
    if (foot && /v3/.test(foot.textContent)) foot.textContent = "asds-director-ui · v4";
  }

  function syncAll() {
    fixSheetFoot();
    const episode = currentEpisode();
    const weights = episode.shots.reduce(
      (sum, shot) => sum + shot.prompt.length * 7 + shot.action.length * 3 + shot.dur,
      0,
    );
    const next = `${state.episode}|${episode.shots.length}|${state.shot}|${episode.targetSeconds}|${weights}|${episode.script.length}|${activePanel}`;
    if (next === signature) return;
    signature = next;

    renderGates();
    renderPrompts();
    renderShot();
    syncHandoff();
    syncStageMarks();
    syncStageAria();
  }

  /* ---------- wiring ---------- */

  const toggle = $("agentToggle");
  if (toggle) {
    toggle.addEventListener("click", () => {
      const open = app.classList.toggle("is-agent-open");
      toggle.setAttribute("aria-pressed", String(open));
    });
  }

  const close = $("agentClose");
  if (close) {
    close.addEventListener("click", () => {
      app.classList.remove("is-agent-open");
      if (toggle) toggle.setAttribute("aria-pressed", "false");
    });
  }

  // setTab dipakai juga oleh jalur lama app.js (saring, tambah shot). Saat itu
  // terjadi, panel Develop/Video prompt harus ikut ditutup supaya tidak ada dua
  // panel tampil bersamaan.
  const originalSetTab = window.setTab;
  if (typeof originalSetTab === "function") {
    window.setTab = function (tab) {
      if (["pacing", "script", "board", "continuity"].includes(tab)) {
        activePanel = tab;
        const develop = $("panel-develop");
        const prompts = $("panel-prompts");
        if (develop) develop.hidden = true;
        if (prompts) prompts.hidden = true;
      }
      const result = originalSetTab.apply(this, arguments);
      syncAll();
      return result;
    };
  }

  ["renderAll", "refreshDerived", "selectShot", "selectEpisode", "setMode", "patchShot"].forEach((name) => {
    const original = window[name];
    if (typeof original !== "function") return;
    window[name] = function () {
      const result = original.apply(this, arguments);
      syncAll();
      return result;
    };
  });

  window.setInterval(syncAll, 900);

  fillBrief();
  wireBrief();
  wireSession();
  wireStageActions();
  wireStageBar();
  openStageAt(0);

  addLog("Dock asisten siap. Aksi agen ada di tiap tahap; di sini hasilnya simulasi.", "brass");
  syncAll();
})();
