import { ArrowRight, Download, Laptop, ShieldCheck } from "lucide-react";
import { useCallback } from "react";
import { api } from "../../api/client";
import { Link } from "../../app/router";
import { ErrorState, LoadingState } from "../../components/States";
import { useApiData } from "../../hooks/useApiData";
import { usePageMeta } from "../../hooks/usePageMeta";
import { formatDate, licenseLabel, titleCase } from "../../utils/format";

export function OverviewPage() {
  usePageMeta("Account Overview", "Ringkasan akun Account Manager.", true);
  const loader = useCallback(() => api.overview(), []);
  const { data, loading, error, retry } = useApiData(loader);
  if (loading) return <LoadingState label="Memuat ringkasan akun…" />;
  if (error || !data) return <ErrorState message={error || "Ringkasan akun tidak tersedia."} retry={retry} />;
  const displayLicense = data.claimedLicense || data.license;
  const claimed = displayLicense.portalState === "CLAIMED_NOT_STARTED"
    || (displayLicense.status === "INACTIVE" && displayLicense.activatedAt === null && displayLicense.plan === "PRO");
  const expires = claimed ? "Starts on first Desktop use" : displayLicense.licenseType === "LIFETIME" ? "Never" : formatDate(displayLicense.expiresAt);
  return <div className="portal-page"><div className="portal-heading"><div><span className="eyebrow">My Account</span><h1>Halo, {data.user.displayName.split(" ")[0]}.</h1><p>{data.user.email}</p></div>{data.user.avatarUrl && <img className="account-avatar" src={data.user.avatarUrl} alt="" referrerPolicy="no-referrer" />}</div>
    <div className="stat-grid"><article><span>Current Entitlement</span><strong>{data.plan.code}</strong>{claimed && <small>PRO belum aktif</small>}</article><article><span>License</span><strong>{licenseLabel(displayLicense.licenseType, displayLicense.billingCycle)}</strong><small>{claimed ? "Ready to activate" : titleCase(displayLicense.status)} · {expires}</small></article><article><span>Devices</span><strong>{data.devices.activeCount} active</strong><small>{data.devices.releasedCount} released</small></article><article><span>Latest Version</span><strong>{data.latestRelease.release ? `v${data.latestRelease.release.version}` : "Unavailable"}</strong><small>{data.latestRelease.downloadAvailable ? "Ready to download" : "Belum tersedia"}</small></article></div>
    <h2 className="section-title">Quick links</h2><div className="quick-grid"><Link to="/account/license"><ShieldCheck /><span><strong>View License</strong><small>Status dan riwayat lisensi</small></span><ArrowRight /></Link><Link to="/account/devices"><Laptop /><span><strong>Manage Devices</strong><small>Perangkat aktif dan dirilis</small></span><ArrowRight /></Link><Link to="/account/downloads"><Download /><span><strong>Downloads</strong><small>Rilis stabil Account Manager</small></span><ArrowRight /></Link></div>
  </div>;
}
