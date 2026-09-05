import { Globe2, ShieldCheck } from "lucide-react";
import { useAuth } from "../../app/AuthContext";
import { Link, useRouter } from "../../app/router";
import { usePageMeta } from "../../hooks/usePageMeta";

const errors: Record<string, string> = {
  authentication_failed: "Login tidak berhasil. Silakan coba lagi.",
  oauth_state_required: "Sesi login tidak lengkap. Silakan mulai ulang proses login.",
  oauth_state_mismatch: "Permintaan login tidak lagi valid. Silakan coba lagi.",
  oauth_state_expired: "Permintaan login sudah kedaluwarsa. Silakan coba lagi.",
  oauth_state_used: "Permintaan login sudah digunakan. Silakan mulai lagi.",
  oauth_state_invalid: "Permintaan login tidak valid. Silakan coba lagi.",
  google_web_auth_failed: "Google tidak dapat menyelesaikan login. Silakan coba lagi.",
  account_suspended: "Akun ini sedang ditangguhkan.",
  user_suspended: "Akun ini sedang ditangguhkan.",
  web_oauth_not_configured: "Login Google belum tersedia saat ini.",
};

export function LoginPage() {
  usePageMeta("Login", "Masuk ke portal Account Manager untuk mengelola lisensi, perangkat, dan download.", true);
  const { search } = useRouter();
  const { status } = useAuth();
  const code = search.get("auth_error")?.toLowerCase();
  const message = code ? errors[code] || errors.authentication_failed : null;
  if (status === "AUTHENTICATED") return <section className="login-wrap"><div className="login-card"><h1>Anda sudah masuk</h1><Link to="/account" className="button">Buka My Account</Link></div></section>;
  return <section className="login-wrap"><div className="login-card"><img src="/app_icon.png" alt="Account Manager" /><span className="eyebrow">Account portal</span><h1>Selamat datang kembali.</h1><p>Masuk untuk mengelola lisensi, perangkat, dan download. Workspace browser tetap berada di aplikasi desktop.</p>{message && <div className="notice error" role="alert">{message}</div>}<a className="button google-button" href="/api/v1/web-auth/google/start?return_to=%2Faccount"><Globe2 size={20} /> Continue with Google</a><div className="security-note"><ShieldCheck size={18} /><span>Login menggunakan cookie HttpOnly dan proteksi CSRF. Token tidak disimpan oleh halaman ini.</span></div></div></section>;
}
