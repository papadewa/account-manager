import { Check, Copy, Download } from "lucide-react";
import { useState } from "react";
import type { PortalReleaseDto } from "../../../../shared/api-types";
import { formatBytes, formatDate } from "../utils/format";
import { usePublicLanguage } from "../i18n/PublicLanguage";

export function ReleaseView({ release, compact = false, showReleaseNotes = true, showIntegrityDetails = true, source = 'portal' }: { release: PortalReleaseDto; compact?: boolean; showReleaseNotes?: boolean; showIntegrityDetails?: boolean; source?: 'portal' | 'landing-page' }) {
  const { resources, language } = usePublicLanguage();
  const labels = resources.common.release;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(release.sha256);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  const safeDownload = release.downloadAvailable && release.id && release.downloadUrl?.startsWith("https://");
  const downloadHref = release.id ? `/api/v1/releases/download/${encodeURIComponent(release.id)}?source=${source}` : undefined;
  return <article className={compact ? "release-card compact" : "release-card"}>
    <div className="release-heading"><div><span className="eyebrow">{labels.stable} · {release.architecture}</span><h3>{labels.version} {release.version}</h3></div><span>{formatDate(release.releaseDate, "—", language === "id" ? "id-ID" : "en-US")}</span></div>
    {!compact && showReleaseNotes && release.releaseNotes.length > 0 && <ul className="release-notes">{release.releaseNotes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
    <dl className="metadata"><div><dt>{labels.size}</dt><dd>{formatBytes(release.size)}</dd></div><div><dt>{labels.platform}</dt><dd>{release.platform === "win32" ? "Windows" : release.platform}</dd></div></dl>
    {showIntegrityDetails && <div className="checksum"><span>SHA-256</span><code title={release.sha256}>{release.sha256}</code><button onClick={copy} aria-label={labels.copyChecksum}>{copied ? <Check /> : <Copy />}</button></div>}
    {safeDownload ? <a className="button" href={downloadHref}><Download size={18} /> {labels.download}</a> : <p className="muted">{labels.unavailable}</p>}
  </article>;
}
