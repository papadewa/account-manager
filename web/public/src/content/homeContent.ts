import type { MarketingVisualId } from "../components/MarketingVisual";

/** Marketing only. Numeric limits and prices are interpolated from the public plans API. */
export const homeContent = {
  hero: {
    eyebrow: "Ruang kerja untuk freelancer, creator, dan bisnis kecil",
    heading: "Terlalu banyak akun.", emphasis: "Terlalu banyak login ulang.",
    description: "Kelola akun kerja, creator, dan berbagai layanan web dari satu aplikasi—tanpa terus keluar-masuk akun.",
    support: "Setiap AKUN punya ruang browser dan login sendiri. Pekerjaan tetap terpisah dan lebih mudah dilanjutkan.",
    primaryCta: "Download Gratis", secondaryCta: "Lihat Cara Kerjanya",
    microcopy: "Mulai gratis • Tanpa daftar • Windows",
  },
  problem: {
    eyebrow: "Terasa akrab?", heading: "Pekerjaannya belum selesai. Pindah akunnya sudah berkali-kali.",
    description: "Hal kecil yang berulang bisa membuat alur kerja terasa jauh lebih rumit.",
    items: [
      { title: "Login lagi. Keluar lagi.", text: "Baru membuka akun klien, lalu harus kembali ke akun pribadi." },
      { title: "Ini akun yang mana?", text: "Identitas browser bertambah. Memastikan akun aktif jadi pekerjaan sendiri." },
      { title: "Tab makin sulit dicari.", text: "Halaman untuk pekerjaan yang sama tersebar di banyak jendela." },
      { title: "Besok, susun dari awal.", text: "Buka lagi situs yang sama, satu per satu, sebelum mulai bekerja." },
    ],
  },
  reframe: { eyebrow: "Ganti cara mengaturnya", heading: "Ini bukan sekadar multi-login.", description: "Account Manager adalah ruang kerja untuk banyak alur kerja berbasis akun. Susun konteksnya, pisahkan akunnya, lalu lanjutkan pekerjaan di tempat yang tepat." },
  transformation: {
    eyebrow: "Dari berpindah-pindah ke tertata", heading: "Akun yang sama. Cara kerja yang berbeda.",
    beforeLabel: "SEBELUM", afterLabel: "DENGAN ACCOUNT MANAGER",
    before: ["Keluar-masuk akun berulang", "Harus mengecek identitas akun", "Tab tersebar tanpa konteks", "Susunan kerja dibuat ulang"],
    after: ["Session terpisah untuk setiap AKUN", "GROUP mengelompokkan pekerjaan", "TAB BROWSER berada di AKUN yang tepat", "PRESET menyimpan susunan tab"],
  },
  overview: { eyebrow: "Cara kerjanya", heading: "Satu aplikasi. Banyak workflow.", description: "Mulai dari GROUP untuk pekerjaan atau klien. Pilih AKUN, buka TAB BROWSER, dan simpan susunannya sebagai PRESET." },
  capabilities: { eyebrow: "Lebih sedikit mengatur ulang", heading: "Beri pekerjaan Anda tempat yang jelas." },
  free: {
    eyebrow: "FREE untuk pekerjaan nyata", heading: "Belum yakin? Pakai dulu.",
    description: "FREE bukan trial berbatas waktu. Mulai dengan kebutuhan harian Anda, lalu putuskan sendiri kapan perlu ruang lebih besar.",
    label: "FREE", cta: "Download Gratis", note: "Tanpa kartu pembayaran. Tersedia untuk Windows.",
    features: ["{groups} GROUP", "{accounts} AKUN", "{presets} PRESET", "{tabsPerAccount} TAB BROWSER per AKUN", "{devices} perangkat"],
  },
  growth: { eyebrow: "Bertumbuh sesuai kebutuhan", heading: "Workflow berkembang? Ruang kerja ikut berkembang.", description: "Gunakan FREE untuk mulai bekerja. Saat butuh lebih banyak GROUP, AKUN, TAB BROWSER, atau PRESET, PRO memberi ruang untuk langkah berikutnya.", steps: ["Mulai dengan FREE", "Pakai untuk pekerjaan nyata", "Kebutuhan akun dan tab bertambah", "Lanjutkan dengan PRO"], cta: "Lihat PRO" },
  coffee: {
    eyebrow: "Catatan dari pengembang", heading: "Ada manusia di balik workspace ini.",
    mainCopy: "Kalau Account Manager membantu pekerjaan Anda, memilih PRO juga bisa menjadi cara mentraktir kopi dan camilan untuk menemani saya mengembangkan aplikasi ini.",
    supportingCopy: "Account Manager sengaja dibuat terjangkau untuk creator, freelancer, dan UMKM. Tetap gunakan FREE selama sesuai kebutuhan; pilih PRO saat Anda membutuhkan ruang lebih besar.",
    microcopy: "Sedikit kopi, ruang untuk ide berikutnya.", ctaLabel: "Kenali paket PRO",
    illustrationId: "DEVELOPER_COFFEE_NIGHT" as MarketingVisualId,
  },
  pricing: { eyebrow: "Pilihan untuk langkah berikutnya", heading: "PRO, saat Anda membutuhkannya.", from: "PRO Monthly mulai", cta: "Lihat Semua Paket", note: "Pilih Monthly, Yearly, atau Lifetime sesuai cara kerja Anda. Detail harga dan batas perangkat ada di halaman paket." },
  privacy: {
    eyebrow: "Jelas tempatnya, jelas kendalinya", heading: "Data browser Anda tetap di perangkat Anda.",
    localTitle: "DI PERANGKAT ANDA", local: ["Data browser dan session website", "Pemisahan session antar AKUN", "Susunan workspace lokal"],
    serverTitle: "DI SERVER ACCOUNT MANAGER", server: ["Identitas akun Portal", "Status lisensi dan hak penggunaan", "Pendaftaran dan pelepasan perangkat"],
    note: "Aplikasi tidak mengunggah password website, cookie website, atau isi halaman browser ke server Account Manager. Situs yang Anda buka tetap menerima data yang diperlukan untuk login dan layanannya. Login Portal memakai session tersendiri.",
    support: "Batas dan status perangkat diputuskan oleh server. Pelepasan perangkat tidak memindahkan data browser ke perangkat lain.",
  },
  proof: { eyebrow: "Yang sudah bisa Anda gunakan", heading: "Bukti ada pada cara kerjanya.", description: "Coba kemampuan yang tersedia untuk kebutuhan Anda sendiri.", items: ["Session tersimpan", "AKUN terisolasi", "PRESET siap dibuka", "Dukungan extension", "Kontrol perangkat", "Pembaruan otomatis"] },
  social: { heading: "Cerita pengguna", description: "Bagian ini hanya diaktifkan setelah ada pengalaman pengguna asli yang dapat dipublikasikan." },
  faq: { eyebrow: "Sebelum Anda mulai", heading: "Pertanyaan yang wajar ditanyakan." },
  final: { eyebrow: "Mulai dari satu alur kerja", heading: "Rapikan akun Anda. Lanjutkan pekerjaan.", description: "Coba Account Manager FREE untuk pekerjaan berikutnya. PRO tersedia ketika Anda memerlukannya.", primaryCta: "Download Gratis", secondaryCta: "Lihat Harga PRO" },
  data: { loading: "Memuat harga dan batas paket…", unavailable: "Harga dan batas paket belum dapat dimuat. Coba lagi atau lihat halaman paket.", retry: "Coba lagi", unknown: "lihat halaman Pricing", unlimited: "Tanpa batas" },
};
