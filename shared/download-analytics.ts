export const DOWNLOAD_SOURCES = ['landing-page', 'promo', 'direct', 'portal'] as const;
export type DownloadSource = typeof DOWNLOAD_SOURCES[number];
export interface DownloadFilters {
  from?: number;
  to?: number;
  release?: string;
  platform?: string;
  architecture?: string;
  source?: DownloadSource;
}
export interface DownloadCount { total: number; unique: number }
export interface DownloadReport {
  timezone: 'Asia/Jakarta';
  firstEventAt: number | null;
  totals: DownloadCount & { today: number; days7: number; days30: number };
  daily: Array<DownloadCount & { date: string }>;
  releases: Array<DownloadCount & { releaseKey: string; version: string; platform: string; architecture: string; channel: string; publishedAt: number }>;
  sources: Array<DownloadCount & { source: string }>;
  platforms: Array<DownloadCount & { platform: string; architecture: string }>;
  options: { releases: Array<{ id: string; label: string }>; platforms: string[]; architectures: string[] };
  releasesTruncated: boolean;
}
