import type { MarketingVisualId } from "../components/MarketingVisual";

/** Marketing only. Numeric limits and prices are interpolated from the public plans API. */
export const homeContent = {
  hero: {
    eyebrow: "Pengelola banyak akun untuk Windows",
    heading: "Banyak akun.", emphasis: "Tak perlu bolak-balik login.",
    description: "Akun pribadi, bisnis, atau klien di website yang sama? Kumpulkan dalam satu GROUP, lalu buka akun yang Anda butuhkan dari satu aplikasi.",
    support: "Setiap AKUN memiliki ruang browser dan sesi login tersendiri. Pindah akun, lanjutkan pekerjaan.",
    primaryCta: "Download Gratis", secondaryCta: "Lihat Cara Kerjanya",
    microcopy: "Mulai gratis • Tanpa daftar • Windows",
  },
  problem: {
    eyebrow: "Terasa akrab?", heading: "Pekerjaannya belum selesai. Pindah akunnya sudah berkali-kali.",
    description: "Satu perpindahan mungkin terasa sepele. Ketika berulang sepanjang hari, hal kecil ini ikut memenuhi pekerjaan Anda.",
    items: [
      { title: "Login lagi. Keluar lagi.", text: "Baru membuka akun klien, lalu harus kembali ke akun pribadi." },
      { title: "Ini akun yang mana?", text: "Sebelum membalas pesan atau membuka halaman, Anda mengecek lagi akun yang sedang aktif." },
      { title: "Tab makin sulit dicari.", text: "Halaman untuk pekerjaan yang sama tersebar di banyak jendela." },
      { title: "Besok, susun dari awal.", text: "Buka lagi situs yang sama, satu per satu, sebelum mulai bekerja." },
    ],
  },
  reframe: { eyebrow: "Mulai dari cara mengatur akun", heading: "Satu website. Beberapa akun. Tetap terpisah.", description: "GROUP mengumpulkan akun yang terdaftar pada website yang sama. Di dalamnya, setiap AKUN memiliki sesi browser sendiri, sehingga Anda bisa membuka akun yang dibutuhkan tanpa bergantian memakai satu login." },
  transformation: {
    eyebrow: "Dari berpindah-pindah ke tertata", heading: "Akun yang sama. Cara kerja yang berbeda.",
    beforeLabel: "SEBELUM", afterLabel: "DENGAN ACCOUNT MANAGER",
    before: ["Keluar-masuk akun berulang", "Harus mengecek identitas akun", "Tab tersebar tanpa konteks", "Susunan kerja dibuat ulang"],
    after: ["Login terpisah untuk setiap AKUN", "Akun dari website yang sama dalam satu GROUP", "TAB BROWSER berada di AKUN yang tepat", "PRESET menyimpan susunan tab"],
  },
  overview: { eyebrow: "Kenali alurnya", heading: "Pilih websitenya. Buka akunnya. Mulai bekerja.", description: "Buat GROUP untuk sebuah website, tambahkan akun yang terdaftar di sana, lalu buka TAB BROWSER pada AKUN yang dipilih. Simpan susunan tab sebagai PRESET untuk dibuka kembali." },
  capabilities: { eyebrow: "Dari kebutuhan ke kemudahan", heading: "Lebih sedikit persiapan. Lebih mudah melanjutkan." },
  free: {
    eyebrow: "FREE untuk pekerjaan nyata", heading: "Belum yakin? Pakai dulu.",
    description: "FREE bukan trial berbatas waktu. Mulai dengan kebutuhan harian Anda, lalu putuskan sendiri kapan perlu ruang lebih besar.",
    label: "FREE", cta: "Download Gratis", note: "Tanpa kartu pembayaran. Tersedia untuk Windows.",
    features: ["{groups} GROUP", "{accounts} AKUN", "{presets} PRESET", "{tabsPerAccount} TAB BROWSER per AKUN", "{devices} perangkat"],
  },
  growth: { eyebrow: "Saat kebutuhan bertambah", heading: "Tambah akun, tanpa mengganti cara kerja.", description: "Sudah nyaman dengan FREE, tetapi membutuhkan kapasitas lebih besar? PRO menyediakan lebih banyak ruang untuk GROUP, AKUN, TAB BROWSER, dan PRESET. Pilih berdasarkan kebutuhan Anda.", steps: ["Mulai dengan FREE", "Coba dalam rutinitas Anda", "Tentukan kapasitas yang dibutuhkan", "Pilih PRO saat sesuai"], cta: "Bandingkan paket" },
  coffee: {
    eyebrow: "Catatan dari pengembang", heading: "Untuk pekerjaan Anda. Untuk ide berikutnya.",
    mainCopy: "Jika Account Manager membantu rutinitas Anda dan kapasitas FREE mulai terasa kurang, PRO bisa menjadi langkah berikutnya. Bagi saya, dukungan itu juga seperti secangkir kopi yang menemani pengembangan aplikasi ini.",
    supportingCopy: "Tetap gunakan FREE selama sesuai kebutuhan. Harga, masa lisensi, dan batas setiap paket ditampilkan agar Anda bisa memilih dengan tenang.",
    microcopy: "Secangkir kopi, ruang untuk ide berikutnya.", ctaLabel: "Kenali paket PRO",
    illustrationId: "DEVELOPER_COFFEE_NIGHT" as MarketingVisualId,
  },
  pricing: { eyebrow: "Pilihan untuk langkah berikutnya", heading: "PRO, saat Anda membutuhkannya.", from: "PRO Monthly mulai", cta: "Lihat Semua Paket", note: "Pilih Monthly, Yearly, atau Lifetime sesuai cara kerja Anda. Detail harga dan batas perangkat ada di halaman paket." },
  privacy: {
    eyebrow: "Kenali tempat data Anda disimpan", heading: "Data browser lokal. Fungsi server dijelaskan.",
    localTitle: "DI PERANGKAT ANDA", local: ["Data browser dan session website", "Pemisahan session antar AKUN", "Susunan workspace lokal"],
    serverTitle: "DI SERVER ACCOUNT MANAGER", server: ["Identitas akun Portal", "Status lisensi dan hak penggunaan", "Pendaftaran dan pelepasan perangkat"],
    note: "Aplikasi tidak mengunggah password website, cookie website, atau isi halaman browser ke server Account Manager. Situs yang Anda buka tetap menerima data yang diperlukan untuk login dan layanannya. Login Portal memakai session tersendiri.",
    support: "Batas dan status perangkat diputuskan oleh server. Pelepasan perangkat tidak memindahkan data browser ke perangkat lain.",
  },
  proof: { eyebrow: "Lihat lebih dekat", heading: "Kemudahan yang bisa Anda periksa sendiri.", description: "Jelajahi fitur dan ketentuannya, lalu coba yang tersedia dalam paket Anda.", items: ["Sesi login tersimpan", "Sesi setiap AKUN terpisah", "Susunan tab dalam PRESET", "Dukungan extension", "Kontrol perangkat", "Pembaruan otomatis"] },
  social: { heading: "Cerita pengguna", description: "Bagian ini hanya diaktifkan setelah ada pengalaman pengguna asli yang dapat dipublikasikan." },
  faq: { eyebrow: "Sebelum Anda mulai", heading: "Pertanyaan yang wajar ditanyakan." },
  final: { eyebrow: "Mulai dari website yang paling sering Anda buka", heading: "Akun lebih tertata. Giliran pekerjaan Anda.", description: "Download FREE, kumpulkan akun pertama Anda dalam GROUP, dan rasakan sendiri apakah cara ini cocok untuk rutinitas Anda.", primaryCta: "Download Gratis", secondaryCta: "Lihat Harga PRO" },
  data: { loading: "Memuat harga dan batas paket…", unavailable: "Harga dan batas paket belum dapat dimuat. Coba lagi atau lihat halaman paket.", retry: "Coba lagi", unknown: "lihat halaman Pricing", unlimited: "Tanpa batas" },
};
