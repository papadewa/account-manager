# UAT — Creative Studio Audio Controls (CDP, live app)

Tanggal: 22 November 2026, 21:35–22:05 (local)
Build: dev (`npm run dev -- --remote-debugging-port=9222`), log `.tmp-uat/dev27.log` + `.tmp-uat/dev28.log`
Renderer: `http://127.0.0.1:5174` (Chromium 156 / Electron 45.2.2), CDP `http://127.0.0.1:9222`

## Metode

- Proyek uji terpisah `proj_uat_scratch_1` (klon dari `proj_1795265606123_d1`), dihapus setelah uji.
  Data user di `Data/database/` tidak diubah selain proyek scratch tersebut.
- Interaksi dilakukan lewat CDP `Runtime.evaluate` dengan event DOM asli (`mousedown`, `click`,
  native value setter + `input`) pada elemen yang dipakai user.
- Verdict: `PASS (live)` = teramati di DOM + state tersimpan; `BLOCKED` = jalur kode berjalan tetapi
  provider menolak (login/izin); `NOT EXERCISED` = sengaja tidak dijalankan.

## Hasil

| Skenario | Verdict | Bukti |
| --- | --- | --- |
| Tombol Solo "S" lane A2 | PASS (live) | `trackStates.a2.solo=true` tersimpan, tombol jadi `Matikan Solo Track`, tetap true setelah reload renderer |
| Fade In/Out narasi per klip (A1) | PASS (live) | `shots[0].narrationFadeIn=0.5`, `narrationFadeOut=0.35`; bertahan setelah reload |
| Duck per cue (A3) | PASS (live) | `musicCues[0].duck` true → false, tersimpan dan bertahan setelah reload |
| Regenerate BGM (cue) | BLOCKED + FIXED | Sebelum fix: "sukses" 8 ms dengan file lama. Sesudah fix: percobaan nyata 9 s, `status:"failed"`, `CHAT_SEND_FAILED ... Pastikan node Flow Music sudah login` (sesi Flow Music `login-required`) |
| Generate SFX (A2) | BLOCKED | UI: spinner → `Membuat SFX...`; error `API key ElevenLabs ditolak (401). Pastikan key punya izin Sound Effects.` (key ada, scope Sound Effects belum) |
| Ganti File… (BGM bed/cue) | NOT EXERCISED | Membuka native file picker; tidak diklik agar tidak meninggalkan dialog modal |

## Temuan & perbaikan

1. **Tombol Kunci Track tidak berfungsi** — `StudioEditor.tsx` merender tombol Lock/Unlock tanpa
   `onClick`, jadi status terkunci tidak pernah bisa diubah dari UI padahal gerbang
   `requireV1Unlocked` bergantung pada state itu.
   Perbaikan: `onClick={() => toggleTrackProperty(track.id, "isLocked")}`.
   Verifikasi: klik → `trackStates.v1.locked=true`, klik lagi → `false` (tersimpan ke disk).

2. **"Regenerate BGM" mengembalikan file yang sama** — `regenerateMusicCue` memakai
   `findReusableCue({ excludeProjectId })`, tetapi parameter itu hanya memengaruhi urutan
   (`sortByReusePreference`), bukan penyaringan. Pool reuse berisi cue milik proyek itu sendiri,
   sehingga regenerate mengembalikan `assetId`/`audioUrl` yang sama dalam 8 ms sementara file tetap
   bertanggal 21 Nov 16:36 — sukses palsu.
   Perbaikan: kandidat reuse yang `id === cue.assetId` atau `filePath === cue.audioUrl` tidak dipakai,
   sehingga jalur benar-benar memanggil Flow Music.

3. **Regenerate gagal membuat cue hilang dari timeline** — renderer menyimpan hasil `status:"failed"`
   ke proyek; lane A3 memfilter cue berstatus failed, jadi cue (beserta audio lamanya) lenyap dari
   timeline (5 strip → 4) dan sulit dipilih ulang.
   Perbaikan: kegagalan hanya ditampilkan sebagai pesan; cue lama yang masih punya audio tidak ditimpa.
   Verifikasi: setelah fix, A3 tetap 5 strip dan kelima cue tetap `status:"completed"`.

4. **Pesan error tampil dua kali** — panel cue merender `bgmRegenError` sekaligus
   `cue.status==="failed" && cue.error` dengan teks yang sama.
   Perbaikan: tampilkan `cue.error` hanya bila berbeda dari `bgmRegenError`.

5. **Bukan bug**: dua bar tab (`Media/Teks/Efek/Transisi/Audio/AI` dan
   `Clip/Transform/Efek/Audio/Transisi/AI Tools`) adalah tab Media Library dan tab Inspector — dua
   panel berbeda, bukan duplikasi.

## Pemeriksaan otomatis

- `npx tsc -p desktop/tsconfig.json --noEmit` → 0
- `npx tsc -p desktop/tsconfig.electron.json --noEmit` → 0
- `npx vitest run tests/studio-*.test.ts` → 332 lulus, 3 gagal (ketiganya sudah gagal sebelum
  perubahan ini): `studio-phase15b-worker-lifecycle` (5 vs 5.2), `studio-phase15f-autopilot-forensics`
  (`resolveFlowDuration(6)`), `studio-phase4-transitions` (`trackHeights` `bogus: 44`).

## Yang belum diverifikasi

- Audibility solo/mute dan hasil render akhir tidak didengar/dirender ulang; jalur mix-nya ditutup
  oleh `tests/studio-track-state-render.test.ts` (3 lulus) dan `composition.ts` (duck & fade).
- Regenerate BGM dan Generate SFX belum pernah sukses end-to-end karena blokir login Flow Music dan
  scope key ElevenLabs.
