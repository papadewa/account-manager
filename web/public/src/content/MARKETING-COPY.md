# Panduan copy dan visual marketing

## File yang dapat dikustomisasi Product Owner

Semua path berikut relatif terhadap `C:\laragon\www\account-manager`:

| Kebutuhan | Sumber |
| --- | --- |
| Hero, problem, reframe, before/after, FREE, growth, coffee/support, preview harga, privacy, product proof, final CTA | `web/public/src/content/homeContent.ts` |
| Pertanyaan dan jawaban FAQ | `web/public/src/content/faqContent.ts` |
| Manfaat fitur di Home dan Features | `web/public/src/content/featuresContent.ts` |
| Heading, badge, judul paket, deskripsi, bullet, CTA, Founder, savings, footnote pricing | `web/public/src/content/pricingContent.ts` |
| Label/alt/caption ilustrasi UI | `web/public/src/content/visualContent.ts` |

Contoh: `pricingContent.products.PRO_YEARLY.badge = "Paling Hemat"` mengganti "Best Value" dari satu sumber. Mengganti label CTA tidak mengganti tujuannya. Contoh homepage: `homeContent.hero.heading`, `homeContent.hero.primaryCta`, `homeContent.free.description`.

Bagian dukungan pengembang: edit `homeContent.coffee.eyebrow`, `heading`, `mainCopy`, `supportingCopy`, `microcopy`, `ctaLabel`, dan `illustrationId`. ID default `DEVELOPER_COFFEE_NIGHT` dapat diganti ke ID yang didukung MarketingVisual tanpa mengubah komponen Home. Alt/caption/label ilustrasi kopi ada pada `visualContent.coffee`. CTA tetap navigasi ke Pricing, bukan donasi atau transaksi. Pertahankan bahasa sukarela dan pilihan tetap menggunakan FREE; jangan tambahkan harga, rasa bersalah, cerita kesulitan palsu, atau kewajiban mendukung pengembang.

Urutan final: Hero → Problem → Reframe → Before/After → Overview → Capabilities → FREE → Growth → Coffee → Pricing → Privacy → Product Proof → Social Proof (hidden) → FAQ → Final CTA. Product proof berada di `homeContent.proof`, tidak diduplikasi sebagai strip di overview.

Angka paket bukan copy. Pertahankan token `{groups}`, `{accounts}`, `{presets}`, `{tabsPerAccount}`, `{devices}`, `{price}`, `{percent}` dan `{proDevices}` pada template terkait. Harga, batas, siklus, URL pembelian dan status Founder berasal dari API. Tidak ada fallback harga statis ketika API gagal. Batas perangkat menggunakan nilai otoritatif paket, bukan teks bullet API lama. Array/urutan narasi boleh diedit di sumber konten; jangan mengubah arti aturan lisensi melalui copy.

Kunci produk pada pricing merupakan pemetaan kontrak yang sudah ada; jangan menggantinya sebagai bagian dari pengeditan teks. Founder adalah program global, bukan per paket. Jangan menambahkan penghitung sisa, countdown, testimoni buatan, janji kompatibilitas universal, atau fitur yang belum ada.

Metadata canonical/OG/robots tetap mengikuti `shared/public-seo.ts`. Jangan menggantinya melalui file konten untuk menyisipkan klaim/harga yang dapat kedaluwarsa. Shell navigasi dan halaman Portal tidak termasuk sumber copy homepage ini.

## Aset nyata Phase 13E.2 (panduan aktif)

Enam slot aktif sudah memakai aset terpilih: screenshot asli untuk Hero/Overview,
crop screenshot untuk sisi After dan Preset, dialog Extensions asli, ilustrasi
login bertumpuk untuk Before, dan ilustrasi kopi tanpa paragraf tertanam.
SOCIAL_PROOF tetap hidden. Alur 15 section dan copy utama tidak berubah.

Edit alt/caption di `visualContent.real`, `visualContent.beforeAlt`,
`visualContent.afterAlt`, serta label pembesaran di `visualContent.enlarge`.
Label lama `visualContent.coffee` hanya untuk fallback placeholder; ilustrasi aktif
memakai `visualContent.real.DEVELOPER_COFFEE_NIGHT`.
Pemetaan slot ada di `marketingVisuals.ts`. Metadata teknis di
`marketingAssets.generated.json` dibuat oleh `web/public/scripts/optimize-marketing.py`;
jangan mengedit harga/aturan bisnis melalui file-file ini.

Sumber asli/rejected dipertahankan di `web/public/asset-sources/phase13e2/`, bukan
folder served. Situs hanya memuat derivative bernama hash di `public/marketing/`
dan `public/screenshots/`. Preset hanya 481w (ukuran crop asli), Extensions 480/785w,
Overview 480/768/1280w dengan crop mobile 480/840w. Tidak ada upscaling sumber.
Hero dan Overview berbagi URL sehingga browser dapat memakai cache yang sama.

Komponen menerima metadata berkas yang benar-benar ada:

```tsx
<MarketingImage asset={assets.overview} mobileAsset={assets.overviewDetail}
  alt={visualContent.real.MAIN_PRODUCT_OVERVIEW.alt} />
```

Hanya Hero diberi `critical`. Sisanya lazy/auto. Width/height dan rasio mobile
menyediakan ruang sebelum unduhan. Tautan pembesaran membuka WebP optimal di tab
baru; browser menyediakan zoom asli untuk teks UI yang padat. Isi penting tetap
HTML. Lihat `web/public/PHASE13E.2-REPORT.md` untuk audit dan hasil validasi.

## Catatan historis Phase 13E.1 — placeholder sebelum integrasi

Bagian berikut mencatat baseline sebelum Phase 13E.2; bukan status aset saat ini.

`components/MarketingVisual.tsx` mendukung `PRODUCT_HERO`, `WORKFLOW_BEFORE_AFTER`, `MAIN_PRODUCT_OVERVIEW`, `DEVELOPER_COFFEE_NIGHT`, `PRESET_DEMO`, `EXTENSION_DEMO`, `SOCIAL_PROOF`. Semua visual saat ini berupa CSS/HTML dan ikon Lucide yang sudah digunakan proyek, tanpa request raster/iframe/video. ID hanya atribut data, bukan label "asset missing". Caption menjelaskan bahwa visual adalah ilustrasi, bukan screenshot produk nyata.

Placeholder kopi berupa simbol pengembang/laptop/kopi/camilan/bulan, bukan ilustrasi final atau foto seseorang. Aset nyata nanti: kartun ramah dengan suasana malam, di `web/public/public/marketing/`, target sekunder 80–150 KB, AVIF/WebP responsif. Karena berada di bawah fold, gunakan default lazy pada MarketingImage, bukan critical. Belum ada gambar yang dihasilkan atau diunduh pada fase ini.

Bagian social proof sengaja `hidden` di Home dan slotnya tidak aktif. Jangan mengaktifkannya sebelum ada cerita pengguna asli, izin publikasi, dan bukti klaim. Placeholder bukan izin untuk memasang ulasan fiktif.

Aset milik website ditempatkan di `web/public/public/brand/`, `web/public/public/marketing/`, atau `web/public/public/screenshots/`. Jangan impor dari Desktop. Folder dibuat ketika aset nyata tersedia; belum ada aset baru yang ditambahkan.

Untuk mengganti slot dengan raster nyata, gunakan `components/MarketingImage.tsx` setelah seluruh varian file tersedia:

```tsx
<MarketingImage asset="/screenshots/overview" alt="Deskripsi faktual isi screenshot" width={1280} height={720} />
```

Kontrak nama: `overview-480.avif`, `overview-768.avif`, `overview-1280.avif`, dan tiga fallback `.webp`. `srcset`/`sizes` memilih ukuran sesuai viewport. Width/height wajib untuk ruang layout stabil, alt wajib bermakna. Default `loading="lazy"`, `fetchPriority="auto"`, `decoding="async"`; hanya hero/LCP yang benar-benar kritis diberi `critical` untuk eager/high. Jangan memberi high priority kepada semua gambar.

Target aset: hero 100–200 KB, screenshot besar 150–250 KB, visual sekunder 80–150 KB. SVG untuk logo, ikon, dan diagram sederhana; PNG hanya jika perlu. Tidak perlu mengorbankan keterbacaan untuk angka target.

Video masa depan: thumbnail ringan → klik pengguna → lazy-load video/embed. Tidak ada autoplay atau preload MP4. Gunakan proof statis; tidak ada carousel berat. Font menggunakan system stack tanpa request font eksternal; ikon memakai Lucide. Gerakan menghormati `prefers-reduced-motion`.

## Validasi dan batas scope

Jalankan public build dan regression setelah perubahan copy. Periksa tampilan desktop/tablet/mobile, fokus keyboard, FAQ native, dan CTA. Target transfer awal HTML+CSS+JS+aset kritis <1 MB. Hitung kode hasil build plus logo/favicon satu kali masing-masing; OG image bukan aset tampilan awal. Estimasi gzip hanya berlaku bila hosting mengaktifkan kompresi. Caching hashed assets dan HTML tetap milik integrasi server yang sudah ada.

Helper opsional `tests/preview-phase13e1.ts` dapat dijalankan dengan `NODE_ENV=test` untuk API visual QA di loopback port 4000. Ia memakai layanan asli dan database **di memori**, bukan database proyek. Tutup setelah QA. Nilai Founder pada preview adalah state uji awal, bukan rekonsiliasi penjualan produksi.
