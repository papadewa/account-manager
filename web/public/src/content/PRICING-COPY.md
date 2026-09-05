# Mengubah copy halaman pricing

Edit satu sumber: `web/public/src/content/pricingContent.ts`.

- `page`: eyebrow, dua baris heading, subtitle, loading.
- `products.FREE`, `products.PRO_MONTHLY`, `products.PRO_YEARLY`, `products.PRO_LIFETIME`: badge (null untuk disembunyikan), judul, deskripsi, feature bullets, label CTA, dan footnotes opsional.
- `founder`: judul/pesan global Founder, label harga Founder dan referensi harga Standard.
- `labels`: label periode, penghematan, Unlimited, dan CTA tidak tersedia.
- `postPurchase`: instruksi klaim/aktivasi serta catatan bersama.

Contoh: ganti `products.PRO_YEARLY.badge` dari `Best Value` ke `Paling Hemat`. Tidak perlu mengedit komponen React, katalog harga, atau backend.

Feature bullets/catatan dapat memakai `{groups}`, `{accounts}`, `{presets}`, `{tabsPerAccount}`, `{devices}`. Nilainya datang dari API, termasuk Unlimited dan activation_limit. Label referensi harga memakai `{price}`; penghematan memakai `{percent}` dari API. Pertahankan placeholder bila mengubah wording. Jangan menulis harga/batas perangkat tetap ke template. Array features dapat diubah per produk; array footnotes kosong mempertahankan tampilan sekarang.

File ini hanya teks presentasi. Label `MONTHLY`/`YEARLY` di `labels.periods` bukan konfigurasi billing. Pesan global pertama-100-pembelian adalah copy kebijakan yang sudah dikunci, bukan counter atau pengaturan kuota. Mengubah teks tidak mengubah eligibility, harga, siklus, perangkat, URL, state Founder, atau lisensi.

Harga dan nilai bisnis tetap dari commerce pricing config/API. Field name/description/features API yang lama dipertahankan untuk kompatibilitas, tetapi tidak dipakai sebagai sumber copy halaman pricing. Metadata SEO tetap terpusat secara terpisah di `shared/public-seo.ts`; halaman tidak menduplikasi deskripsinya.

Tidak ada perubahan layout, CSS, rule Yearly hero, keamanan tautan, atau logic pembelian. Build ulang portal setelah mengedit copy. URL TokoTelegram tetap dikonfigurasi di server, bukan file konten ini.
