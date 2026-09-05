# PHASE 13E.1 — BRAND COMMUNICATION, CONVERSION UX & VISUAL STORYTELLING REPORT

4 September 2026 · `C:\laragon\www\account-manager`

Laporan penutupan untuk spesifikasi terbaru yang menambahkan **Human Support / Coffee Moment**. Menggantikan hasil baseline 13 bagian pada PHASE13E.1-REPORT.md. Implementasi sebelumnya dipertahankan kecuali delta yang diperlukan: coffee/support, pemindahan product-proof strip, dan perbaikan overflow viewport 320 px.

## Status eksplisit

| Gate | Hasil |
| --- | --- |
| PHASE SCOPE | 13E.1 ONLY |
| HOMEPAGE COMMUNICATION FLOW | PASS |
| PROBLEM → SOLUTION NARRATIVE | PASS |
| FREE VALUE COMMUNICATION | PASS |
| PRO GROWTH COMMUNICATION | PASS |
| COFFEE SUPPORT MOMENT | PASS |
| COFFEE COPY GUILT-FREE | YES |
| PRICING COPY CENTRALIZED | YES |
| HOMEPAGE COPY CENTRALIZED | YES |
| FAQ COPY CENTRALIZED | YES |
| COFFEE COPY CENTRALIZED | YES |
| BUSINESS DATA SEPARATE FROM MARKETING COPY | YES |
| FAKE TESTIMONIALS | NO |
| UNSUPPORTED CLAIMS | NO — pada copy yang diperiksa, dengan caveat produk tetap ditampilkan |
| PLACEHOLDER SYSTEM | READY |
| PRODUCT_HERO | READY |
| WORKFLOW_BEFORE_AFTER | READY |
| MAIN_PRODUCT_OVERVIEW | READY |
| DEVELOPER_COFFEE_NIGHT | READY |
| HEAVY TEMPORARY IMAGE ASSETS | NO |
| AUTOPLAY VIDEO | NO |
| HEAVY CAROUSEL | NO |
| PUBLIC PRO DEVICE DISPLAY | 2, dari API; diverifikasi pada ketiga paket PRO |
| YEARLY HERO | YES |
| FOUNDER BUSINESS RULE MODIFIED | NO |
| PRICING BUSINESS RULE MODIFIED | NO |
| LICENSE / ENTITLEMENT MODIFIED | NO |
| TOKOTELEGRAM INTEGRATION MODIFIED | NO |
| DESKTOP MODIFIED | NO |
| PUBLIC TYPESCRIPT | PASS |
| PUBLIC PRODUCTION BUILD | PASS |
| PHASE 13E PRICING REGRESSION | PASS — 68/68 |
| PHASE 12.5 SEO REGRESSION | PASS — 51/51 |
| FOCUSED TESTS | 42/42, Phase 13E.1 |
| RELEVANT REGRESSION | 187/187, enam file; total dengan focused tests 229/229 pada rerun akhir |

**PHASE 13E.1: COMPLETE — COMMUNICATION & CONVERSION UX READY FOR REAL ASSETS**

## Rincian implementasi (44 poin)

1. **Scope:** hanya komunikasi, presentasi, content customization, visual placeholder, responsive/a11y, pengujian, dan dokumentasi website. Tidak mengubah aturan produk.
2. **Files modified:** enam source produksi, satu file tes, dua dokumen existing, dan laporan baru; daftar absolut di bawah. Build menghasilkan ulang tiga entry HTML/CSS/JS.
3. **Arsitektur komunikasi:** Hero → Problem → Reframe → Before/After → Overview → Capabilities → FREE → Growth → Coffee → Pricing Preview → Privacy → Product Proof → Social Proof hidden → FAQ → Final CTA. Seluruh 15 bagian sesuai urutan, tidak ada penggabungan atau penyimpangan.
4. **Hero:** problem-first “Terlalu banyak akun. Terlalu banyak login ulang.”; penjelasan AKUN/session sendiri, Download Gratis, Lihat Cara Kerjanya, gratis/tanpa kartu/Windows dipertahankan.
5. **Problem:** empat skenario pendek mencakup keluar-masuk akun, identitas aktif membingungkan, tab tersebar, dan setup berulang. Bukan katalog fitur panjang.
6. **Reframe:** “Ini bukan sekadar multi-login.” menempatkan produk sebagai ruang kerja untuk organisasi alur berbasis akun, tanpa klaim bypass aturan situs.
7. **Before/After:** panel berlabel eksplisit, daftar terpisah, check/garis, bobot teks, dan komposisi berbeda; makna tetap terbaca tanpa warna.
8. **Overview:** satu mockup dominan dengan anotasi GROUP, AKUN, TAB BROWSER, PRESET, Extensions. Strip product proof dipindahkan agar tidak diduplikasi.
9. **Capabilities:** manfaat organisasi → session → tab → preset → extension → perangkat. Sumber yang sama dipakai halaman Features; keterbatasan session dan extension tidak dihapus.
10. **FREE:** tier kerja nyata, bukan trial berbatas waktu. Rp0; 5 GROUP, 10 AKUN, 1 PRESET, 1 TAB BROWSER/AKUN, 1 perangkat dari API. Saat API tidak tersedia, angka tidak dibuat-buat.
11. **Growth → PRO:** ekspansi kapasitas ketika kebutuhan bertambah; tidak menggambarkan FREE sebagai sengaja tidak nyaman. CTA menuju informasi paket.
12. **Coffee/support:** “Ada manusia di balik workspace ini.” menyampaikan bahwa memilih PRO juga dapat mendukung pengembangan lewat metafora kopi/camilan. Copy secara eksplisit membolehkan pengguna tetap memakai FREE selama sesuai kebutuhan. Tidak ada rasa bersalah, kewajiban, cerita kesulitan, atau donasi.
13. **Coffee placeholder:** DEVELOPER_COFFEE_NIGHT menggunakan simbol Lucide pengembang, laptop, cangkir, camilan, dan bulan dalam panel CSS. Memiliki alt/caption, tanpa gambar eksternal atau teks MISSING IMAGE. Bukan ilustrasi final atau foto developer.
14. **Pricing preview:** tetap ringkas, mengambil current_price dan billing_cycle dari produk Monthly API. Founder/Standard mengikuti API; tidak ada angka dalam coffee content. CTA Lihat Semua Paket.
15. **Pricing page:** dipertahankan: FREE entry, Monthly fleksibel, Yearly satu-satunya featured/Best Value, Lifetime alternatif sekali bayar. Savings memakai nilai API, bukan persentase marketing statis.
16. **Privacy/trust:** data browser/session lokal dipisahkan dari identitas Portal/lisensi/perangkat server. Website tujuan tetap menerima autentikasi yang diperlukan; session Portal terpisah. Tidak menjanjikan zero risk atau cloud sync.
17. **Product proof:** setelah Privacy, enam indikator faktual—session tersimpan, AKUN terisolasi, PRESET, extension, kontrol perangkat, update. Tidak ada metrik buatan.
18. **Social proof:** section dan slot tetap hidden. Tidak ada testimoni, rating, bintang, logo pelanggan, atau jumlah pengguna fiktif.
19. **FAQ:** 12 objection tetap terpusat, termasuk FREE/PRO, data/password/cookie, ganti perangkat, PRO dua perangkat dari API, Lifetime, extension, expiry, klaim/aktivasi pertama, kompatibilitas, dan session separation.
20. **Final CTA:** tetap hanya Download Gratis dan Lihat Harga PRO.
21. **Homepage content:** homeContent.ts, kini termasuk coffee dan proof. React hanya menyusun section dan memasukkan data API ke template.
22. **Pricing content:** pricingContent.ts tetap menjadi satu sumber heading, badge, title, description, features, CTA, Founder, savings dan footnotes. Tes penggantian Best Value → Paling Hemat tetap lulus.
23. **FAQ content:** faqContent.ts; {proDevices} berasal dari API. Jika API gagal, jawaban kapasitas menampilkan pesan tidak tersedia, bukan default yang mungkin salah.
24. **Customization files:** lima sumber absolut dan panduan terdapat di bagian berikut. Coffee headline/main/support/humor/CTA/illustrationId dapat diganti dari konten tanpa perubahan React.
25. **Business/copy separation:** tidak mengubah actual prices, product identifiers, billing authority, device limits, counter, closed state, atau purchase URL. Existing key mapping produk di pricing content hanyalah pemetaan presentasi kontrak, bukan otoritas bisnis. MarketingVisualId adalah kontrak visual lokal, bukan kontrak lisensi.
26. **Visual hierarchy:** coffee menjadi jeda personal, bukan hero kedua. Heading desktop kopi 41,6 px vs hero 73,6 px; mobile 28,8 px vs hero 35,2 px pada viewport yang diuji. Tidak menambah CTA pembelian dominan.
27. **Contrast:** dark/gold dipertahankan, simbol dan tipografi menjadi penanda selain warna. FREE tetap blok kontras utama, Yearly tetap hero paket berbayar.
28. **Rhythm:** Growth rasional → catatan pengembang + simbol ringkas → Pricing rasional. Product proof setelah Privacy ringkas dan tidak menambah card grid berat.
29. **Placeholder system:** memakai MarketingVisual existing; hanya menambah branch kopi. MarketingImage existing tetap kontrak AVIF/WebP untuk aset nyata nanti, belum dipasang untuk memuat raster baru.
30. **Placeholder IDs:** PRODUCT_HERO, WORKFLOW_BEFORE_AFTER, MAIN_PRODUCT_OVERVIEW, DEVELOPER_COFFEE_NIGHT, PRESET_DEMO, EXTENSION_DEMO, SOCIAL_PROOF. Semuanya tersedia.
31. **Asset ownership:** hanya web/public/public/brand, marketing, screenshots untuk aset nanti; tidak ada import desktop/public. Varian 480/768/1280 AVIF + WebP, SVG untuk ikon/diagram. Hero target 100–200 KB, screenshot 150–250 KB, kopi/sekunder 80–150 KB.
32. **Performance:** tanpa font/dependency baru, tanpa image generation/download, video, autoplay, carousel, atau animation framework. System font, Lucide, reduced motion, dan lazy-loading contract dipertahankan. Coffee below-fold nanti default lazy, bukan high priority.
33. **Responsive:** diuji 1440×900, 768×1024, 390×844, 320×740. Coffee dua kolom pada desktop/tablet dan satu pada mobile. Batas body 320 px yang menyebabkan overflow akibat scrollbar vertikal diganti min-width:0; pada layar 320 px clientWidth=scrollWidth=305 px setelah perbaikan. Tidak menyembunyikan overflow untuk menutupi masalah.
34. **Accessibility:** satu h1, heading berurutan, native links/details/summary, aria-label ilustrasi, focus-visible dan reduced motion. Enter pada CTA kopi menuju /pricing; hero anchor memfokuskan #cara-kerja; FAQ membuka dengan Enter dan outline terlihat. Pemeriksaan terarah, bukan sertifikasi WCAG menyeluruh.
35. **SEO:** shared metadata/canonical/OG/robots/sitemap/noindex tidak diubah. Regression memverifikasi cache hashed immutable dan HTML revalidation. Tidak menambah structured pricing atau harga palsu.
36. **Claim accuracy:** cross-check profileManager.ts (persisted session per AKUN), portable.ts (lokasi data), apiClient.ts (payload platform tanpa password/cookie website), entitlementService.ts (FREE, expiry, Lifetime, kapasitas), productCatalog.ts (dua perangkat publik), dan alur claim/start/device existing. Tidak menambahkan klaim automation, macOS/Linux, cloud browser sync, unlimited devices, team collaboration, transaksi Toko otomatis, atau semua situs/extension kompatibel. Privasi first-party tidak dimaksudkan sebagai jaminan perilaku setiap extension pihak ketiga.
37. **Test changes:** phase13e1_home_ui.test.tsx bertambah sembilan tes (33 → 42). Assertion urutan menjadi 15 bagian, proof dipindahkan, ID kopi ditambahkan. Tes baru memeriksa posisi coffee, tone sukarela, placeholder tanpa media, kustomisasi seluruh copy + ID, pemisahan harga, CTA internal, API offline, PRO dua perangkat, serta guard lebar body mobile. Tidak mengubah tes claim/licensing agar lulus.
38. **Focused results:** 42/42 PASS pada source akhir.
39. **Regression results:** enam file 187/187 PASS pada rerun akhir; total tujuh file 229/229. Satu run sebelumnya menunjukkan 228 PASS/1 FAIL pada tes Portal “allows new ownership after expired or revoked history”: fetch failed, penyebab yang dilaporkan runtime “bad port”. Tes memakai server dengan port dinamis. Rerun seluruh suite tanpa perubahan source/tes Portal lulus. Kegagalan koneksi uji yang intermiten ini dicatat, bukan disamarkan sebagai bug bisnis atau diperbaiki di luar scope. Seluruh suite Desktop/diagnostik Phase 12 lama tidak dijalankan pada fase ini.
40. **TypeScript/build:** npm run public:build PASS, mencakup public TypeScript dan Vite production. Server TypeScript tidak diulang karena tidak ada shared API/server/config yang diubah; tidak mengklaim hasil baru untuk pemeriksaan tersebut.
41. **Build sizes:** index.html 678 byte (gzip 399); index-C2G37z3A.css 32.638 byte (gzip 7.623); index-SoiS7p0v.js 270.174 byte (gzip 81.405). Total HTML+CSS+JS 303.490 byte, gzip 89.427 byte. 1.853 modules transformed.
42. **Initial-load estimate:** ditambah logo 144.709 byte dan favicon 117.295 byte, total konservatif **565.494 byte (~565 KB)** tanpa kompresi; **351.431 byte (~351 KB)** bila kode digzip. Kenaikan raw dari baseline sebelumnya sekitar 5,2 KB. Tetap <1 MB. Logo berulang dihitung satu URL, OG tidak termasuk tampilan awal. Ini estimasi aset hasil build, bukan pengukuran network waterfall atau Core Web Vitals; header/API/konfigurasi hosting dapat berbeda.
43. **Untouched:** desktop/, Data/, database asli, web/admin/, web/server/, shared/, pricing config, Founder counter, license/entitlement/device enforcement, Portal claim, allocation lifecycle, Toko/payment integration, package.json dan lockfile. Sites digunakan untuk tata komunikasi/visual existing; tidak memigrasikan atau memublikasikan aplikasi ke hosting lain. Preview API menggunakan database di memori, bukan customer state.
44. **Remaining assets:** screenshot produk nyata dan ilustrasi developer/kopi/camilan malam yang dibuat terpisah setelah persetujuan komunikasi, beserta alt dan varian teroptimasi. Testimoni harus asli dan berizin. URL Toko riil tetap pekerjaan operasional terpisah; ketiadaannya tidak memblokir fase ini, CTA yang belum dikonfigurasi tetap disabled.

## PRODUCT OWNER CUSTOMIZATION FILES

| Konten | Path tepat |
| --- | --- |
| Homepage, coffee/support, product proof | `C:\laragon\www\account-manager\web\public\src\content\homeContent.ts` |
| Pricing dan badge Yearly | `C:\laragon\www\account-manager\web\public\src\content\pricingContent.ts` |
| FAQ | `C:\laragon\www\account-manager\web\public\src\content\faqContent.ts` |
| Manfaat fitur Home/Features | `C:\laragon\www\account-manager\web\public\src\content\featuresContent.ts` |
| Label, alt, caption visual termasuk kopi | `C:\laragon\www\account-manager\web\public\src\content\visualContent.ts` |

Panduan: `C:\laragon\www\account-manager\web\public\src\content\MARKETING-COPY.md`.

## Exact files modified pada follow-up ini

Source produksi:

- `C:\laragon\www\account-manager\web\public\src\content\homeContent.ts`
- `C:\laragon\www\account-manager\web\public\src\content\visualContent.ts`
- `C:\laragon\www\account-manager\web\public\src\components\MarketingVisual.tsx`
- `C:\laragon\www\account-manager\web\public\src\pages\public\HomePage.tsx`
- `C:\laragon\www\account-manager\web\public\src\marketing.css`
- `C:\laragon\www\account-manager\web\public\src\styles.css`

Tes dan dokumentasi:

- `C:\laragon\www\account-manager\tests\phase13e1_home_ui.test.tsx`
- `C:\laragon\www\account-manager\web\public\src\content\MARKETING-COPY.md`
- `C:\laragon\www\account-manager\web\public\PHASE13E.1-REPORT.md` — penanda laporan baseline/superseded.
- `C:\laragon\www\account-manager\web\public\PHASE13E.1-CLOSURE-REPORT.md` — baru, laporan ini.

Output build dihasilkan ulang:

- `C:\laragon\www\account-manager\web\public\dist\index.html`
- `C:\laragon\www\account-manager\web\public\dist\assets\index-C2G37z3A.css`
- `C:\laragon\www\account-manager\web\public\dist\assets\index-SoiS7p0v.js`

Build normal mengganti bundle hashed sebelumnya; aset brand existing disalin ulang tanpa perubahan sumber. Daftar perubahan implementasi awal tersimpan di laporan baseline.

## Bukti regression akhir

| File | PASS |
| --- | ---: |
| tests/phase13e1_home_ui.test.tsx | 42 |
| tests/phase13e_pricing.test.ts | 51 |
| tests/phase13e_pricing_ui.test.tsx | 17 |
| tests/phase13c_portal_claim.test.ts | 19 |
| tests/phase13c_portal_ui.test.ts | 5 |
| tests/phase12_5d_portal_ui.test.tsx | 44 |
| tests/phase12_5e_production_integration.test.ts | 51 |
| **Total** | **229** |

```text
npm run public:build
npx vitest run tests/phase13e1_home_ui.test.tsx tests/phase13e_pricing.test.ts tests/phase13e_pricing_ui.test.tsx tests/phase13c_portal_claim.test.ts tests/phase13c_portal_ui.test.ts tests/phase12_5d_portal_ui.test.tsx tests/phase12_5e_production_integration.test.ts --reporter=default --maxWorkers=2
```

Rerun akhir: 7 files passed, 229 tests passed, durasi 23,33 detik. Tidak ada perubahan production source setelah build dan rerun tersebut; hanya penyelesaian dokumentasi.
