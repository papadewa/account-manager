# Phase 11 / Admin System — Download Analytics

Status: **Diimplementasikan dan diuji lokal — belum diterapkan ke produksi**.

## Implementasi saat ini

- SQLite memakai migrasi `014_download_analytics`; PostgreSQL memakai `postgres_006_download_analytics` dengan checksum. Kedua engine memakai schema event dan query agregasi bersama.
- `GET /api/v1/releases/download/:releaseId` mencatat permintaan valid lalu mengirim 302. `GET /api/v1/admin/downloads` menyediakan agregasi hanya bagi ADMIN.
- Website dan portal membentuk tautan dari ID release API. Jika belum ada release, halaman menampilkan download belum tersedia; tautan cadangan langsung ke installer lama telah dihapus dari alur halaman.
- Dashboard tersedia di **Rilis Aplikasi → Application Downloads**. Semua kartu dan tabel mengikuti filter. Tanpa tanggal, total/unique dan tabel mencakup seluruh histori yang tersedia, sedangkan grafik menampilkan 30 hari terakhir. Dengan tanggal, grafik mengikuti rentang yang sama (maksimal 366 hari). Tabel performa dibatasi 1.000 release dengan pemberitahuan untuk mempersempit filter.
- Cookie `am_download_client` berisi UUID acak, `HttpOnly`, `SameSite=Lax`, `Secure` pada HTTPS/produksi, dan hanya dikirim ke path download. Masa berlaku 365 hari sejak unduhan terakhir. Event dipertahankan selama histori analytics diperlukan, tanpa penghapusan otomatis, agar total dan distinct unique historis tetap dapat dihitung. Jika retensi kelak diperpendek, label periode histori wajib ikut berubah.
- `user_id` selalu NULL pada tahap ini: unduhan tidak dikaitkan dengan akun. Tidak ada IP, hash IP, fingerprint, atau token sesi pada tabel event. Pembatas request memakai mekanisme keamanan backend yang sudah ada, terpisah dari penyimpanan analytics.
- Metadata installer saat ini dibedakan melalui platform/architecture/channel. Kolom `installer_type` belum ditambahkan karena katalog release belum memiliki metadata tersebut.
- Batas endpoint download adalah 60 permintaan/menit per kunci pembatas request backend, di samping pembatas umum. HEAD tidak dihitung; prefetch/prerender yang dikenali mendapatkan 204. Unknown source dinormalisasi menjadi `direct`.
- Kegagalan menulis event tetap mengirim redirect dan menghasilkan pesan monitoring tanpa rincian pribadi. Angka dapat lebih rendah selama insiden pencatatan; endpoint ini tidak membuktikan transfer installer selesai.

Bagian di bawah mempertahankan definisi produk dan kriteria penerimaan. Detail penerapan ada di `web/server/deployment/RUNBOOK-RELEASE-MANAGEMENT.md`.

### Hasil verifikasi lokal

- 16 tes integrasi download lulus: 8 skenario yang sama pada SQLite dan PostgreSQL lokal dengan schema sementara (termasuk redirect, distinct unique, batas WIB, autentikasi/filter, kegagalan pencatatan, penghapusan release, dan migrasi idempoten).
- 112 tes UI/regresi lulus dalam 7 suite: download analytics UI, portal UI, Admin UI, bug reports Admin, updater, server, dan konfigurasi PostgreSQL. Lima tes UI download mencakup rendering aman, error/retry, respons filter terlambat, validasi tanggal, serta tautan tracking.
- Typecheck backend dan build produksi website lulus. Pengujian ini bukan klaim bahwa seluruh suite repository telah dijalankan.
- Pratinjau browser memakai database in-memory dengan data sintetis. Tampilan desktop dan ponsel, grafik, filter tanpa hasil, dan reset diperiksa. Data produksi tidak dipakai atau dimigrasikan.

Download Analytics memperluas Release Management di Phase 11, bersama administrasi order/payment, promo management, dan admin notifications. Tidak dibuat phase baru. Release/version menjadi pusat tracking; global counter hanya merupakan agregasi event.

## Batas pengukuran

**Download ≠ install ≠ active user.** Satu download adalah satu permintaan GET valid ke endpoint tracking yang tercatat sebelum backend mengirim redirect ke installer. Angka ini tidak membuktikan transfer selesai, installer dijalankan, atau aplikasi diaktifkan. UI harus menjelaskan arti metrik tersebut.

- Total Download: semua permintaan unduhan valid yang tercatat, termasuk unduhan berulang.
- Unique Download: jumlah identifier anonim berbeda dalam rentang dan filter yang dipilih. Refresh atau unduhan ulang dengan identifier yang sama menambah total, tetapi tidak menambah unique.
- Unique global dihitung distinct lintas release, bukan penjumlahan unique setiap release atau setiap hari.
- Unique merupakan estimasi browser/profil, bukan jumlah orang: penghapusan cookie atau penggunaan perangkat lain dapat menambah unique. Tanpa identifier yang bertahan, unique dapat terlalu tinggi; tampilkan keterbatasan ini.
- Metadata fetch, pembukaan halaman download, HEAD, prefetch yang dikenali, release tidak tersedia, dan URL tujuan tidak valid tidak dihitung. Bot yang tidak terdeteksi masih dapat memengaruhi angka.
- Pelacakan hanya berlaku sejak fitur diaktifkan. Jangan mengarang histori sebelum aktivasi atau mengisi grafik dengan data contoh sebagai data produksi.

## Dashboard Admin

Tempatkan bagian **Application Downloads** pada Release Management:

1. Kartu Total Download, Unique Download, Today, 7 Days, dan 30 Days.
2. Grafik download harian dengan tanggal kosong diisi nol; kegagalan query harus tampil sebagai error, bukan nol.
3. Tabel Release Performance: version, platform, architecture/installer, downloads, unique, dan released date.
4. Rincian serta filter sumber unduhan, release/version, platform, architecture, dan rentang tanggal.

Simpan timestamp dalam UTC. Default kalender dashboard adalah Asia/Jakarta dan tampilkan timezone. Today dimulai tengah malam lokal; 7/30 Days mencakup hari ini dan 6/29 hari kalender sebelumnya. Gunakan batas awal inklusif dan akhir eksklusif yang sama untuk kartu, grafik, tabel, dan unique. Saat filter diterapkan, label menjelaskan bahwa total mengikuti filter.

## Model event

Gunakan `application_versions` yang sudah ada sebagai sumber release; jangan membuat katalog versi kedua.

| Field | Rencana penggunaan |
| --- | --- |
| `id` | ID event yang dibuat server |
| `release_id` | Relasi ke `application_versions.id`, nullable hanya bila release telah dihapus |
| `version` | Snapshot versi saat event dibuat |
| `platform` | Snapshot platform dari release |
| `architecture` | Snapshot x64/ARM dan arsitektur lain dari release |
| `release_channel` | Snapshot channel dari release |
| `installer_type` | Jenis artefak bila sudah tersedia sebagai metadata; jangan menebak dari input pengunjung |
| `source` | Label tervalidasi seperti `landing-page`, `promo`, `direct`, atau `portal` |
| `anonymous_client_id` | Identifier acak anonim; bukan IP atau fingerprint perangkat |
| `downloaded_at` | Waktu server dalam UTC |
| `user_id` | Nullable; hanya dari sesi terverifikasi, tidak wajib login untuk download |

Pertahankan snapshot event ketika release dihapus, dengan relasi `ON DELETE SET NULL` atau kebijakan setara. Penghapusan akun mengosongkan `user_id` tanpa menghapus angka historis. Siapkan indeks waktu, release/waktu, serta identifier/waktu berdasarkan query agregasi.

Gunakan identifier acak first-party melalui cookie server dengan `HttpOnly`, `Secure` pada HTTPS, dan `SameSite=Lax`. Jangan menyimpan IP mentah, hash IP, email, token sesi login, user-agent lengkap, atau fingerprint untuk analytics. Jangan menerima `user_id`, metadata release, atau timestamp dari query pengunjung. TTL identifier dan retensi event mengikuti keputusan implementasi di atas; laporan all-time unique hanya boleh diklaim sepanjang histori identifier masih tersedia, bukan dengan menjumlahkan unique harian.

## Alur download

Rancangan endpoint mengikuti namespace API yang ada:

```text
Tombol Download pada website/portal
  → GET /api/v1/releases/download/:releaseId?source=landing-page
  → backend mencari release yang diminta dan memvalidasi ketersediaannya
  → backend memvalidasi URL melalui safeReleaseDownloadUrl
  → backend mencatat download_events dengan metadata release dari database
  → 302 redirect ke URL CDN/storage atau signed URL
  → browser mengambil installer langsung dari CDN/storage
```

Pilihan versi eksplisit harus mengarah ke versi tersebut. Untuk tombol latest, website mengambil release aktif dari metadata API sebelum membentuk tautan tracking. Jangan diam-diam mengalihkan permintaan versi tertentu ke versi lain.

- Jangan menerima URL tujuan dari query pengunjung. Pertahankan kebijakan HTTPS dan configured release origin yang sudah ada.
- Redirect memakai `Cache-Control: no-store`; konfigurasi proxy/CDN harus melewati cache untuk endpoint tracking agar permintaan berikutnya tetap mencapai backend.
- Normalisasi `source` dengan daftar label dan panjang terbatas; default `direct`. Jangan menyimpan URL referrer atau query campaign bebas yang dapat berisi data pribadi. Atribusi source adalah label, bukan bukti sumber yang terverifikasi.
- Pasang pembatasan request sesuai pola backend yang ada. HEAD tidak boleh otomatis mencatat event melalui handler GET.
- Jika pencatatan analytics gagal setelah release tervalidasi, tetap layani redirect dan laporkan kegagalan melalui monitoring tanpa data pribadi. Dashboard harus mengakui kemungkinan undercount selama insiden.
- Pengambilan metadata dan auto-updater tetap terpisah dari download manual. Jika updater kelak diukur, gunakan kategori sendiri agar angka download installer tidak tercampur.

## Integrasi dan urutan implementasi

1. Tambahkan migrasi dan repository event pada kedua jalur backend: SQLite dan PostgreSQL. PostgreSQL merupakan sumber produksi sebagaimana runbook release yang ada.
2. Tambahkan endpoint redirect publik dengan validasi release, cookie anonim, pencatatan, dan penanganan kegagalan.
3. Arahkan seluruh CTA unduhan installer website/portal melalui endpoint tersebut; metadata URL untuk updater tidak diubah menjadi tracking manual.
4. Tambahkan API agregasi admin dengan autentikasi dan pemeriksaan role ADMIN, rentang/filter tervalidasi, dan respons `no-store`. Jangan mengekspos identifier individu ke dashboard.
5. Tambahkan kartu, grafik, tabel release, filter, serta keadaan loading, empty, dan error pada Admin. Ikuti mekanisme penyajian/sinkronisasi aset Admin yang sudah ada.
6. Verifikasi lokal kedua jalur database dan alur browser sebelum rollout migrasi/API, kemudian website dan Admin.

## Kriteria penerimaan

- Dua GET dari identifier sama menghasilkan total 2 dan unique 1; identifier lain menambah unique.
- Identifier sama mengunduh dua release: unique global 1, unique masing-masing release 1.
- Hitungan rentang waktu benar pada pergantian hari Asia/Jakarta; grafik nol dan filter konsisten dengan tabel.
- Release hilang atau URL tidak valid tidak menghasilkan event maupun redirect berbahaya. HEAD, metadata, dan prefetch yang dikenali tidak dihitung.
- Redirect tetap berjalan ketika analytics gagal, dan kegagalan dapat diamati tanpa menyimpan data pribadi.
- Agregasi tidak bisa diakses pengguna anonim atau role USER; respons admin tidak mengandung identifier anonim atau data user individual.
- Event menggunakan metadata server, source terbatasi, dan tidak menyimpan IP mentah atau token sesi.
- Penghapusan release tidak merusak histori; SQLite dan PostgreSQL menghasilkan agregasi setara.
- Semua CTA unduhan manual melewati tracking; alur updater, signature, dan kebijakan release URL tetap lulus regresi.

## Pengembangan berikutnya

Event anonim `first_launch` dan `app_version` dapat direncanakan terpisah untuk funnel download → first launch → active user → upgrade PRO. Tahap ini hanya mengukur download; first launch juga tidak boleh langsung dilabeli sebagai keberhasilan instalasi. Telemetri desktop dan atribusi konversi belum termasuk scope ini.
