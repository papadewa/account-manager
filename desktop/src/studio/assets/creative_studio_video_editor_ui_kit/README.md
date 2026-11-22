# Creative Studio — Video Editor UI Kit

Paket ini adalah fondasi visual dan komponen awal untuk redesain tab Video Editor.

## Isi
- `assets/icons/`: ikon SVG outline orisinal, dapat dipakai sebagai `<img>`, inline SVG, atau sprite.
- `assets/illustrations/`: placeholder visual kosong untuk state media; bukan footage produksi.
- `styles/tokens.css`: warna, typography, radius, spacing, focus ring.
- `styles/video-editor.css`: styling primitive, panel, button, tabs, clip, track, waveform.
- `components/`: contoh reusable React + TypeScript components.
- `examples/EditorExample.tsx`: contoh komposisi komponen.
- `docs/IMPLEMENTATION_PROMPT_ID.md`: prompt lengkap untuk coding agent.
- `mockups/`: gambar referensi visual.

## Cara integrasi
1. Salin folder `assets/` dan `styles/` ke struktur asset aplikasi.
2. Sesuaikan import CSS dengan bundler yang dipakai.
3. Adaptasikan komponen React ke design system dan state management repository.
4. Hubungkan callback komponen ke service/action existing; jangan memakai `console.log` pada production.
5. Jangan mengganti timeline, renderer, persistence, atau provider service dengan contoh dalam kit.

## Catatan penting
Komponen di paket ini adalah starter components, bukan pengganti engine aplikasi. Contoh data di `examples/` hanya untuk preview lokal. Semua data production harus berasal dari project context dan service yang sudah ada.
