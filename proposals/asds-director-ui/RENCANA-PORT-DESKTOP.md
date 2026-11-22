# Rencana port v4 ke `desktop/` — per blok

Status: **M1–M5 selesai** (tipe + backend per tahap + IPC; modul merge + unit test; handoff idempoten + merge canvasLayout + writeback backend;
navigasi lima tahap + `StageShell`; Develop + Prompt + Edit). Handoff, Flow Canvas,
Auto-Pilot, dan Editor belum disentuh. Nomor baris mengacu ke kondisi commit
`95d2297`, kecuali yang ditandai realisasi. Verifikasi terakhir: `tsc`
renderer/electron lolos, 24 test Director lulus; tampilan belum diperiksa secara
visual (Electron belum dijalankan).

## Keputusan yang mengikat

1. **Director = otak, Video Editor = eksekutor.** Director memegang pacing, target
   durasi, dan gerbang handoff. Timeline dan cut tetap milik `StudioEditor`.
   Tidak ada timeline kedua di Director.
2. **Satu generate blueprint di awal** (lima tahap terisi otomatis), lalu **satu
   tombol aksi per tahap** untuk revisi bertarget. Tombol per tahap bukan pengganti
   generate awal.
3. **Tombol per tahap hanya aktif saat `mode === "session"`.** Di mode
   `local-rules` tombol nonaktif dengan label "butuh sesi LLM", karena
   `generateLocalDirectorData` deterministik: revisi per tahap di mode lokal hanya
   menghasilkan teks yang sama.
4. **Handoff idempoten per episode** (satu `studioProjectId`), merge runtime saat
   re-handoff, dan ada writeback Studio → `directorData`.
5. **Bukan bagian rencana ini:** `setViewMode("editor")` setelah Auto-Pilot selesai
   (ditolak user, tetap seperti sekarang di `:168-171`), tab Kontinuitas terpisah,
   dan pemilihan font Instrument Sans vs Poppins (menunggu tahap poles visual).

6. **Jalur produksi tidak disentuh.** Director → `buildStudioProjectFromEpisode` →
   satu `onOpenStudioProject` → Flow Canvas (node shot + edge ke node Flow →
   `studioStartAutoPilot`) → hasil per shot ditulis backend ke `shots[].videoUrl` →
   Video Editor membaca project yang sama. Port ini **tidak** menambah timeline,
   **tidak** memanggil Google Flow dari Director, **tidak** memindah tab setelah
   Auto-Pilot, dan **tidak** menjadi penulis kedua project saat run berjalan.

## Peta lima tahap dan kepemilikan field

| Tahap | Panel v4 | Yang ditulis agen saat revisi | Yang tidak boleh disentuh |
| --- | --- | --- | --- |
| `develop` | Brief cerita | `genre`, `tone`, `audience`, `visualStyle`, `characters[]` | `concept`, semua episode dan scene |
| `write` | Naskah | per episode: `title`, `logline`, `hook`, `screenplay`, `handoffState` | `scenes`, durasi, prompt, `id` |
| `storyboard` | Daftar shot | per shot: `shotType`, `camera`, `location`, `characters`, `action`, `narration`, `sfxCue`, `bgmCue`, urutan shot | `durationSeconds`, `visualPrompt`, `referenceImage` |
| `prompts` | Prompt per shot | per shot: `visualPrompt` | semua field lain |
| `edit` | Cut dan durasi | `durationSeconds` per shot + `targetEpisodeSeconds` | aksi, kamera, prompt, jumlah shot |

Kontinuitas = sub-tampilan `storyboard` (`storyboardSubView: "shots" | "continuity"`),
bukan tahap keenam.

Aturan merge yang tidak boleh dilanggar:

- Pencocokan shot **berdasarkan `shotNumber`**, fallback `id`. Bukan indeks array.
- **Tidak pernah menghapus shot** dari hasil revisi tahap. Kalau payload agen lebih
  pendek, shot sisanya dipertahankan dan UI memberi notice berapa yang dipakai.
- Field di luar tabel di atas disalin apa adanya dari state lokal, sehingga teks
  yang sedang diketik user tidak hilang karena satu revisi tahap.
- Hasil revisi tahap **tidak** mengubah `activeEpisodeId` (berbeda dari generate
  total di `:798` yang memaksa `episodes[0]`).

---

## Blok 1 — Tipe dan kontrak generate per tahap

**File:** `desktop/src/studio/director/types.ts`, `desktop/electron/services/director/types.ts`

1. Tambah `export type DirectorStageId = "develop" | "write" | "storyboard" | "prompts" | "edit";`
   di kedua file (renderer dan electron punya salinan tipe sendiri — jangan
   mengimpor electron dari renderer).
   **Realisasi M1:** tipe tahap, `DirectorEpisodeSnapshot`, `DirectorStagePatch`,
   `sliceStagePatch`, dan `hasStagePatchContent` ditaruh di modul netral
   `shared/directorStage.ts` (pola yang sama dengan `shared/directorCharacters.js`),
   lalu di-`export type` ulang dari kedua `types.ts`. Backend butuh
   `sliceStagePatch` untuk mode lokal, jadi satu sumber lebih aman daripada dua
   salinan. Blok 4 mengimpor helper yang sama, tidak menulis ulang.
2. `DirectorGenerateInput` (`:78-89`) tambah field opsional:
   - `stage?: DirectorStageId`
   - `episodeId?: string`
   - `episodeSnapshot?: { number: number; title: string; logline: string; hook: string; screenplay?: string; handoffState?: string; scenes: Array<Pick<DirectorScene, "shotNumber" | "shotType" | "camera" | "location" | "characters" | "action" | "narration" | "visualPrompt" | "durationSeconds">> }`
     — snapshot inilah konteks yang dibaca agen, bukan seluruh `DirectorData`
     (mencegah prompt 24 episode × 12 shot).
   - `targetEpisodeSeconds` tetap dipakai semua tahap.
3. Tambah tipe patch:
   ```ts
   export interface DirectorStagePatch {
     stage: DirectorStageId;
     develop?: { genre?: string; tone?: string; audience?: string; visualStyle?: string; characters?: DirectorCharacter[] };
     episode?: { title?: string; logline?: string; hook?: string; screenplay?: string; handoffState?: string };
     scenes?: Array<Partial<DirectorScene> & { shotNumber: number }>;
     targetEpisodeSeconds?: number;
   }
   ```
4. `DirectorGenerateResult` (`:91-96`): `data` jadi opsional, tambah
   `patch?: DirectorStagePatch` dan `stage?: DirectorStageId`.
5. `DirectorData.lastGeneration` (`:65-72`) tambah `stage?: DirectorStageId` supaya
   dock bisa menampilkan "terakhir: Storyboard, 10:42".
6. `DirectorEpisode` (`:41`) tambah `studioProjectId?: string`, dan `migrateDirectorData`
   (`:140`) membacanya. Ini kunci idempotensi handoff.

**Kriteria terima:** `tsc` renderer dan electron lolos; data lama tanpa field baru
tetap termigrasi (tidak ada `undefined` yang bocor ke UI).

**Ukuran:** S.

## Blok 2 — Prompt dan normalisasi per tahap di backend

**File:** `desktop/electron/services/director/directorAgent.ts`

1. Pecah `buildDirectorPrompt(input)` (berakhir di `:756`) menjadi:
   - `buildDirectorBasePrompt(input)` — identitas Creative Director, prinsip 1–9
     yang sudah ada (`:721-756`), brief cerita, target durasi.
   - `buildStageInstruction(stage, input)` — satu paragraf + skema JSON sempit per
     tahap, hanya field milik tahap itu.
   - `buildDirectorPrompt(input)` memanggil keduanya; tanpa `stage` perilakunya
     **identik** dengan sekarang (penting: generate awal tidak berubah).
2. Tambah `normalizeStagePayload(stage, parsed, input)`:
   - validasi `shotType` lewat whitelist yang sudah ada,
   - `cleanText` + batas panjang per field (pakai helper yang ada di file itu),
   - `durationSeconds` di-clamp 1–10 (bukan 2–5, karena tahap Edit boleh
     memperpanjang satu shot pendek),
   - `characters` di-dedupe lewat `shared/directorCharacters.js`,
   - buang scene yang `shotNumber`-nya tidak ada di snapshot.
3. `generateDirectorData` (`:762-785`):
   - `stage` diteruskan ke prompt dan normalizer; hasil dikembalikan sebagai
     `patch`, bukan `data`.
   - Sesi gagal **pada panggilan tahap** → kembalikan
     `{ engine: "local-rules", sessionError, patch: undefined }`. Jangan jatuh ke
     hasil lokal, karena hasil deterministik akan menimpa tulisan user tanpa
     peringatan. UI memperlakukan `patch` kosong sebagai gagal.
   - Mode `local` + `stage` → potong hasil `generateLocalDirectorData` menjadi
     `patch` lewat helper `sliceStagePatch`. Ini dipakai unit test merge, bukan UI.
4. `lastGeneration` di data hasil sesi tetap ditulis seperti sekarang.

**Kriteria terima:** generate total tanpa `stage` menghasilkan JSON dan data yang
sama seperti sebelum perubahan; panggilan `stage` tidak pernah mengembalikan
episode baru.

**Ukuran:** M.

## Blok 3 — IPC

**File:** `desktop/electron/main.ts` (`:3189-3205`)

1. Whitelist `stage`: `["develop","write","storyboard","prompts","edit"].includes(params?.stage)`.
2. Teruskan `stage`, `episodeId`, `episodeSnapshot` (dipotong: maksimal 24 shot,
   tiap string ≤ 2000 karakter) ke `generateDirectorData`.
3. Clamp yang sudah ada (`episodeCount` 1–12, `targetEpisodeSeconds` 15–600) tidak
   diubah; `episodeSnapshot.scenes[].durationSeconds` ikut di-clamp 1–10.
4. Tidak ada perubahan di `preload.ts` / `preload.cjs` — `directorGenerate` sudah
   meneruskan objek utuh.

**Kriteria terima:** payload tanpa `stage` tetap lolos; `stage` ngawur diabaikan
(jadi generate total), bukan error 500.

**Ukuran:** S.

## Blok 4 — Merge per tahap di renderer

**File baru:** `desktop/src/studio/director/directorStageMerge.ts`

Fungsi murni, tanpa React, supaya bisa diuji tanpa membuka app:

```ts
applyStagePatch(data, patch, episodeId): { data: DirectorData; applied: number; dropped: string[] }
sliceStagePatch(stage, full: DirectorData, episodeNumber: number): DirectorStagePatch
```

- `applyStagePatch` mengikuti tabel kepemilikan di atas; `applied` untuk notice
  ("12 shot diperbarui"), `dropped` untuk field yang ditolak normalizer.
- Karakter hasil tahap Develop di-merge, bukan diganti: karakter dengan
  `isSameCharacterName` dipertahankan `id`, `portraitUrl`, `voiceBinding`-nya
  (aset yang sudah diunggah user tidak boleh hilang karena revisi teks).

**File:** `desktop/src/studio/director/DirectorView.tsx`

1. `generate()` (`:757-809`) dipecah:
   - `generateBlueprint()` — isi yang sekarang, tetap replace total (`:782-806`).
   - `reviseStage(stage: DirectorStageId)` — membangun input dengan `stage` +
     `episodeSnapshot` dari `episode` aktif, memanggil `api.directorGenerate`,
     lalu `applyStagePatch` dan `commit(...)` dengan
     `lastGeneration: { engine, at, stage, sessionError, provider }`.
     Kalau `result.patch` kosong → `setNotice(result.sessionError || "Revisi tahap gagal.")`,
     data tidak disentuh.
2. Nilai `mode` dan `accountId` tetap seperti `:779-780` (`useSession && currentAccountId !== "local"`).
3. Tombol per tahap: komponen kecil `StageActionButton` (satu tempat) dengan
   `disabled={!canRevise || generating}`, `title` penjelas, dan label
   "Butuh sesi LLM" saat nonaktif. `canRevise = useSession && currentAccountId !== "local"`.

**Kriteria terima:** revisi Storyboard tidak mengubah naskah, prompt, atau durasi
yang sudah diedit manual; generate total tetap berperilaku sama.

**Ukuran:** M.

**Realisasi M2:** `directorStageMerge.ts` + 8 unit test selesai. Yang **belum**:
pemecahan `generate()` menjadi `generateBlueprint()`/`reviseStage()` dan
`StageActionButton`. Tanpa itu, tombol "tulis ulang" per shot di tahap Prompt juga
belum bisa dipasang (butuh `reviseStage`).

## Blok 5 — Navigasi lima tahap

**File:** `desktop/src/studio/director/directorStages.ts` (baru)

- `DirectorStageId`, label, urutan, dan `stageReadiness(data, episode, stage)` yang
  mengembalikan `{ ready: boolean; reasons: string[] }`. Ambang gerbang memakai
  aturan v4 yang sudah nyata di proposal: konsep+genre, naskah tidak kosong,
  ≥ 8 shot dan total durasi dalam ±15% target, semua `visualPrompt` ≥ 40 karakter,
  total durasi dalam rentang dan tidak ada shot > target.
- **Tidak** menduplikasi pemeriksaan episode yang sudah ada di `DirectorView`;
  `stageReadiness` memanggil helper pemeriksaan yang ada bila memungkinkan.

**File:** `DirectorView.tsx`

1. `centerViewMode` (`:180`) diganti:
   ```ts
   const [stage, setStage] = useState<DirectorStageId>(episode?.scenes.length ? "storyboard" : "develop");
   const [storyboardSubView, setStoryboardSubView] = useState<"shots" | "continuity">("shots");
   ```
   Semua pemanggil lama dipetakan: `:706` dan `:745` → `setStage("storyboard")`.
2. Baris tab `:866-906` diganti lima tombol tahap (peran `tablist`/`aria-selected`
   dipertahankan). Counter: Develop = jumlah tokoh, Write = siap/draf,
   Storyboard = jumlah shot, Prompt = siap/total, Edit = `durasi/target`.
3. Blok tengah yang sekarang digerbangi `centerViewMode` (`:1258` pacing, blok
   screenplay, blok storyboard) digerbangi `stage`; isi tiap blok tidak diubah
   dulu — hanya dipindah ke balik `StageShell`.
4. `StageShell` (baru, inline di file yang sama atau file terpisah): kepala panel
   berisi nama tahap, gerbang `stageReadiness`, dan satu `StageActionButton`.
5. Handoff tetap **satu** tombol di kepala episode (`:913`), persis keputusan v4
   (duplikasi #2). Tahap Edit menampilkan gerbang + tautan ke handoff, bukan tombol
   kedua.

**Realisasi M3:** `centerViewMode` diganti `stage` (+ `StageShell`, `directorStages.ts`),
lima tab dengan counter, dan blok lama dipetakan: pacing → `edit`, screenplay →
`write`, shot deck → `storyboard`. Tahap `develop` dan `prompts` untuk sementara
menampilkan ringkasan baca-saja (brief masih disunting dari panel kanan sampai blok
6; editor prompt menyusul di blok 7). `storyboardSubView` (Kontinuitas) **ditunda**
sampai sub-tampilan kontinuitas punya isi, supaya tidak ada state mati.

**Kriteria terima:** lima tahap membuka panel yang benar; tidak ada state tab lama
yang tersisa; keyboard Tab/Enter pada tablist tetap bekerja.

**Ukuran:** M.

## Blok 6 — View Develop (brief pindah ke tengah)

**File baru:** `desktop/src/studio/director/DirectorDevelopStage.tsx`

- Isi: premis/konsep, genre, audience, tone, visualStyle, target durasi, daftar
  karakter ringkas (nama, peran, anchor) + tombol "Susun blueprint".
- Sumber JSX: blok brief yang sekarang di panel kanan (`:1949`) dan kontrol di
  action center (`:2066`); diekstrak, bukan ditulis ulang, supaya binding
  `patchData`/`patchEpisode` tetap sama.
- Panel kanan setelah ini **tidak lagi** memuat brief. Yang pindah ke dock:
  pemilih akun LLM, checkbox "sesi tersimpan", tombol "Buka tab", dan status
  `lastGeneration` (termasuk peringatan fallback `local-rules`).
- Kontrol sesi yang sekarang ada di sekitar brief/action center dipindah apa adanya
  ke dock kanan (blok "Agen"), lalu panel kanan menyusun ulang urutan: **Agen →
  Gerbang lima tahap → Inspector shot**. Tidak ada fitur yang dihapus.

**Kriteria terima:** mengetik brief lalu berpindah tahap tidak kehilangan teks;
"Susun blueprint" hanya ada satu di aplikasi.

**Ukuran:** M.

**Realisasi M4:** `DirectorDevelopStage.tsx` memuat konsep (tempel/impor), genre,
audience, target durasi, tone, visual style, tombol **Susun blueprint**, notice, dan
daftar karakter ringkas (edit/tambah). Panel kanan kini hanya berisi status mesin,
pemilih akun LLM, sesi tersimpan, dan action center handoff; notice tetap tampil di
sana untuk pesan handoff. Daftar "gerbang lima tahap" **tidak** diduplikasi di panel
kanan karena `StageShell` sudah menampilkannya. Tombol kontekstual di empty state
(mis. "Generate blueprint otomatis") tetap ada sebagai pemulihan, bukan tombol
utama kedua.

## Blok 7 — View Prompt dan Edit

**File baru:** `desktop/src/studio/director/DirectorPromptsStage.tsx`

- Daftar per shot: nomor, tipe shot, status (`kosong` / `tipis` < 40 karakter /
  `siap`), textarea `visualPrompt` (commit on blur, seperti pola edit lain di file
  ini), tombol salin, dan satu aksi "tulis ulang" per shot (revisi tahap `prompts`
  dibatasi shot itu lewat `episodeSnapshot` yang sudah difilter).
- Status dihitung dari `scene.visualPrompt`, bukan label tersimpan.

**View Edit:** panel pacing yang sekarang (`:1258` dan sekitarnya) dipindah ke
tahap `edit` tanpa perubahan logika. Tambahan hanya kepala panel: total vs target,
selisih, dan daftar alasan gerbang dari `stageReadiness`. Input `handoffState`
(`:1307`) tetap di tempatnya.

**Kriteria terima:** mengubah durasi di Edit langsung mengubah counter Storyboard
dan gerbang; menyunting prompt tidak mengubah durasi.

**Ukuran:** M (+ S untuk Edit).

**Realisasi M4:** `DirectorPromptsStage.tsx` menampilkan status per shot
(`Kosong`/`Tipis`/`Siap`), jumlah karakter, salin prompt, dan textarea yang baru
di-commit saat blur. Aksi "tulis ulang" per shot **ditunda** sampai `reviseStage`
(blok 4) ada. Tahap Edit memakai panel pacing yang sudah dipindah di M3, ditambah
baris total/target/selisih; alasan gerbang tetap dari `StageShell`.

## Blok 8 — Kontrak handoff

**File:** `desktop/src/studio/director/directorBridge.ts`

1. Id default (`:91`) jadi deterministik:
   `proj_director_${safeToken(director.concept || "episode")}_ep${episode.number}`,
   tetap bisa ditimpa `options.existingProjectId`.
2. Opsi baru `existing?: StudioProject`. Saat ada, tiap shot dicocokkan lewat `id`
   (`shot_d{ep}_n`, stabil):
   - `visualPrompt` dan `durationSeconds` tidak berubah → pertahankan `videoUrl`,
     `status`, `trimStart`, `trimEnd`, `sourceDuration`;
   - berubah → `status: "idle"`, `videoUrl` dibuang, `trimStart: 0`.
   - `revision` = `existing.revision + 1`, `createdAt` dipertahankan,
     `renderState` direset ke `{ status: "none", timelineRevision: 0, history: [] }`
     bila ada shot yang berubah, `timelineRevision` naik 1.
   - `assets`, `assetHistory`, `exportSettings` milik existing dipertahankan.
   - **`canvasLayout` milik existing dipertahankan apa adanya** (posisi + edges).
     Layout versi 2 adalah milik user: jangan pernah diganti `defaultCanvasEdges`.
     Shot yang id-nya belum ada di existing diberi posisi `nextShotPosition(existing,
     layout)` dan edge lewat `addShotEdgeRecords` supaya otomatis tersambung ke Flow;
     shot yang sudah ada tidak pernah disambung ulang, sehingga shot yang sengaja
     diputus user tetap terputus dan tetap dilewati Auto-Pilot.
   - `canvasNodes`, `overlays`, `sfxClips`, `extraTracks`, `timelineMarkers`,
     `trackStates`, `voiceover`, `soundtrack`, `aspectRatio` milik existing
     dipertahankan. `soundtrack.durationSeconds` hanya dinaikkan bila durasi episode
     hasil revisi melebihi nilai lama.
   - Karakter: id `@token` sudah deterministik, jadi deskripsi hasil edit user di
     canvas dipertahankan bila id-nya sama; hanya karakter baru yang ditambahkan.
3. **Writeback dijalankan di backend, bukan di renderer.** Ini bagian paling
   berisiko, karena Auto-Pilot menulis project yang sama lewat
   `studioProjectManager.updateProject` (`workflowExecutors.ts:109`).

   **File baru:** `desktop/src/studio/director/directorRuntime.ts` — fungsi murni,
   tanpa React, supaya bisa diimpor Electron (`studioProjectManager.ts` sudah
   mengimpor `../../src/studio/types.js`, jadi jalur ini sah):
   `applyDirectorRuntime(project: StudioProject): StudioProject`.
   - episode yang cocok = `directorData.episodes.find(e => e.id === directorData.activeEpisodeId)`;
   - `episode.studioProjectId = project.id`;
   - `episode.lastFrameReference` = `videoUrl` shot terakhir yang punya hasil;
   - **hanya** dua field itu yang ditulis (`scenes`, `activeEpisodeId`, dan field
     lain tidak disentuh); mengembalikan objek yang sama bila tidak ada perubahan,
     sehingga `saveProject` tidak menulis ulang dan tidak menaikkan `revision`.

   **File:** `desktop/electron/services/studioProjectManager.ts` — panggil
   `applyDirectorRuntime` sekali di `saveProject` (`:132`), tepat sebelum
   `this.projects.set(...)`. Karena `updateProject` juga lewat `saveProject`, semua
   penulis (Auto-Pilot, MusicFX, render, renderer) mendapat writeback yang sama,
   atomik, dengan satu snapshot terbaru. Tidak ada penulis kedua.

**File:** `DirectorView.tsx`

- `sendToStudio` (`:811-829`) mengirim
  `existingProjectId: episode.studioProjectId` dan `existing: projects.find(p => p.id === episode.studioProjectId)`.
- Setelah `onOpenStudioProject`, `commit` menulis `studioProjectId` ke episode aktif
  (handoff kedua memakai project yang sama).
- Efek baru pada `project.updatedAt`: merge **hanya** `studioProjectId` dan
  `lastFrameReference` per `episode.number` dari `project.directorData`. Tidak
  memuat ulang scene, tidak menimpa edit yang belum tersimpan. Efek `[project.id]`
  yang ada (`:96` dan duplikatnya di bawah blok `centerViewMode`) tetap untuk
  pergantian project.

**File:** `desktop/src/studio/CreativeStudioView.tsx` — **tidak berubah** untuk
writeback. `refreshProjectFromBackend` (`:118-139`) dan handler
`onStudioAutoPilotCompleted` (`:168-171`) tetap hanya `refreshProjectFromBackend`
seperti sekarang; datanya sudah ikut tersimpan oleh backend. Handler completed
juga tetap tidak memindah tab.

**Dua penjaga di handoff** (hanya di `handleOpenStudioProject`, jalur yang sudah ada):

- **Tolak handoff saat Auto-Pilot project itu sedang berjalan.** Kalau
  `canvasAutoPilotRunning` dan project target sedang dieksekusi, tampilkan
  `handoffNotice` dan berhenti. Ini mencegah merge `existing` menimpa shot yang baru
  selesai di tengah run.
- **Baca `existing` terbaru dari backend sebelum merge.** Selain
  `projects.find(...)`, ambil `api.studioGetProject(id)` dan pakai hasilnya sebagai
  `existing` bila ada; renderer bisa tertinggal sampai 3 detik dari writer backend.

**Kriteria terima:** dua kali handoff episode yang sama → satu project, footage
lama bertahan bila prompt shot tidak berubah; setelah Auto-Pilot, membuka Director
menampilkan `lastFrameReference` episode tersebut; `videoUrl` hasil Auto-Pilot tidak
pernah hilang setelah writeback.

**Ukuran:** M.

## Blok 9 — Verifikasi

Perintah (dari root repo):

```bash
npx tsc -p desktop/tsconfig.json --noEmit
npx tsc -p desktop/tsconfig.electron.json --noEmit
npm test
```

Uji manual di `npm run dev`, dengan tabel kasus:

| # | Kasus | Harapan |
| --- | --- | --- |
| 1 | Generate blueprint awal (sesi) | lima tahap terisi, tidak ada tombol ganda |
| 2 | Mode lokal (`useSession` mati) | tombol per tahap nonaktif berlabel "butuh sesi LLM" |
| 3 | Revisi Storyboard saat naskah sudah diedit | naskah, prompt, durasi manual utuh |
| 4 | Revisi Prompt satu shot | hanya prompt shot itu berubah |
| 5 | Revisi gagal (sesi error) | notice error, data tidak berubah |
| 6 | Handoff dua kali | project id sama, footage bertahan |
| 7 | Ubah prompt satu shot lalu handoff | shot itu reset, shot lain bertahan |
| 8 | Auto-Pilot selesai | `lastFrameReference` episode terisi; tab tetap di tempat; semua `videoUrl` hasil run utuh |
| 8b | Handoff saat Auto-Pilot masih berjalan | ditolak dengan notice, project tidak berubah |
| 9 | Buka project lain lalu kembali | `studioProjectId` dan frame terakhir tidak hilang |
| 10 | Data lama (sebelum migrasi) | termigrasi, tidak crash |
| 11 | Handoff ulang setelah node digeser & satu shot diputus dari Flow | posisi dan edge bertahan; shot baru tersambung, shot yang diputus tetap terputus |
| 12 | Revisi Storyboard menambah/mengurangi shot, lalu buka Flow Canvas | jumlah node shot sesuai, tidak ada edge menggantung |

**Ukuran:** S.

---

## Urutan pengerjaan

| Milestone | Blok | Hasil yang bisa diuji |
| --- | --- | --- |
| M1 Fondasi ✅ | 1, 2, 3 | backend menerima `stage`, patch tervalidasi, `tsc` lolos |
| M2 Merge ✅ | 4, `sliceStagePatch` | unit test merge; UI belum berubah |
| M3 Navigasi ✅ | 5 | lima tahap hidup, isi lama tetap |
| M4 View baru ✅ | 6, 7 | Develop + Prompt + Edit |
| M5 Handoff | 8 | idempoten, merge runtime, writeback |
| M6 Verifikasi | 9 | tabel kasus |

M1–M2 bisa selesai tanpa menyentuh tampilan; M3–M4 tidak boleh mengubah perilaku
handoff; M5 terakhir karena menyentuh penyimpanan project.

## Risiko dan penanganan

1. **`DirectorView.tsx` sudah 2.249 baris.** Menambah dua view di dalamnya akan
   memperburuk. Karena itu Develop dan Prompt jadi file sendiri, dan hanya
   Storyboard/Write/Edit yang tetap inline.
2. **Revisi tahap menimpa tulisan user.** Ditangani tabel kepemilikan field +
   merge per `shotNumber` + larangan menghapus shot.
3. **Fallback lokal pada revisi tahap.** Dilarang (blok 2 poin 3), karena hasil
   deterministik akan mengganti teks yang lebih baik tanpa jejak.
4. **Balapan simpan project dengan Auto-Pilot.** Writeback lama (di renderer)
   dibatalkan: `saveProject` menerima snapshot renderer yang bisa tertinggal sampai
   3 detik dan akan menghapus `videoUrl` shot yang baru selesai. Sekarang writeback
   satu tempat di `studioProjectManager.saveProject` (dipanggil lewat
   `updateProject`), memakai snapshot backend terbaru, tanpa `revision` naik bila
   tidak ada perubahan. Ditambah penjaga: handoff ditolak saat run aktif, dan
   `existing` dibaca ulang dari backend.
5. **Jalur produksi bergeser tanpa sengaja.** Larangan tegas: Director tidak
   memanggil Google Flow, tidak membuat project baru saat handoff kedua, tidak
   menulis `timeline`/`timelineRevision` (milik `StudioEditor`), dan tidak memindah
   tab setelah Auto-Pilot. Perubahan durasi hanya lewat `shots[].durationSeconds`,
   field yang sudah dibaca `timelineHelper.ts` dan `composition.ts`.
6. **Durasi berubah = shot digenerate ulang.** `executeShot` menganggap shot siap
   bila `sourceDuration + 0.25 >= durationSeconds`; memperpanjang durasi di tahap
   Edit lalu menjalankan Auto-Pilot akan meregenerasi shot itu. Ini perilaku yang
   benar dan harus disebut di UI tahap Edit, bukan diakali.
5. **Biaya sesi.** Tiap revisi tahap = satu panggilan LLM di tab browser user, bukan
   API berbayar. Tetap dibatasi satu tombol per tahap dan satu revisi per shot.
6. **Prompt membengkak.** Snapshot per episode (maks 24 shot) + skema sempit,
   bukan seluruh series.

## Yang sengaja tidak dikerjakan

- `setViewMode("editor")` setelah Auto-Pilot (ditolak user).
- Timeline/cut di Director; mengubah `targetEpisodeSeconds` tetap hanya mengubah
  durasi shot, bukan memotong footage.
- Tab Kontinuitas sebagai tahap keenam.
- Perbaikan `<select>` genre 6 opsi di `index-v4.html` (sub-genre terpotong) dan
  pemilihan font: keduanya masuk tahap poles visual setelah port ini, karena
  keputusan font belum diambil.
- Penulisan ulang `app.js`/`data.js`: proposal tetap referensi visual, bukan kode
  yang diporting.
