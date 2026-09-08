import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { downloadContent } from "../content/downloadContent";
import { faqContent } from "../content/faqContent";
import { featuresContent } from "../content/featuresContent";
import { homeContent } from "../content/homeContent";
import { pricingContent } from "../content/pricingContent";
import { systemRequirements } from "../content/systemRequirements";
import { visualContent } from "../content/visualContent";
import { commonContentEn, downloadContentEn, faqContentEn, featuresContentEn, homeContentEn, pricingContentEn, systemRequirementsEn, visualContentEn } from "./en";

export type PublicLanguage = "id" | "en";
export const PUBLIC_LANGUAGE_STORAGE_KEY = "account-manager.public-language";

export function validPublicLanguage(value: unknown): value is PublicLanguage {
  return value === "id" || value === "en";
}

export function resolvePublicLanguage(preference: unknown, trustedCountry: unknown): PublicLanguage {
  if (validPublicLanguage(preference)) return preference;
  return typeof trustedCountry === "string" && trustedCountry.trim().toUpperCase() === "ID" ? "id" : "en";
}

const commonContentId = {
  nav: { home: "Home", features: "Fitur", pricing: "Harga", download: "Download", login: "Login", account: "My Account", openMenu: "Buka menu", closeMenu: "Tutup menu", mainLabel: "Navigasi utama", footerLabel: "Navigasi footer", brandHome: "Account Manager — Home" },
  footer: { description: "Kelola banyak akun dengan ruang kerja desktop yang tetap rapi dan terisolasi.", copyright: "© 2026 Account Manager. Data workspace tetap berada di perangkat Anda." },
  state: { errorTitle: "Terjadi kendala", retry: "Coba lagi", loading: "Memuat…", requestFailed: "Data tidak dapat dimuat." },
  release: { stable: "Stable", version: "Version", size: "Ukuran", platform: "Platform", copyChecksum: "Salin checksum", download: "Download", unavailable: "Download belum tersedia." },
  notFound: { meta: "Halaman yang Anda cari tidak ditemukan.", heading: "Halaman tidak ditemukan.", description: "Alamat mungkin berubah atau halaman sudah tidak tersedia.", cta: "Kembali ke Home" },
  login: { meta: "Masuk ke portal Account Manager untuk mengelola lisensi, perangkat, dan download.", portal: "Account portal", welcome: "Selamat datang kembali.", description: "Masuk untuk mengelola lisensi, perangkat, dan download. Workspace browser tetap berada di aplikasi desktop.", continue: "Continue with Google", security: "Login menggunakan cookie HttpOnly dan proteksi CSRF. Token tidak disimpan oleh halaman ini.", already: "Anda sudah masuk", openAccount: "Buka My Account", errors: { authentication_failed: "Login tidak berhasil. Silakan coba lagi.", oauth_state_required: "Sesi login tidak lengkap. Silakan mulai ulang proses login.", oauth_state_mismatch: "Permintaan login tidak lagi valid. Silakan coba lagi.", oauth_state_expired: "Permintaan login sudah kedaluwarsa. Silakan coba lagi.", oauth_state_used: "Permintaan login sudah digunakan. Silakan mulai lagi.", oauth_state_invalid: "Permintaan login tidak valid. Silakan coba lagi.", google_web_auth_failed: "Google tidak dapat menyelesaikan login. Silakan coba lagi.", account_suspended: "Akun ini sedang ditangguhkan.", user_suspended: "Akun ini sedang ditangguhkan.", web_oauth_not_configured: "Login Google belum tersedia saat ini." } },
};

const downloadContentId = { ...downloadContent, page: { meta: "Download rilis stabil Account Manager untuk Windows x64 dan lihat spesifikasi komputer yang disarankan.", eyebrow: "Download", heading: "Mulai dari satu akun. Rasakan bedanya.", description: "Download Account Manager untuk Windows, kumpulkan akun website Anda, dan coba paket FREE sesuai kebutuhan. Pilih PRO ketika Anda membutuhkan kapasitas lebih besar.", loading: "Memeriksa rilis terbaru…", preparation: "Persiapan perangkat", requirementsHeading: "Spesifikasi komputer", requirementsDescription: "Account Manager dirancang untuk berjalan ringan di Windows. Gunakan spesifikasi optimal untuk pengalaman multi-profil yang lebih lancar." } };

export const publicResources = {
  id: { home: homeContent, features: featuresContent, pricing: pricingContent, faq: faqContent, download: downloadContentId, requirements: systemRequirements, visual: visualContent, common: commonContentId },
  en: { home: homeContentEn, features: featuresContentEn, pricing: pricingContentEn, faq: faqContentEn, download: { ...downloadContentEn, direct: { ...downloadContent.direct, ...downloadContentEn.direct } }, requirements: systemRequirementsEn, visual: visualContentEn, common: commonContentEn },
};

export type PublicResources = (typeof publicResources)[PublicLanguage];
type LanguageContextValue = { language: PublicLanguage; resources: PublicResources; selectLanguage: (language: PublicLanguage) => void };
const LanguageContext = createContext<LanguageContextValue>({ language: "id", resources: publicResources.id, selectLanguage: () => undefined });

export function PublicLanguageProvider({ initialLanguage, children }: { initialLanguage: PublicLanguage; children: ReactNode }) {
  const [language, setLanguage] = useState(initialLanguage);
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const value = useMemo<LanguageContextValue>(() => ({
    language,
    resources: publicResources[language] as PublicResources,
    selectLanguage(next) {
      try { localStorage.setItem(PUBLIC_LANGUAGE_STORAGE_KEY, next); } catch { /* Rendering must still switch when storage is unavailable. */ }
      setLanguage(next);
    },
  }), [language]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function usePublicLanguage() {
  return useContext(LanguageContext);
}
