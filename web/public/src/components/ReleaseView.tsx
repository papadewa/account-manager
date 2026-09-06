import { Check, Copy, Download } from "lucide-react";
import { useState } from "react";
import type { PortalReleaseDto } from "../../../../shared/api-types";
import { formatBytes, formatDate } from "../utils/format";

export function ReleaseView({ release, compact = false, showReleaseNotes = true, showIntegrityDetails = true }: { release: PortalReleaseDto; compact?: boolean; showReleaseNotes?: boolean; showIntegrityDetails?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(release.sha256);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  const safeDownload = release.downloadAvailable && release.downloadUrl?.startsWith("https://");
  return <article className={compact ? "release-card compact" : "release-card"}>
    <div className="release-heading"><div><span className="eyebrow">Stable · {release.architecture}</span><h3>Version {release.version}</h3></div><span>{formatDate(release.releaseDate)}</span></div>
    {!compact && showReleaseNotes && release.releaseNotes.length > 0 && <ul className="release-notes">{release.releaseNotes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
    <dl className="metadata"><div><dt>Ukuran</dt><dd>{formatBytes(release.size)}</dd></div><div><dt>Platform</dt><dd>{release.platform === "win32" ? "Windows" : release.platform}</dd></div></dl>
    {showIntegrityDetails && <div className="checksum"><span>SHA-256</span><code title={release.sha256}>{release.sha256}</code><button onClick={copy} aria-label="Copy checksum">{copied ? <Check /> : <Copy />}</button></div>}
    {safeDownload ? <a className="button" href={release.downloadUrl!}><Download size={18} /> Download</a> : <p className="muted">Download is currently unavailable.</p>}
  </article>;
}
