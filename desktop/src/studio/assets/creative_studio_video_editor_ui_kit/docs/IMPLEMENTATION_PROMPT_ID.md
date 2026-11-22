# IMPLEMENTATION TASK — REDESAIN TAB VIDEO EDITOR CREATIVE STUDIO

Anda bertindak sebagai Senior Frontend Engineer dan Product UI Engineer. Implementasikan redesain tab **Video Editor** Creative Studio berdasarkan:
1. Screenshot referensi redesain pada folder `mockups/`.
2. UI Asset Kit pada folder `assets/`.
3. Design tokens pada `styles/tokens.css`.
4. Komponen reusable pada `components/`.

## TUJUAN
Ubah tab Video Editor yang sekarang menjadi workspace editing profesional yang rapi, efisien, responsif, dan konsisten. Desain mengadopsi pola editor non-linear modern: Media Library di kiri, Preview Monitor di tengah, Inspector di kanan, dan Timeline multitrack di bawah. Pertahankan identitas dark charcoal dengan aksen soft gold.

## WAJIB: AUDIT SEBELUM MENGUBAH KODE
- Baca struktur repository dan identifikasi framework, styling system, routing, state management, komponen Video Editor, timeline engine, preview renderer, media store, project persistence, serta integrasi Google Flow.
- Petakan semua kontrol yang sudah ada ke lokasi UI baru.
- Catat file yang akan disentuh dan risiko integrasinya.
- Jangan mulai dengan mengganti seluruh halaman atau membuat implementasi paralel yang tidak terhubung.
- Gunakan komponen dan design tokens dari UI kit ini sebagai referensi; adaptasikan ke arsitektur proyek yang sudah ada.

## STRUKTUR LAYOUT TARGET

### 1. Top Workspace Bar
- Informasi nama proyek dan rasio video.
- Status penyimpanan otomatis yang jelas.
- Undo/redo.
- Tombol Export Master Video sebagai primary action.
- Jangan menghilangkan navigasi utama Creative Studio.

### 2. Left Panel — Media Library
- Tab/kategori: Media, Efek, Transisi, Teks, Audio, AI.
- Daftar kategori media: Semua Media, Footage, Gambar, Audio, SFX, Musik, Generated (AI), Asset Proyek.
- Search, filter, import, thumbnail/list view.
- Tampilkan metadata yang tersedia: nama, tipe, durasi, resolusi, status digunakan.
- Drag-and-drop asset ke timeline harus memakai mekanisme project/media yang sudah ada.
- Jangan membuat asset contoh palsu pada production state.

### 3. Center Panel — Preview Monitor
- Preview harus tetap terhubung ke playhead dan timeline engine yang sekarang.
- Mendukung rasio project 9:16, 16:9, dan 1:1.
- Sediakan Fit, zoom, fullscreen, safe area/grid bila didukung.
- Playback, timecode, mute/volume, dan snapshot bila sudah tersedia.
- Jangan membuat video preview statis sebagai pengganti renderer aktual.
- Preview harus selalu menampilkan frame sesuai project dan posisi playhead aktif.

### 4. Right Panel — Contextual Inspector
Gunakan tab kontekstual:
- Clip
- Transform
- Efek
- Audio
- Transisi
- AI Tools

Inspector berubah sesuai jenis dan selection timeline:
- Video: source, start, duration, end, speed, transform, effects.
- Audio: volume, fade in/out, ducking, source.
- Text: konten, font, style, timing.
- Transition: type, direction, duration.
- AI Tools: prompt, SFX Tag, provider, generation status, Regenerate Shot, Ganti Footage.

Jangan menampilkan field yang tidak relevan untuk selection saat ini. Pertahankan validasi dan model data yang sudah ada.

### 5. Bottom Panel — Multitrack Timeline
- Timeline mengambil ruang vertikal yang cukup dan dapat di-resize.
- Track header memiliki lebar konsisten dan nama yang tidak terpotong.
- Pertahankan seluruh track yang sudah didukung.
- Thumbnail video harus terbaca; waveform audio terlihat.
- Playhead, ruler, timecode, selected clip, snap, zoom, dan scroll harus jelas.
- Track controls: lock, mute, hide/eye, solo bila didukung.
- Multi-select, split, duplicate, delete, ripple, snapping, drag, trim, dan keyboard shortcuts harus tetap bekerja.
- Jangan mengganti timeline engine dengan mock component.
- Jangan mengubah semantics, timing, atau struktur clip hanya demi tampilan.

## GOOGLE FLOW / AI FOOTAGE WORKFLOW
Pertahankan integrasi Google Flow yang sudah ada.
- Regenerate Shot harus memakai action/service yang sudah ada.
- Tampilkan lifecycle yang benar: Generating → Processing → Downloading → Validating → Completed/Failed.
- Tombol Ganti Footage hanya aktif setelah output lolos validasi.
- Sediakan preview hasil sebelum replace jika workflow saat ini mendukungnya.
- Replace harus atomik/aman dan mempertahankan posisi, durasi, track, hubungan audio, transisi, serta metadata clip yang relevan.
- Jangan menganggap download selesai sebagai bukti file valid.
- Jangan membuat mock status sukses atau mock provider response.

## DESIGN SYSTEM
Gunakan tokens dari `styles/tokens.css`.
- Background #0D1017
- Panel #171C26
- Surface #252D3A
- Border #333C4D
- Primary #E8B93F
- Success #32B889
- Warning #E09B42
- Danger #DF6268
- AI accent #8B5CF6
- Typography Inter/system sans-serif.
- Radius 6/10/14px; spacing berbasis kelipatan 4px.
- Gunakan ikon SVG dari `assets/icons/` atau ikon sistem yang sudah dipakai repository.
- Hindari emoji sebagai pengganti ikon produk.
- Gunakan hover, focus-visible, selected, disabled, loading, success, dan error state yang konsisten.
- Pastikan kontras dan ukuran target interaksi memadai.

## RESPONSIVE & RESIZABLE
- Desktop: tiga panel atas + timeline bawah.
- Panel kiri dan kanan dapat collapse/resize.
- Timeline height dapat resize.
- Pada viewport lebih kecil, panel dapat berubah menjadi drawer/tab tanpa menghilangkan fungsi.
- Hindari horizontal overflow pada toolbar dan inspector.
- Jangan mengorbankan ukuran preview atau timeline secara tidak proporsional.

## BATASAN KRITIS
- Jangan mengubah Flow Canvas, node design, atau workflow Flow Canvas.
- Jangan membangun ulang rendering engine, compositor, playback engine, timeline engine, atau project persistence.
- Jangan mengganti schema project atau clip tanpa kebutuhan yang terbukti.
- Jangan memutus integrasi provider Google Flow.
- Jangan menghapus fitur, shortcuts, event handler, atau capability yang sudah berjalan.
- Jangan menggunakan data hardcoded/demo pada production.
- Jangan melakukan refactor lintas modul yang tidak diperlukan.
- Semua panel harus membaca project context yang sama persis dengan project yang sedang terbuka.
- Cegah stale state dan cross-project asset contamination.

## RENCANA EKSEKUSI
1. Audit dan buat mapping kontrol lama → komponen baru.
2. Implementasikan design tokens dan primitive UI.
3. Redesain shell/layout tanpa mengubah engine.
4. Integrasikan Media Library dengan project asset store.
5. Integrasikan Preview Monitor dengan renderer/playhead aktual.
6. Integrasikan Inspector dengan selection dan model data aktual.
7. Integrasikan Timeline UI dengan timeline engine aktual.
8. Integrasikan ulang Google Flow actions dan state lifecycle.
9. Jalankan test dan regression suite setelah setiap tahap.
10. Lakukan visual QA pada portrait 9:16 dan landscape 16:9.

## ACCEPTANCE CRITERIA
- Semua fungsi lama tetap tersedia dan bekerja.
- Preview dan timeline sinkron.
- Inspector selalu mencerminkan selection aktif.
- Media Library menampilkan asset dari project aktif saja.
- Tidak ada asset lintas project.
- Timeline resize/zoom/scroll stabil.
- Drag/drop, split, trim, duplicate, delete, undo/redo dan shortcuts tidak regresi.
- Regenerate dan replace Google Flow menggunakan service aktual, bukan mock.
- Replace tidak mengubah posisi/durasi/relasi clip yang tidak dimaksud.
- Project save/load tetap kompatibel.
- Tidak ada error console, broken import, atau layout overflow.
- UI sesuai referensi desain dan tetap responsif.

## OUTPUT YANG HARUS DIBERIKAN AGENT
Sebelum coding: audit singkat, mapping komponen, daftar file yang akan diubah, dan risiko.
Setelah coding: ringkasan implementasi, file yang berubah, test yang dijalankan beserta hasil aktual, masalah tersisa, dan bukti bahwa workflow existing tidak rusak.

Mulai dari audit repository. Jangan mengklaim fitur selesai sebelum benar-benar diimplementasikan dan diuji.
