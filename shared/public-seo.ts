export type PublicSeoEntry = {
  title: string;
  description: string;
  indexable: boolean;
};

export const PUBLIC_SEO: Record<string, PublicSeoEntry> = {
  "/": {
    title: "Account Manager — Manage Multiple Accounts",
    description: "Kelola banyak akun dalam satu ruang kerja desktop dengan sesi browser terisolasi dan data yang tetap lokal.",
    indexable: true,
  },
  "/features": {
    title: "Features — Account Manager",
    description: "Jelajahi fitur Group, Account, Browser Tabs, Preset, extension, dan automatic updates di Account Manager.",
    indexable: true,
  },
  "/pricing": {
    title: "Pricing — Account Manager",
    description: "Bandingkan FREE, PRO Monthly, PRO Yearly, dan PRO Lifetime Account Manager. Lihat harga aktif dan pembelian melalui TokoTelegram.",
    indexable: true,
  },
  "/download": {
    title: "Download — Account Manager",
    description: "Download rilis stabil Account Manager untuk Windows x64 dan verifikasi checksum SHA-256 resminya.",
    indexable: true,
  },
  "/login": {
    title: "Login — Account Manager",
    description: "Masuk ke portal Account Manager untuk mengelola lisensi, perangkat, dan download.",
    indexable: false,
  },
  "/account": { title: "Account Overview — Account Manager", description: "Ringkasan akun Account Manager.", indexable: false },
  "/account/license": { title: "License — Account Manager", description: "Status dan riwayat lisensi Account Manager.", indexable: false },
  "/account/devices": { title: "Devices — Account Manager", description: "Kelola alokasi perangkat Account Manager.", indexable: false },
  "/account/downloads": { title: "Downloads — Account Manager", description: "Rilis stabil Account Manager untuk akun Anda.", indexable: false },
  "/account/suspended": { title: "Account Suspended — Account Manager", description: "Status akun Account Manager.", indexable: false },
};

export const INDEXABLE_PUBLIC_PATHS = ["/", "/features", "/pricing", "/download"] as const;

export function normalizePublicPath(pathname: string): string {
  if (pathname === "/") return pathname;
  return pathname.replace(/\/+$/, "") || "/";
}

export function canonicalUrl(origin: string, pathname: string): string {
  return `${origin.replace(/\/+$/, "")}${normalizePublicPath(pathname)}`;
}
