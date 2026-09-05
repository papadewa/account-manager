import { useCallback } from "react";
import { api } from "../../api/client";
import { ReleaseView } from "../../components/ReleaseView";
import { EmptyState, ErrorState, LoadingState } from "../../components/States";
import { useApiData } from "../../hooks/useApiData";
import { usePageMeta } from "../../hooks/usePageMeta";

export function DownloadsPage() {
  usePageMeta("Downloads", "Rilis stabil Account Manager untuk akun Anda.", true);
  const loader = useCallback(() => api.releases(), []);
  const { data, loading, error, retry } = useApiData(loader);
  if (loading) return <LoadingState label="Memuat riwayat download…" />;
  if (error || !data) return <ErrorState message={error || "Riwayat download tidak tersedia."} retry={retry} />;
  const previous = data.history.filter(item => item.version !== data.latest.release?.version);
  return <div className="portal-page"><div className="portal-heading"><div><span className="eyebrow">Downloads</span><h1>Rilis stabil</h1><p>Download versi terbaru atau periksa rilis stabil sebelumnya.</p></div></div><h2 className="section-title">Latest Stable</h2>{data.latest.release ? <ReleaseView release={data.latest.release} /> : <EmptyState title="Belum ada rilis" message="No published releases are available for this platform." />}<h2 className="section-title">Previous Releases</h2>{previous.length ? <div className="release-history">{previous.map(item => <ReleaseView key={`${item.version}-${item.architecture}`} release={item} compact />)}</div> : <EmptyState title="Belum ada rilis sebelumnya" message="Riwayat rilis stabil akan muncul di sini." />}</div>;
}
