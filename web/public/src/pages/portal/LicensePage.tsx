import { Download, KeyRound, ShieldCheck } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import type { PortalLicenseDto } from "../../../../../shared/api-types";
import { api, ApiError } from "../../api/client";
import { useAuth } from "../../app/AuthContext";
import { Link } from "../../app/router";
import { EmptyState, ErrorState, LoadingState } from "../../components/States";
import { useApiData } from "../../hooks/useApiData";
import { usePageMeta } from "../../hooks/usePageMeta";
import { formatDate, licenseLabel, titleCase } from "../../utils/format";

function LicenseDetails({ license, history = false }: { license: PortalLicenseDto; history?: boolean }) {
  const portalState = license.portalState || (license.status === "INACTIVE" && license.activatedAt === null && license.plan === "PRO" ? "CLAIMED_NOT_STARTED" : license.status);
  const claimed = portalState === "CLAIMED_NOT_STARTED";
  const expires = claimed ? "Starts on first Desktop use" : license.licenseType === "LIFETIME" ? "Never" : formatDate(license.expiresAt);
  const stateLabel = claimed ? "Ready to activate" : titleCase(license.status);
  return <article className={history ? "license-history-item" : "license-current"}>
    <div className="license-title"><div><span className={`status status-${portalState.toLowerCase()}`}>{stateLabel}</span><h2>{license.plan} · {licenseLabel(license.licenseType, license.billingCycle)}</h2></div>{!history && <KeyRound />}</div>
    {claimed && <div className="notice success"><strong>Your subscription has not started yet.</strong><br />It will begin when you first sign in to Account Manager Desktop on an allowed device.</div>}
    <dl className="detail-grid"><div><dt>Plan</dt><dd>{license.plan}</dd></div><div><dt>License Type</dt><dd>{titleCase(license.licenseType)}</dd></div><div><dt>Billing Cycle</dt><dd>{titleCase(license.billingCycle)}</dd></div><div><dt>Activated</dt><dd>{claimed ? "Not started" : formatDate(license.activatedAt)}</dd></div><div><dt>Expires</dt><dd>{expires}</dd></div><div><dt>License Key</dt><dd><code>{license.maskedKey || "Not applicable"}</code></dd></div></dl>
    {claimed && <Link className="button button-secondary" to="/download"><Download size={17} /> Download Account Manager</Link>}
  </article>;
}

const claimMessages: Record<string, string> = {
  INVALID_LICENSE_KEY: "Kunci lisensi tidak valid. Periksa kembali format kunci yang dimasukkan.",
  MASKED_KEY_ENTERED: "Kunci yang dimasukkan adalah format tersensor (prefix). Harap gunakan kunci lisensi lengkap (plaintext) yang diperoleh saat pembuatan.",
  LICENSE_CLAIM_NOT_ELIGIBLE: "Kunci lisensi tidak valid, sudah dipakai, atau tidak dapat diklaim.",
  ACTIVE_LICENSE_EXISTS: "Akun ini sudah memiliki lisensi PRO yang sedang aktif.",
  UNSTARTED_LICENSE_EXISTS: "Akun ini sudah memiliki lisensi PRO yang siap diaktifkan di Desktop.",
  RATE_LIMIT_EXCEEDED: "Terlalu banyak percobaan klaim. Tunggu beberapa saat lalu coba lagi.",
  CSRF_VALIDATION_FAILED: "Sesi keamanan telah berubah. Muat ulang halaman lalu coba lagi.",
  CSRF_TOKEN_INVALID: "Sesi keamanan telah berubah. Muat ulang halaman lalu coba lagi.",
  SESSION_NOT_READY: "Sesi keamanan sedang disiapkan. Harap tunggu beberapa detik lalu coba lagi.",
};

export function LicensePage() {
  usePageMeta("License", "Lisensi dan riwayat akun Account Manager.", true);
  const { csrfToken, handleApiError } = useAuth();
  const loader = useCallback(() => api.licenses(), []);
  const { data, loading, error, retry } = useApiData(loader);
  const [licenseKey, setLicenseKey] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSuccess, setClaimSuccess] = useState(false);

  const claim = async (event: FormEvent) => {
    event.preventDefault();
    const raw = licenseKey.trim();
    if (!raw || claiming) return;

    if (raw.includes("*")) {
      setClaimError(claimMessages.MASKED_KEY_ENTERED);
      return;
    }

    if (!csrfToken) {
      setClaimError(claimMessages.SESSION_NOT_READY);
      return;
    }

    setClaiming(true); setClaimError(null); setClaimSuccess(false);
    try {
      await api.claimLicense(raw, csrfToken);
      setLicenseKey("");
      setClaimSuccess(true);
      await retry();
    } catch (caught) {
      if (!handleApiError(caught)) {
        const code = caught instanceof ApiError ? caught.code : "NETWORK_ERROR";
        setClaimError(claimMessages[code] || (caught instanceof ApiError ? caught.message : "Klaim lisensi gagal. Silakan coba lagi."));
      }
    } finally { setClaiming(false); }
  };

  if (loading) return <LoadingState label="Memuat lisensi…" />;
  if (error || !data) return <ErrorState message={error || "Lisensi tidak tersedia."} retry={retry} />;
  const canClaim = data.currentLicense.plan === "FREE" && !data.claimedLicense && !data.claimConflict;
  return <div className="portal-page">
    <div className="portal-heading"><div><span className="eyebrow">License</span><h1>Lisensi Anda</h1><p>Kunci hanya dipakai untuk mengikat kepemilikan dan tidak disimpan oleh halaman ini.</p></div></div>
    {claimSuccess && <div className="notice success"><strong>License claimed successfully.</strong><br />Your subscription has not started yet. It will begin on your first successful Account Manager Desktop sign-in.</div>}
    {data.claimConflict && <div className="notice error">Lebih dari satu lisensi belum dimulai ditemukan. Hubungi administrator agar aktivasi Desktop tidak memilih secara ambigu.</div>}
    {data.claimedLicense ? <LicenseDetails license={data.claimedLicense} /> : <LicenseDetails license={data.currentLicense} />}
    {canClaim && <section className="claim-panel"><div><ShieldCheck /><h2>Claim a license key</h2><p>Sudah menerima kunci dari kanal penjualan? Klaim kepemilikan di sini. Masa langganan dan slot perangkat baru dimulai di aplikasi Desktop.</p></div><form onSubmit={claim} autoComplete="off"><label htmlFor="portal-license-key">License Key</label><input id="portal-license-key" type="text" value={licenseKey} onChange={event => setLicenseKey(event.target.value)} placeholder="AM-PRO-…" spellCheck={false} autoCapitalize="characters" autoComplete="off" required /><button className="button" disabled={claiming || !licenseKey.trim() || !csrfToken}>{claiming ? "Claiming…" : "Claim License"}</button></form>{claimError && <div className="notice error" role="alert">{claimError}</div>}</section>}
    <h2 className="section-title">License History</h2>{data.history.length ? <div className="history-list">{data.history.map((license, index) => <LicenseDetails key={`${license.maskedKey}-${license.activatedAt}-${index}`} license={license} history />)}</div> : <EmptyState title="Belum ada riwayat lisensi" message="Perubahan lisensi sebelumnya akan muncul di sini." />}
  </div>;
}
