# Creative Studio — Audit Keadaan Saat Ini

Tanggal audit: 14 November 2026  
Lokasi repo: `C:\laragon\www\account-manager` (working tree dengan banyak perubahan belum di-commit)  
Cakupan: modul `desktop/src/studio/*`, service Electron terkait, workflow Auto-Pilot, dan suite pengujian `tests/studio-*.test.ts`.

## 1. Ringkasan Eksekutif

Creative Studio saat ini berada pada fase **operasional**, bukan kosmetik. Implementasi sudah mencakup:

- **Flow Canvas** node-based (teks/gambar/video/shot) dengan wiring manual edge, drag/drop, copy/paste/delete, undo/redo.
- **Studio Editor** dengan komposisi kanonik frame-accurate, overlay timeline, SFX/BGM, ducking, dan export FFmpeg.
- **Auto-Pilot** 1-click end-to-end (Google Flow shot generation, Edge-TTS narasi, Flow Music soundtrack, render master) dengan progress yang di-dock di panel kanan.
- **Render/editor parity** yang dipersist: overlay timeline, flag shot yang dikecualikan, gating soundtrack, durasi frame-quantized, ekstensi frame `tpad`, dan graph audio overlay-only.
- **Migrasi project v1 → v2** dan penyimpanan project via backend Electron + fallback localStorage.

Verifikasi otomatis terbaru:
- TypeScript: `desktop/tsconfig.json` dan `desktop/tsconfig.electron.json` → **lulus (0 error)**.
- Suite studio: **25 file / 231 test lulus**.
- Parity regression khusus: `studio-editor-render-parity.test.ts` dan `studio-luxury-project-parity.test.ts` → **lulus**.

Belum diverifikasi: UI visual/browser click-through, performa render produksi, dan restart app Electron untuk perubahan main-process.

## 2. Arsitektur & Modul Utama

### 2.1 Frontend (Renderer)

| File | Peran |
|---|---|
| `desktop/src/studio/CreativeStudioView.tsx` | Shell utama Creative Studio; tab Flow Canvas / Studio Editor; sinkronisasi project backend; pemilihan akun Flow; panel recovery job. |
| `desktop/src/studio/FlowCanvas.tsx` | Canvas interaktif (xyflow): node shot/teks/gambar/video, edge, Auto-Pilot progress dock, completion action. |
| `desktop/src/studio/StudioEditor.tsx` | Editor multitrack, inspector, preview compositor, export. |
| `desktop/src/studio/composition.ts` | **Evaluator komposisi kanonik** bersama editor/preview/export (frame-based). |
| `desktop/src/studio/types.ts` | Skema data project v2, shot, overlay, SFX, timeline, render state, migration. |
| `desktop/src/studio/templates.ts` | Template flow siap pakai. |
| `desktop/src/studio/canvasGraph.ts`, `graphValidator.ts` | Kompilasi graph canvas → rencana eksekusi, validasi koneksi. |
| `desktop/src/studio/historyState.ts`, `trackState.ts`, `editMath.ts` | Undo/redo, state track, kalkulasi edit. |
| `desktop/src/studio/PreviewCompositor.tsx`, `previewAudio.ts`, `timelineHelper.ts` | Preview visual/audio dan helper timeline. |
| `desktop/src/studio/ExportModal.tsx`, `JobRecoveryPanel.tsx`, `StudioErrorBoundary.tsx` | Modal export, recovery job, error boundary. |

### 2.2 Backend (Electron Main)

| File | Peran |
|---|---|
| `desktop/electron/services/studioProjectManager.ts` | CRUD project persisten. |
| `desktop/electron/services/studioService.ts` | Render FFmpeg (segment + master), overlay audio graph, frame parity (`tpad`). |
| `desktop/electron/services/studioTimelineBuilder.ts` | Perakitan timeline kanonik, shot yang dikecualikan, durasi frame-quantized, overlay. |
| `desktop/electron/services/studioJobManager.ts`, `studioAuthAuthority.ts` | Manajemen job dan otoritas auth Flow. |
| `desktop/electron/services/autoPilotOrchestrator.ts`, `autoPilotJobManager.ts` | Orkestrasi Auto-Pilot end-to-end. |
| `desktop/electron/services/workflow/*` | Compiler/validator/engine/executor workflow canvas, termasuk persistensi rencana render, overlay, flag excluded, gating soundtrack. |

### 2.3 Sumber Kebenaran Komposisi

`composition.ts` adalah satu-satunya evaluator komposisi yang dipakai oleh:
- Studio Editor (lane timeline & inspector),
- Preview compositor + audio engine,
- FFmpeg export.

Semua timing dinyatakan dalam **frame integer** (`secondsToFrames`/`framesToSeconds`) untuk mencegah drift floating point antar editor/preview/export.

## 3. Model Data & Migrasi

- Skema project: `schemaVersion: 2` (canonical hybrid production).
- `migrateStudioProject()` menormalisasi project lama (v1) ke v2: shot, soundtrack, voiceover, overlays, SFX, track state, canvas nodes/edges, render state.
- Field penting untuk parity:
  - `ShotItem.excludedFromRender?: boolean` — shot yang terputus dari canvas dikecualikan dari komposisi/preview/export.
  - `SoundtrackItem.excludedFromRender?: boolean` — BGM dikecualikan jika node Soundtrack terputus dari Flow Music.
  - `StudioRenderState` menyimpan `masterVideoPath`, `timelineRevision`, `executionId`, `renderedAt`, `status`, `history`.
- `mediaSignature()` di `CreativeStudioView` mendeteksi perubahan media dan menandai render lama sebagai `outdated`.

## 4. Fitur yang Diimplementasikan

### 4.1 Flow Canvas
- Node: teks, gambar, video, shot, soundtrack (Flow Music), voice (Edge-TTS).
- Reference notes pada shot dan media referensi.
- Wiring manual edge, unplug/plug, penghapusan edge via tombol × dan Delete.
- Custom tooltip, keyboard shortcuts: undo/redo/copy/paste/delete.
- Persistensi layout canvas (`canvasLayout` v1/v2) dan node ekstra (`canvasNodes`).

### 4.2 Prompt Composition
- Komposisi prompt dari karakter, media referensi, arahan teks, dan placeholder filter.
- Validasi graph (`graphValidator.ts`) sebelum eksekusi.

### 4.3 Auto-Pilot
- Orkestrasi end-to-end: generate shot via Google Flow, TTS narasi, soundtrack Flow Music, render master.
- Progress di-dock di panel kanan (tidak menutupi canvas).
- Aksi penyelesaian: “Buka Folder Hasil Render” dan refresh project renderer sebelum membuka Studio Editor.
- Persistensi rencana render (overlay, flag excluded, gating soundtrack) agar editor menampilkan master yang benar.

### 4.4 Studio Editor & Render
- Multitrack timeline (v1/v2 visual, a1/a2/a3 audio) dengan track state (mute/solo/visible/volume).
- Overlay clip (image/video/text) dengan transform, opacity, timing.
- SFX clips dengan gain/fade.
- BGM dengan ducking (autoDuckingDb).
- Frame-quantized timeline durations.
- `tpad=stop_mode=clone` untuk ekstensi frame agar durasi container tidak memotong stream 8.00s/24fps.
- Overlay-only audio graph handling (filter_complex tetap dibangun jika ada overlay meski tanpa BGM/SFX).
- Export FFmpeg dengan resolusi sesuai aspect ratio (16:9, 9:16, 1:1, 2.39:1).

### 4.5 Penyimpanan & Sinkronisasi
- Project disimpan di backend (`studioSaveProject`/`studioListProjects`/`studioGetProject`/`studioDeleteProject`) dengan debounce 350ms.
- Fallback localStorage untuk mode web mandiri.
- Refresh project dari backend saat event eksekusi (`onStudioExecutionEvent`).
- Guard `projectStoreReady` agar save tidak terjadi sebelum list backend termuat.

## 5. Render/Editor Parity (Perbaikan Utama)

Perbaikan parity yang sudah diterapkan dan teruji:

1. **Persisted canvas overlays** — overlay dari canvas disimpan ke project dan muncul di editor/timeline/export.
2. **Excluded-shot flags** — shot yang terputus tidak muncul di komposisi/preview/export; editor menampilkan master yang Auto-Pilot render.
3. **Soundtrack gating** — BGM dikecualikan jika node Soundtrack terputus dari Flow Music, namun aset tetap disimpan.
4. **Frame-quantized timeline durations** — semua durasi dalam frame integer.
5. **tpad frame extension** — mencegah pemotongan stream pendek di container.
6. **Overlay-only audio graph** — filter_complex tetap dibangun bila ada overlay visual meski tidak ada audio tambahan.

Semua komponen (editor, preview, export) memakai `buildComposition()` yang sama, sehingga durasi/overlay konsisten.

## 6. Pengujian

### 6.1 Suite Studio (terbaru)
- File test: 25 (`tests/studio-*.test.ts`)
- Test: **231 lulus**, 0 gagal.
- Durasi: ~22.6s.

### 6.2 Test Parity Khusus
- `tests/studio-editor-render-parity.test.ts` — overlay & skipped-shot parity → **lulus** (~6.3s).
- `tests/studio-luxury-project-parity.test.ts` — parity dengan project “Luxury Brand & Aesthetic Commercial (Salinan)” sebagai fixture kondisional (klon ke storage uji, tidak memodifikasi project asli) → **lulus** (~15.5s).

### 6.3 Cakupan Tematik (berdasarkan nama file test)
- Canvas execution & graph compile.
- Canvas overlays.
- Editor/render parity & luxury project parity.
- Phase 11–15 (UX, templates, consolidated integration, worker lifecycle, persistent jobs, recovery hardening, security/verification, identity provenance, workflow engine, music automation, Auto-Pilot forensics/production reality).
- Project isolation.
- Resize observer execution.
- Shot prompt.
- Workflow e2e & execution.

## 7. Verifikasi Teknis

| Pemeriksaan | Hasil |
|---|---|
| `npx tsc -p desktop/tsconfig.json --noEmit` | Lulus (0 error) |
| `npx tsc -p desktop/tsconfig.electron.json --noEmit` | Lulus (0 error) |
| `npx vitest run tests/studio-*.test.ts` | 25 file / 231 test lulus |
| `npx vitest run tests/studio-editor-render-parity.test.ts tests/studio-luxury-project-parity.test.ts` | 2 file / 2 test lulus |

Catatan: verifikasi visual UI (klik, navigasi, screenshot multi-viewport) **tidak** dilakukan. Verifikasi hanya kompilasi + test otomatis.

## 8. Keterbatasan & Risiko yang Diketahui

1. **Perubahan main-process** memerlukan restart app Electron agar efektif saat menjalankan app built.
2. **Auto-Pilot bergantung pada akun Google Flow** yang valid dan sesi browser; tidak diuji secara live dalam suite (hanya mock/fixture).
3. **Project “Luxury Brand”** digunakan sebagai fixture kondisional; test melewati jika project tidak ada di storage lokal.
4. **Tidak ada verifikasi visual** — tampilan/interaksi canvas, tooltip, dock progress, dan editor belum diperiksa secara manual.
5. **Working tree kotor**: banyak file audit lama dihapus dan file baru ditambahkan; laporan ini menggambarkan state kerja saat ini, bukan baseline bersih.
6. **Performa render produksi** (durasi panjang, resolusi 4K, banyak overlay) belum diukur; klaim performa tidak dibuat.
7. **Ketergantungan FFmpeg** di lingkungan pengguna; ketersediaan binary tidak diaudit di sini.

## 9. Rekomendasi Lanjutan (Opsional)

- Lakukan smoke test manual: buat project baru → jalankan Auto-Pilot → buka Studio Editor → export master → verifikasi durasi/overlay.
- Tambahkan test untuk kasus reconnect edge (plug/unplug) dan undo/redo pada canvas.
- Ukur waktu render untuk project panjang (≥ 60s) dengan overlay ganda.
- Dokumentasikan skema migrasi v1→v2 dan prosedur recovery project.

## 10. Catatan Working Tree

`git status` menunjukkan banyak perubahan belum di-commit (modifikasi, penambahan modul Creative Studio, dan penghapusan audit lama). Laporan ini tidak mengubah kode; hanya menambahkan file audit ini. Jika ingin baseline bersih, commit atau stash perubahan terlebih dahulu.
