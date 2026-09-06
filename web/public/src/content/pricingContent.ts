import type { CommerceProductCode } from "../../../../shared/api-types";

/**
 * Product Owner: edit pricing-page wording here, not in React or server logic.
 * Templates use API values: {groups}, {accounts}, {presets}, {tabsPerAccount},
 * {devices}, {price}, {percent}. Do not insert literal prices/device counts.
 * Display copy never configures prices, billing, URLs, quota, or entitlements.
 */
type ProductCopy = {
  eyebrow: string;
  badge: string | null;
  title: string;
  description: string;
  features: string[];
  ctaLabel: string;
  footnotes: string[];
};

const proFeatures = ["{groups} GROUP", "{accounts} AKUN", "{presets} PRESET", "{tabsPerAccount} TAB BROWSER per AKUN", "{devices} perangkat"];
const proCtaLabel = "Beli di TokoTelegram";

export const pricingContent = {
  page: {
    eyebrow: "Pricing",
    headingFirstLine: "PILIH",
    headingSecondLine: "Paket yang pas.",
    subtitle: "Mulai dengan FREE, atau pilih PRO untuk lebih banyak akun dan workflow. Harga dalam Rupiah.",
    loading: "Memuat paket…",
  },
  founder: {
    title: "Pricing — Promo Terbatas",
    message: "Berlaku untuk 100 pembelian berbayar pertama secara total, bukan per paket. Masukkan Code AMHEMAT99 saat pembayaran.",
    priceLabel: "Price",
    standardReference: "Harga Standard setelah Founder: {price}",
  },
  labels: {
    standardPrice: "Harga Standard",
    unavailableCta: "Pembelian belum tersedia",
    unlimited: "Unlimited",
    periods: { MONTHLY: "per bulan", YEARLY: "per tahun", LIFETIME: "sekali bayar · tanpa langganan berulang", FREE: "gratis" },
    savings: "Hemat {percent}% dibanding Monthly selama 12 bulan",
  },
  products: {
    FREE: {
      eyebrow: "Mulai", badge: null, title: "FREE", description: "Untuk mulai bekerja. Bukan trial berbatas waktu.",
      features: ["{groups} GROUP", "{accounts} AKUN", "{presets} PRESET", "{tabsPerAccount} TAB BROWSER per AKUN", "{devices} perangkat"],
      ctaLabel: "Download Gratis", footnotes: [],
    },
    PRO_MONTHLY: {
      eyebrow: "Fleksibel", badge: null, title: "PRO Monthly", description: "Mulai PRO dengan periode bulanan, sesuai kebutuhan kerja saat ini.",
      features: [...proFeatures], ctaLabel: proCtaLabel, footnotes: [],
    },
    PRO_YEARLY: {
      eyebrow: "Untuk rutinitas", badge: "Best Value", title: "PRO Yearly", description: "Untuk workflow yang rutin dipakai sepanjang tahun.",
      features: [...proFeatures], ctaLabel: proCtaLabel, footnotes: [],
    },
    PRO_LIFETIME: {
      eyebrow: "Alternatif sekali bayar", badge: null, title: "PRO Lifetime", description: "Sekali bayar. Tanpa langganan berulang.",
      features: [...proFeatures], ctaLabel: proCtaLabel, footnotes: [],
    },
  } satisfies Record<"FREE" | CommerceProductCode, ProductCopy>,
  postPurchase: {
    heading: "Setelah membeli",
    receiveKey: "Terima kunci lisensi dari TokoTelegram.",
    signIn: "Login Account Manager.",
    claimKey: "Klaim kunci lisensi Anda.",
    desktopStart: "Buka Desktop dan masuk untuk memulai lisensi pada perangkat yang diizinkan.",
    footnote: "Klaim di Portal belum memulai masa lisensi (Portal akun Account Manager). Pembayaran dan kupon dikelola TokoTelegram; Account Manager tidak memeriksa status pembayaran. Simpan Lisensimu dengan baik.",
  },
};

/** Text interpolation only; no pricing, entitlement, or quota calculation. */
export function pricingText(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (placeholder, key: string) => values[key] === undefined ? placeholder : String(values[key]));
}
