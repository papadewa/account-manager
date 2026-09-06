import { useCallback } from "react";
import { Download } from "lucide-react";
import { api } from "../../api/client";
import { ReleaseView } from "../../components/ReleaseView";
import { ErrorState, LoadingState } from "../../components/States";
import { useApiData } from "../../hooks/useApiData";
import { usePageMeta } from "../../hooks/usePageMeta";
import { DownloadVisual, GoldenConnection } from "../../components/ObsidianVisual";
import { SystemRequirements } from "../../components/SystemRequirements";
import { downloadContent as copy } from "../../content/downloadContent";

export function DownloadPage() {
  usePageMeta("Download", "Download rilis stabil Account Manager untuk Windows x64 dan lihat spesifikasi komputer yang disarankan.");
  const loader = useCallback(() => api.latestRelease(), []);
  const { data, loading, error, retry } = useApiData(loader);
  return <section className="section page-hero narrow download-page"><GoldenConnection className="page-connection" /><div className="download-intro"><div><span className="eyebrow">Download</span><h1>Account Manager untuk Windows.</h1><p>Rilis stabil terbaru, langsung dari katalog resmi aplikasi.</p></div><DownloadVisual /></div><div data-reveal>{loading ? <LoadingState label="Memeriksa rilis terbaru…" /> : error ? <ErrorState message={error} retry={retry} /> : data?.release ? <ReleaseView release={data.release} showReleaseNotes={false} showIntegrityDetails={false} /> : <div className="state-card direct-download-card"><Download aria-hidden="true" /><h3>{copy.direct.title}</h3><p>{copy.direct.message}</p><a className="button" href={copy.direct.url}><Download size={18} aria-hidden="true" />{copy.direct.cta}</a></div>}</div><SystemRequirements /></section>;
}
