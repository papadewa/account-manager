// ASDS Director v4 — keadaan kosong.
// Tidak memuat app.js dan tidak memuat data contoh: di sini memang belum ada cerita.

(function () {
  const $ = (id) => document.getElementById(id);

  /* ---------- 24 slot episode ---------- */

  const slots = $("slots");
  if (slots) {
    slots.innerHTML = Array.from({ length: 24 }, (_, index) => {
      const no = String(index + 1).padStart(2, "0");
      return `<li title="Episode ${no} — belum ditulis"><span>${no}</span><i></i></li>`;
    }).join("");
  }

  /* ---------- premis → brief ---------- */

  const form = $("blankForm");
  const title = $("blankTitle");
  const premise = $("blankPremise");
  const error = $("premiseError");
  const premiseField = premise ? premise.closest(".blank-field") : null;
  const brief = $("brief");
  const altRow = document.querySelector(".blank-alt");

  function validate() {
    const value = premise.value.trim();
    if (!/\s/.test(value) || value.split(/\s+/).length < 5) {
      return "Tulis satu kalimat utuh dulu: siapa yang menginginkan apa, dan apa yang menghalangi.";
    }
    return "";
  }

  function clearError() {
    if (!error) return;
    error.hidden = true;
    error.textContent = "";
    premise.removeAttribute("aria-invalid");
    if (premiseField) premiseField.removeAttribute("data-invalid");
  }

  if (form) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const message = validate();
      if (message) {
        error.textContent = message;
        error.hidden = false;
        premise.setAttribute("aria-invalid", "true");
        if (premiseField) premiseField.dataset.invalid = "true";
        premise.focus();
        return;
      }

      clearError();
      const seriesTitle = title.value.trim() || "Tanpa judul";
      $("briefTitle").textContent = seriesTitle;
      $("briefPremise").textContent = premise.value.trim();

      // topbar ikut menyebut proyek yang sekarang punya premis
      const project = document.querySelector(".topbar__project");
      if (project) {
        project.textContent = seriesTitle;
        project.classList.remove("topbar__project--untitled");
      }
      const sub = document.querySelector(".topbar__sub");
      if (sub) sub.textContent = "Premis siap · 0 episode";

      form.hidden = true;
      brief.hidden = false;
      if (altRow) altRow.hidden = true;

      const heading = brief.querySelector("h2");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }

      // dock ikut berubah: agen berhenti menunggu premis
      const state = document.querySelector(".agent__state");
      if (state) state.innerHTML = '<i class="dot dot--ok" aria-hidden="true"></i>premis siap';
      const gate = document.querySelector(".agent__stepgate");
      if (gate) gate.textContent = "siap menulis";

      const log = document.querySelector(".agent__log ol");
      if (log) {
        const now = new Date();
        const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
        log.innerHTML = `<li data-kind="brass">Premis diterima. Agen siap menulis premis, character bible, dan 24 logline.<time>${time} · simulasi</time></li>`;
        log.style.color = "";
      }
    });
  }

  if (premise) {
    premise.addEventListener("input", () => {
      if (error && !error.hidden) clearError();
    });
  }

  const edit = $("editPremise");
  if (edit) {
    edit.addEventListener("click", () => {
      brief.hidden = true;
      form.hidden = false;
      if (altRow) altRow.hidden = false;
      premise.focus();
      premise.setSelectionRange(premise.value.length, premise.value.length);
    });
  }

  /* ---------- impor ---------- */

  const fileInput = $("importFile");
  const note = $("importNote");
  const openPicker = () => fileInput && fileInput.click();

  ["importLink", "importTop"].forEach((id) => {
    const button = $(id);
    if (button) button.addEventListener("click", openPicker);
  });

  if (fileInput) {
    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          const episodes = Array.isArray(parsed)
            ? parsed
            : parsed && Array.isArray(parsed.episodes)
              ? parsed.episodes
              : null;
          if (!episodes) throw new Error("format tidak dikenali");

          const shots = episodes.reduce((sum, episode) => {
            if (Array.isArray(episode.scenes)) return sum + episode.scenes.length;
            if (Array.isArray(episode.shots)) return sum + episode.shots.length;
            return sum;
          }, 0);

          note.textContent = `${episodes.length} episode dan ${shots} shot terbaca dari ${file.name}. Impor ke aplikasi belum diaktifkan di proposal ini.`;
          note.style.color = "rgba(127, 163, 124, 0.9)";
        } catch (problem) {
          note.textContent = `Berkas tidak bisa dibaca: ${problem.message}.`;
          note.style.color = "rgba(194, 84, 63, 0.9)";
        }
        fileInput.value = "";
      };
      reader.readAsText(file);
    });
  }
})();
