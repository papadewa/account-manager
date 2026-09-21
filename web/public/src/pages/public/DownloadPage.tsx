import { useCallback } from "react";
import { Download } from "lucide-react";
import { api } from "../../api/client";
import { ReleaseView } from "../../components/ReleaseView";
import { ErrorState, LoadingState } from "../../components/States";
import { useApiData } from "../../hooks/useApiData";
import { usePageMeta } from "../../hooks/usePageMeta";
import { DownloadVisual, GoldenConnection } from "../../components/ObsidianVisual";
import { SystemRequirements } from "../../components/SystemRequirements";
import { usePublicLanguage } from "../../i18n/PublicLanguage";

export function DownloadPage() {
  const { resources } = usePublicLanguage();
  const copy = resources.download;
  usePageMeta("Download", copy.page.meta);
  const loader = useCallback(() => api.latestRelease(), []);
  const { data, loading, error, retry } = useApiData(loader);
  return <section className="section page-hero narrow download-page"><GoldenConnection className="page-connection" /><div className="download-intro"><div><h1>{copy.page.heading}</h1><p>{copy.page.description}</p></div><DownloadVisual /></div><div data-reveal>{loading ? <LoadingState label={copy.page.loading} /> : error ? <ErrorState message={resources.common.state.requestFailed} retry={retry} title={resources.common.state.errorTitle} retryLabel={resources.common.state.retry} /> : data?.release ? <ReleaseView release={data.release} source="landing-page" showReleaseNotes={false} showIntegrityDetails={false} /> : <div className="state-card"><Download aria-hidden="true" /><h3>{copy.direct.title}</h3><p>{resources.common.release.unavailable}</p></div>}</div><SystemRequirements /></section>;
}
