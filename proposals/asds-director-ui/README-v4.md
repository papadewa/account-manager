# asds-director-ui — desain v4

Usulan desain ulang untuk Tab Director, **masih terisolasi**. Tidak ada import ke
`desktop/`, tidak ada build, tidak ada IPC, tidak ada jaringan selain Google Fonts.
`app.js` dan `data.js` yang dipakai adalah berkas v3 yang sama; yang berubah hanya
kulit, struktur navigasi, dan dua panel baru.

Buka `index-v4.html` lewat server statis yang sama dengan v3.

## Arah

v3 memakai dua materi: kertas naskah terang dan monitor gelap, dengan aksen merah
rekam. Itu terbaca sebagai laporan, bukan alat kerja. v4 membalik arah: **aplikasi
jadi acuan, proposal jadi spesifikasi.**

- Satu permukaan meja gelap, konsisten dengan `desktop/src/index.css`.
- Brass `#d4af37` hanya untuk yang aktif, yang disetujui, dan satu aksi utama.
- Steel `#7e97a5` berarti belum ditulis atau belum dirender.
- Satu-satunya bidang terang adalah lembar naskah.

Tipografi: Instrument Sans untuk UI, JetBrains Mono untuk angka dan prompt, Courier
Prime hanya di dalam naskah.

## Struktur: lima tahap adalah navigasi

Tidak ada baris tab lagi. Dulu ada dua lapis navigasi untuk hal yang sama: tab
Pacing/Naskah/Papan shot/Kontinuitas di bawah, lima tahap di atas. Sekarang lima
tahap itu sendiri yang membuka panelnya, dan setiap judul panel sama dengan nama
tahapnya.

| Tahap | Panel | Isi |
| --- | --- | --- |
| Develop | Brief cerita | Premis, genre, target durasi, tone, gaya sinematik, aksi agen |
| Write | Naskah | Cakupan beat + naskah di atas kertas |
| Storyboard | Daftar shot | Shot, lensa, durasi, filter, tambah shot, tautan ke kontinuitas |
| Video prompt | Prompt per shot | Prompt tiap shot, status siap/tipis/kosong, aksi agen |
| Edit | Cut dan durasi | Timeline, metrik, pemeriksaan sebelum handoff, aksi agen |

Kontinuitas bukan tab dan bukan tahap keenam: ia sub-tampilan dari Storyboard,
dibuka lewat tautan di kepala panel dan ditutup dengan "Kembali ke shot".

## Di mana fitur panel lama ditempatkan

Panel `AI Director Studio` di aplikasi sekarang memuat brief dan kontrol sesi.
Di v4 keduanya dipisah menurut pemiliknya:

- **Sesi LLM** (akun/mesin, `Dola · Dola 1`, `Buka tab`, checkbox sesi tersimpan,
  peringatan fallback `Local rules`) ada di **dock asisten**, karena itu milik agen,
  bukan milik cerita. Peringatan fallback muncul saat sesi dimatikan.
- **Director story brief** (premis, genre, target durasi, tone dan ritme, gaya
  sinematik) ada di **tahap Develop**, karena brief itulah yang dibaca agen saat
  menulis 24 episode.
- **Generate director blueprint** menjadi aksi agen di kepala panel Develop
  ("Susun blueprint").
- **Episode aktif: 6 shot · 16 dtk** tidak diulang sebagai footer; angka yang sama
  sudah ada di kepala episode dan di rail.
- **Impor** hanya satu tempat, di topbar. Tombol tempel/impor kedua di panel brief
  dihapus.

## Duplikasi yang dihapus

1. Baris tab di bawah lima tahap — dihapus; tahap jadi navigasi tunggal.
2. Dua tombol handoff (kepala episode dan dock) — tinggal satu di kepala episode;
   dock menampilkan status siap/kunci, bukan tombol kedua.
3. Daftar lima tahap di dock dengan tombol "tulis" — dihapus; aksi agen ada di
   kepala panel tahap masing-masing, satu aksi per tahap.
4. Popover tahap yang mengulang kontrak dan gerbang plus tombol lompat — dihapus;
   kontrak dan gerbang tinggal di kepala panel.
5. "Video prompt" dan "Edit" yang dulu hanya membuka panel Papan shot dan Pacing —
   sekarang punya panel sendiri yang isinya sesuai nama tahap.
6. Tombol tulis dan handoff nonaktif di halaman kosong — dihapus, diganti status.

## Yang nyata dan yang simulasi

Nyata: gerbang tahap, pemeriksaan episode, pacing, cakupan beat, kontinuitas,
filter shot, undo/redo, ekspor/impor, lembar produksi, brief yang tersimpan di
browser, target durasi yang mengubah episode aktif, status prompt per shot, dan
pemilih sesi.

Simulasi, dan disebut di antarmuka: aksi agen per tahap dan usulan tulis ulang per
shot. Tidak ada model yang dipanggil. Di aplikasi, aksi yang sama diteruskan ke
`generateDirectorData` per tahap.

## Keadaan kosong

`index-v4-kosong.html` menunjukkan Director sebelum ada cerita: inspector hilang,
rail berisi 24 slot kosong, lima tahap dingin, handoff terkunci dengan alasannya,
satu lembar kertas sebagai satu-satunya bidang kerja, dan dock menunggu premis.

## Keputusan sebelum masuk `desktop/`

1. **Font**: Instrument Sans ditambahkan, atau tetap Poppins.
2. **Dock**: kolom keempat di layar lebar, drawer di bawah 1120 px.
3. **Lima tahap**: menggantikan baris tab, atau tetap ada tab untuk Kontinuitas.
4. **Kontrak LLM per tahap**: satu panggilan = satu episode atau batch 6 shot,
   JSON sempit, validasi setelah parsing, gerbang dihitung lokal.

## Berkas

- `index-v4.html` — shell v4 keadaan terisi
- `styles-v4.css` — seluruh gaya v4
- `assistant-v4.js` — navigasi tahap, brief, prompt sheet, sesi, dock
- `index-v4-kosong.html`, `styles-kosong.css`, `kosong-v4.js` — keadaan kosong
- `v4-develop.png`, `v4-prompt.png`, `v4-edit.png`, `v4-lembar.png`, `v4-kosong.png`
  — tangkapan 1440×900

v3 tidak diubah: `index.html`, `styles.css`, `styles-v3.css` masih bisa dibuka
sebagai pembanding.
