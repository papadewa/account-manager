# PHASE 13E.1 — BRAND COMMUNICATION, CONVERSION UX & VISUAL STORYTELLING REPORT

> Laporan baseline sebelum penambahan Coffee Moment. Hasil akhir spesifikasi terbaru (15 bagian, coffee/support, dan hasil tes terbaru) ada di `C:\laragon\www\account-manager\web\public\PHASE13E.1-CLOSURE-REPORT.md`. Angka/urutan di bawah dipertahankan sebagai catatan implementasi awal, bukan status terbaru.

Tanggal: 4 September 2026. Repository: `C:\laragon\www\account-manager`.

## Verdict dan gate

**PHASE 13E.1: COMPLETE — BRAND COMMUNICATION & CONVERSION UX READY**

| Gate | Hasil |
| --- | --- |
| HOMEPAGE COMMUNICATION FLOW | PASS |
| PROBLEM → SOLUTION NARRATIVE | PASS |
| FREE VALUE COMMUNICATION | PASS |
| PRO GROWTH COMMUNICATION | PASS |
| PRICING COPY CENTRALIZED | YES |
| HOMEPAGE COPY CENTRALIZED | YES |
| BUSINESS DATA SEPARATE FROM COPY | YES |
| FAKE TESTIMONIALS | NO |
| UNSUPPORTED CLAIMS | NO — klaim pada permukaan yang diubah diperiksa terhadap implementasi |
| PLACEHOLDER SYSTEM | READY |
| HEAVY PLACEHOLDER IMAGES | NO |
| AUTOPLAY VIDEO | NO |
| HEAVY CAROUSEL | NO |
| BELOW-FOLD LAZY POLICY | PASS — placeholder tanpa fetch, komponen aset mendatang default lazy |
| PUBLIC INITIAL LOAD | Estimasi konservatif 560.328 byte; dengan gzip kode sekitar 350.208 byte |
| PUBLIC BUILD | PASS, termasuk public TypeScript |
| SERVER TYPESCRIPT | PASS |
| SEO REGRESSION | PASS, 51 tes Phase 12.5E |
| PHASE 13E PRICING REGRESSION | PASS, 68 tes |
| DESKTOP MODIFIED | NO |

## Hasil implementasi (40 poin)

1. **Urutan homepage:** Hero → Problem Recognition → Reframe → Before/After → Product Overview → Core Capabilities → FREE → Growth/PRO → Pricing Preview → Security/Privacy → Social Proof (hidden) → FAQ → Final CTA. Urutan DOM sama pada mobile, tanpa pembalikan visual via CSS.
2. **Hero:** “Terlalu banyak akun. Terlalu banyak login ulang.” menjelaskan masalah, ruang browser/session per AKUN, CTA Download Gratis, anchor Lihat Cara Kerjanya, dan microcopy gratis/tanpa kartu/Windows.
3. **Problem:** empat skenario pendek—login berulang, kebingungan identitas, tab tersebar, dan menyiapkan ulang workflow. Tidak ada klaim bypass atau eksploitasi layanan.
4. **Reframe:** “Ini bukan sekadar multi-login.” diposisikan sebagai ruang kerja banyak alur berbasis akun, bukan mekanisme menyamarkan identitas atau melanggar aturan situs.
5. **Before/After:** panel SEBELUM memakai daftar dan garis putus-putus; panel DENGAN ACCOUNT MANAGER memakai label eksplisit, bobot teks, check, dan ruang yang lebih besar. Makna tidak bergantung pada warna.
6. **Product overview:** satu visual besar dengan lima anotasi GROUP, AKUN, TAB BROWSER, PRESET, Extensions. Caption menyatakan ilustrasi, bukan screenshot asli. Proof produk mencakup session, isolasi, preset, extension, perangkat, dan update.
7. **Core capabilities:** urutan manfaat organisasi → session persisten → tab → preset → extension → perangkat. Halaman Features menggunakan sumber manfaat yang sama, ditambah kontrol browser dan update yang sudah ada.
8. **FREE:** bagian utama “Belum yakin? Pakai dulu.” menegaskan paket kerja nyata, bukan trial berbatas waktu. Rp0, 5 GROUP, 10 AKUN, 1 PRESET, 1 TAB BROWSER per AKUN, 1 perangkat berasal dari respons API, tidak disalin menjadi konstanta marketing.
9. **Growth → PRO:** empat langkah FREE → penggunaan nyata → kebutuhan bertambah → PRO. Copy tidak menggambarkan FREE sebagai sengaja dibatasi agar tidak berguna.
10. **Preview pricing:** mengambil produk PRO_MONTHLY dari API yang sama dengan Pricing. Founder memakai current_price saat aktif; Standard memakai current_price setelah cutover. Periode tampil dari billing_cycle. Error/missing data tidak menghasilkan angka buatan; retry tersedia. Homepage hanya preview, bukan tabel paket kedua.
11. **Privacy:** dua kelompok data lokal/server. Password website, cookie website, dan isi halaman tidak diunggah aplikasi ke server Account Manager. Data autentikasi website tetap diproses website tujuan; Portal memiliki session sendiri. Server berwenang atas lisensi/perangkat. Tidak menjanjikan cloud sync.
12. **Social proof:** slot tersedia tetapi hidden, termasuk pada production build. Tidak ada testimoni, rating, logo pelanggan, atau jumlah pengguna palsu.
13. **FAQ:** 12 pertanyaan wajib, memakai native details/summary. Jawaban membedakan FREE/PRO, penyimpanan lokal, autentikasi website/Portal, penggantian perangkat, kapasitas PRO publik dari API, Lifetime, extension, expiry, klaim/aktivasi pertama, kompatibilitas website, dan pemisahan session. Saat API gagal, FAQ kapasitas menampilkan penjelasan tidak tersedia, bukan angka default.
14. **Final CTA:** hanya Download Gratis dan Lihat Harga PRO. Tidak ada CTA Portal atau pembelian tambahan yang bersaing di bagian penutup.
15. **Pricing page:** FREE untuk mulai; Monthly fleksibel; Yearly tetap satu-satunya kartu featured/Best Value; Lifetime alternatif sekali bayar. Copy diperjelas tanpa mengubah rendering harga, prioritas Yearly, diskon, URL, atau perilaku CTA aman yang sudah ada.
16. **Arsitektur konten:** narasi Home, FAQ, Features, Pricing, dan label visual terpisah dari komponen rendering. Tidak membuat konfigurasi bisnis baru. Header/footer navigasi dan halaman Portal tetap memakai implementasi sebelumnya.
17. **File Product Owner:** lima file absolut dicantumkan pada bagian khusus di bawah. Panduan MARKETING-COPY.md menjelaskan token, batas pengeditan, dan penggantian visual. Penggantian Best Value → Paling Hemat tetap cukup satu sumber.
18. **Pemisahan bisnis:** harga, siklus, activation_limit, external_purchase_url, dan status Founder tetap dari API/commerce config server. Konten hanya interpolasi teks. Tidak ada perubahan quota, lisensi, counter, schema, atau endpoint. Kunci produk pada pricing hanya pemetaan kontrak existing.
19. **Hierarki DKV:** satu judul utama per bagian, hero dominan, satu visual overview, FREE diberi bidang warna kontras. Teks inti tetap lebih dominan daripada detail dekoratif.
20. **Kontras DKV:** mempertahankan identitas dark/gold, menggunakan ukuran, garis, label, list, dan bobot tipografi. Before/After tetap bermakna tanpa warna; fokus keyboard terlihat.
21. **Ritme DKV:** bagian teks dan visual bergantian, problem/capability memakai kelompok pendek, reframe diberi ruang lebih besar, pricing ringkas muncul sesudah manfaat dan FREE.
22. **Sistem placeholder:** MarketingVisual reusable, CSS/HTML dan ikon existing, responsif, tanpa request gambar. MarketingImage adalah kontrak penggantian aset nyata mendatang dan belum dipasang pada homepage.
23. **ID placeholder:** PRODUCT_HERO, WORKFLOW_BEFORE_AFTER, MAIN_PRODUCT_OVERVIEW, PRESET_DEMO, EXTENSION_DEMO, SOCIAL_PROOF. ID hanya data attribute; tidak ada label developer “asset missing” di produksi.
24. **Asset ownership:** aset baru nantinya hanya di web/public/public/brand, marketing, atau screenshots. Tidak ada import desktop/public. Aset brand lama dipertahankan; tidak ada raster baru.
25. **Format gambar:** AVIF dengan fallback WebP, varian 480/768/1280 dan srcset/sizes. SVG untuk ikon/diagram; PNG hanya bila diperlukan. Target hero 100–200 KB, screenshot besar 150–250 KB, sekunder 80–150 KB.
26. **Lazy loading:** MarketingImage default lazy/auto/async, wajib alt dan dimensi. Eager/high hanya lewat opt-in critical untuk hero yang benar-benar diperlukan. Placeholder saat ini tidak melakukan image fetch.
27. **Video:** tidak ada video/autoplay/embed. Kebijakan mendatang thumbnail → klik → lazy-load, tanpa preload MP4 besar.
28. **Carousel:** tidak ada slider/carousel atau dependency tambahan. Bukti produk tampil statis.
29. **Font/icon:** request Google Fonts yang sebelumnya blocking dihapus. System UI/Segoe UI dipakai; penggunaan font display lama diberi fallback konsisten. Ikon memakai Lucide yang sudah terpasang. Tidak menambah font, font weight, animation library, package, atau lockfile.
30. **Responsive:** browser diperiksa pada 1440×900, 768×1024, 390×844, dan 320×740. Home tidak melebar horizontal. Desktop problem 4 kolom/capabilities 3; tablet 2; mobile 1. Before/After, FREE, privacy bertumpuk pada mobile. Pricing 4/2/1 kolom dan tidak overflow.
31. **Accessibility:** satu h1, level heading berurutan, native links/buttons/details/summary, label ilustrasi, caption, focus-visible, reduced-motion CSS. Enter pada secondary CTA memfokuskan #cara-kerja; Enter pada FAQ membukanya dan menunjukkan outline; menu mobile dapat dibuka/ditutup dengan keyboard. Ini verifikasi terarah, bukan sertifikasi audit aksesibilitas menyeluruh.
32. **SEO:** canonical, OG, robots, sitemap, portal noindex, HTML revalidation, dan hashed asset cache satu tahun immutable dipertahankan. Shared SEO tidak diubah karena deskripsi lama masih faktual dan relevan. Phase 12.5E regression lulus.
33. **Audit klaim:** session persisten/pemisahan didukung desktop/electron/browser/profileManager.ts; lokasi data didukung portable.ts; payload platform pada services/apiClient.ts tidak mengunggah cookie/password browser; server routes/app.ts mengelola identitas/lisensi/perangkat/resource validation; expiry/Lifetime oleh entitlementService.ts; device release oleh deviceService.ts; klaim/aktivasi oleh licenseClaimService.ts/licenseStartService.ts. FAQ menyebut pembatasan website/extension dan tidak menjanjikan semua website kompatibel, layanan Lifetime abadi, perangkat unlimited, sinkronisasi cloud, team collaboration, atau pembayaran otomatis. Audit ini menilai alur aplikasi first-party, bukan menjamin perilaku extension pihak ketiga.
34. **Ukuran build aktual:** index.html 678 byte; JS index-BP6K46K-.js 266.329 byte; CSS index-CehOFYAm.css 31.317 byte. Total HTML+JS+CSS 298.324 byte. Gzip lokal berturut-turut 400 / 80.456 / 7.348 byte, total 88.204 byte. Build 1.853 modules berhasil.
35. **Estimasi initial load:** kode 298.324 + app_icon.png 144.709 + favicon.ico 117.295 = **560.328 byte (~560 KB)** tanpa kompresi. Jika kode disajikan gzip: **350.208 byte (~350 KB)**. Logo header/footer dihitung sekali sebagai URL sama; og.png bukan aset viewport awal. Tidak ada font eksternal/gambar hero/video. Ini estimasi aset produksi dari file, bukan pengukuran transfer jaringan/TTFB/Core Web Vitals; respons API, header, dan pilihan kompresi hosting dapat menambah selisih kecil. Kedua estimasi di bawah 1 MB. Bundle masih memakai strategi SPA existing; code splitting dan optimasi aset brand lama bukan syarat fase ini.
36. **Tes baru:** 33 tes Phase 13E.1 mencakup narasi, CTA, semua section, API FREE/pricing, perubahan nilai fixture, retry/error, fakta FAQ, social hidden, content customization, fitur shared, pemisahan nilai bisnis, placeholder tanpa fetch, kontrak AVIF/WebP/lazy, batas responsive CSS, heading, fokus dan reduced motion. Uji browser melengkapi assertion DOM/CSS; jsdom tidak diklaim menguji layout piksel.
37. **Hasil tes:** 7 file, **220/220 PASS**. Phase13E pricing 51 + UI17; Phase13C claim19 + UI5; Phase12.5D UI44; Phase12.5E integration51; Phase13E.1 UI33. Public TypeScript/build PASS; server:typecheck PASS. Tidak menjalankan atau mengubah tes Desktop di fase ini.
38. **File produksi diubah:** lihat daftar lengkap di bawah, termasuk artefak build. Existing regression test hanya disesuaikan untuk teks Home/Features yang sengaja berubah dan label perangkat berbahasa Indonesia. Assertion keamanan/harga tidak dilonggarkan.
39. **Di luar scope tetap utuh:** Desktop, Data/, database customer, backend/API, migrasi, pricing config, Founder rules/counter, license/device enforcement, claim/activation, admin, payment integration, dan dependency manifests. Visual QA memakai layanan asli dengan database di memori; tidak memakai state produksi. Panduan Sites diterapkan untuk hirarki/visual ringan, tetapi tidak dilakukan deployment atau migrasi stack karena bukan bagian implementasi fase ini.
40. **Kebutuhan aset tersisa:** screenshot produk asli terpilih, varian teroptimasi beserta alt, dan testimoni asli dengan izin publikasi bila tersedia. Placeholder tetap disengaja dan siap diganti. URL TokoTelegram riil dapat dikonfigurasi secara operasional kemudian; selama belum ada, CTA PRO disabled. Ini bukan blocker Phase 13E.1 dan bukan klaim bahwa commerce sudah live.

## PRODUCT OWNER CUSTOMIZATION FILES

- `C:\laragon\www\account-manager\web\public\src\content\homeContent.ts`
- `C:\laragon\www\account-manager\web\public\src\content\pricingContent.ts`
- `C:\laragon\www\account-manager\web\public\src\content\faqContent.ts`
- `C:\laragon\www\account-manager\web\public\src\content\featuresContent.ts`
- `C:\laragon\www\account-manager\web\public\src\content\visualContent.ts`

Panduan: `C:\laragon\www\account-manager\web\public\src\content\MARKETING-COPY.md`. Panduan pricing existing `PRICING-COPY.md` tetap berlaku.

## Daftar file perubahan tepat

Production source baru:

- `C:\laragon\www\account-manager\web\public\src\content\homeContent.ts`
- `C:\laragon\www\account-manager\web\public\src\content\faqContent.ts`
- `C:\laragon\www\account-manager\web\public\src\content\featuresContent.ts`
- `C:\laragon\www\account-manager\web\public\src\content\visualContent.ts`
- `C:\laragon\www\account-manager\web\public\src\components\MarketingVisual.tsx`
- `C:\laragon\www\account-manager\web\public\src\components\MarketingImage.tsx`
- `C:\laragon\www\account-manager\web\public\src\marketing.css`

Production source existing diubah:

- `C:\laragon\www\account-manager\web\public\src\pages\public\HomePage.tsx`
- `C:\laragon\www\account-manager\web\public\src\pages\public\FeaturesPage.tsx`
- `C:\laragon\www\account-manager\web\public\src\content\pricingContent.ts`
- `C:\laragon\www\account-manager\web\public\src\styles.css`

Tes/dokumentasi:

- `C:\laragon\www\account-manager\tests\phase13e1_home_ui.test.tsx` — baru, 33 tes.
- `C:\laragon\www\account-manager\tests\preview-phase13e1.ts` — baru, helper QA lokal dengan database di memori.
- `C:\laragon\www\account-manager\tests\phase13e_pricing_ui.test.tsx` — label perangkat.
- `C:\laragon\www\account-manager\tests\phase12_5d_portal_ui.test.tsx` — heading Home/Features baru.
- `C:\laragon\www\account-manager\web\public\src\content\MARKETING-COPY.md` — baru.
- `C:\laragon\www\account-manager\web\public\PHASE13E.1-REPORT.md` — laporan ini.

Artefak dihasilkan ulang oleh public build:

- `C:\laragon\www\account-manager\web\public\dist\index.html`
- `C:\laragon\www\account-manager\web\public\dist\assets\index-BP6K46K-.js`
- `C:\laragon\www\account-manager\web\public\dist\assets\index-CehOFYAm.css`

Build normal mengganti bundle hashed lama dalam dist; aset public existing disalin ulang tanpa perubahan sumber. Tidak ada file Desktop atau data lokal pengguna yang ditulis oleh pekerjaan ini.

## Perintah validasi yang dijalankan

```text
npm run public:build
npm run server:typecheck
npx vitest run tests/phase13e1_home_ui.test.tsx tests/phase13e_pricing.test.ts tests/phase13e_pricing_ui.test.tsx tests/phase13c_portal_claim.test.ts tests/phase13c_portal_ui.test.ts tests/phase12_5d_portal_ui.test.tsx tests/phase12_5e_production_integration.test.ts --reporter=default --maxWorkers=2
```

Tidak ada perubahan logic server/config atau Desktop dalam fase ini. Tidak ada publikasi eksternal.
