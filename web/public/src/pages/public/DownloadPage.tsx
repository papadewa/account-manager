import { useCallback } from "react";
import { api } from "../../api/client";
import { ReleaseView } from "../../components/ReleaseView";
import { EmptyState, ErrorState, LoadingState } from "../../components/States";
import { useApiData } from "../../hooks/useApiData";
import { usePageMeta } from "../../hooks/usePageMeta";

export function DownloadPage() {
  usePageMeta("Download", "Download rilis stabil Account Manager untuk Windows x64 dan verifikasi checksum SHA-256.");
  const loader = useCallback(() => api.latestRelease(), []);
  const { data, loading, error, retry } = useApiData(loader);
  return <section className="section page-hero narrow"><span className="eyebrow">Download</span><h1>Account Manager untuk Windows.</h1><p>Rilis stabil terbaru, langsung dari katalog resmi aplikasi.</p>{loading ? <LoadingState label="Memeriksa rilis terbaru…" /> : error ? <ErrorState message={error} retry={retry} /> : data?.release ? <ReleaseView release={data.release} /> : <EmptyState title="Download belum tersedia" message="Download is currently unavailable. Silakan periksa kembali nanti." />}</section>;
}
