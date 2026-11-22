# asds-director-ui — proposal v3

> Desain terbaru ada di **v4**: buka `index-v4.html`, lihat `README-v4.md`.
> Berkas v3 di bawah ini dibiarkan utuh sebagai pembanding.

Proposal UI untuk Tab Director, **terpisah dari aplikasi**. Folder ini berdiri sendiri:
HTML/CSS/JS statis, tanpa build, tanpa import ke `desktop/`, tanpa IPC, tanpa jaringan.
Data contoh dan suntingan hanya hidup di `localStorage` browser.

## Cara membuka

Dari akar repo:

```
node -e "const http=require('http'),fs=require('fs'),path=require('path');const root=path.resolve('proposals/asds-director-ui');const t={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8'};http.createServer((q,s)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';const f=path.join(root,p);fs.readFile(f,(e,d)=>{if(e){s.writeHead(404).end('404');return}s.writeHead(200,{'content-type':t[path.extname(f)]||'application/octet-stream'});s.end(d)})}).listen(5301,'127.0.0.1')"
```

Lalu buka `http://127.0.0.1:5301/`. Membuka `index.html` langsung dari disk juga bisa,
selama browser mengizinkan `localStorage` untuk `file://`.

## Isi v3

Empat mode di strip atas:

- **Direktur** — workbench: rail 5 skill sebagai tahap berurutan (Develop, Write,
  Storyboard, Video prompt, Edit) dengan kontrak dan gerbang; reel episode; tab
  Pacing, Screenplay, Storyboard, Kontinuitas; monitor 9:16 dengan editor shot.
- **Peta serial** — 24 baris episode: durasi terhadap target, status hook,
  cliffhanger, dan jumlah shot. Episode yang belum ditulis tetap terlihat.
- **Bandingkan cut** — dua episode diadu: ringkasan (durasi, target, rata-rata,
  shot terpanjang, prompt siap, hook, cliffhanger) dan selisih per shot.
- **Lembar produksi** — tabel siap cetak: timecode masuk–keluar, tipe, kamera,
  lokasi, tokoh, properti, aksi, prompt. Tombol Cetak memakai `@media print`.

Peningkatan yang diterapkan:

1. **Gerbang bisa diklik** — setiap temuan pemeriksaan dan gerbang tahap punya
   tombol sorot yang memfilter papan shot (`melewati 8 dtk`, `tanpa prompt`,
   `prompt tipis`, `tanpa aksi`, `shot pembuka`, `di luar peta beat`).
2. **Prompt builder terstruktur** — subjek, wardrobe/properti, lensa, cahaya,
   gerak, negatif; pratinjau langsung, tombol “Pakai prompt ini” dan “Salin prompt”.
3. **Undo/redo** — riwayat 80 snapshot, tombol di strip, `Ctrl+Z` / `Ctrl+Shift+Z`.
   Duplikat dan hapus shot meminta konfirmasi lebih dulu.
4. **Peta serial 24 episode** — durasi/target, hook, cliffhanger per episode.
5. **Jalur kontinuitas** — lane karakter dan properti dari data shot, catatan saat
   karakter muncul lagi tanpa `frame rujukan` sebelumnya.
6. **Playhead simulasi** — putar/jeda, garis waktu berjalan per 0,1 dtk, penanda
   shot aktif, monitor menampilkan posisi berjalan.
7. **Pemetaan naskah ↔ shot** — tiap episode punya `beats` (rentang blok naskah →
   nomor shot); panel Screenplay menandai beat tanpa shot dan shot di luar peta.
8. **Ekspor/impor JSON** — ekspor memakai bentuk `DirectorData` dari
   `desktop/src/studio/director/types.ts` (`scenes`, `visualPrompt`,
   `durationSeconds`, `skills`); impor menerima bentuk itu atau array internal.
9. **Bandingkan dua cut** — mode tersendiri, ringkasan dan selisih per shot.
10. **Lembar produksi siap cetak** — tabel per episode dengan rekap bawah.

Perbaikan kecil yang ikut masuk:

- Spesifikasi “Episode” di masthead dihitung dari data (3 dari 24), bukan hardcode 24.
- Tahap 01 dan 02 dihitung dari isi data (episode tertulis, jumlah karakter, hook,
  cliffhanger), bukan label tetap.
- Target durasi per episode: 72 / 66 / 60 dtk, dipakai di pacing, gerbang, peta
  serial, banding, dan lembar produksi.

## Data

`data.js` memuat 3 episode contoh (`SEED_EPISODES`), masing-masing dengan 10/8/7 shot,
naskah, peta beat, target, dan beberapa properti. Data contoh sengaja menyimpan
pelanggaran nyata: episode 1 punya tiga shot 9 dtk sehingga gerbang Storyboard gagal,
dan properti belum lengkap di sebagian shot.

Kunci penyimpanan: `asds-director-ui:data:v3` (v2 dibaca sekali sebagai fallback).
Tombol **Reset data contoh** mengembalikan semuanya.

## Batas

- Bukan aplikasi: tidak memanggil Flow Canvas, tidak menulis ke `desktop/`, tidak
  mengubah repository.
- Handoff, ekspor, dan impor bekerja lokal di browser; tidak ada server.
- Salin prompt memakai Clipboard API dan bisa diblokir browser.
- Tampilan sudah diperiksa pada 1440/1240/900/560 px secara struktur CSS, belum
  diuji per piksel di setiap peramban.

## Membuang proposal

```
rm -rf proposals/asds-director-ui
```

Baseline repo tetap di commit `95d2297` dengan tag `stable-director-2026-11-19`;
folder ini sengaja tidak di-commit.
