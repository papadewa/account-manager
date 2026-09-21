import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import type { ApplicationVersionEntity } from '../../../../shared/api-types.js';
import { DOWNLOAD_SOURCES, type DownloadFilters, type DownloadSource } from '../../../../shared/download-analytics.js';
import { authenticateToken, requireAdmin } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { safeReleaseDownloadUrl } from '../services/releaseUrlPolicy.js';
import { DAY, localDayStart, DownloadAnalyticsRepository } from '../repositories/downloadAnalyticsRepository.js';

interface Versions {
  findById(id: string): ApplicationVersionEntity | null | Promise<ApplicationVersionEntity | null>;
  listAll(): ApplicationVersionEntity[] | Promise<ApplicationVersionEntity[]>;
}
const cookieName = 'am_download_client';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseDownloadFilters(query: Record<string, unknown>, now = Date.now()): DownloadFilters {
  const filters: DownloadFilters = {};
  for (const name of Object.keys(query)) {
    if (!['from', 'to', 'release', 'platform', 'architecture', 'source'].includes(name)) throw new AppError(400, 'INVALID_FILTER', 'Unknown download filter.');
    const value = query[name];
    if (typeof value !== 'string' || !value || value.length > 150) throw new AppError(400, 'INVALID_FILTER', 'Invalid download filter.');
    if (name === 'from' || name === 'to') {
      const time = Date.parse(`${value}T00:00:00+07:00`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(time) || new Date(time + 7 * 3_600_000).toISOString().slice(0, 10) !== value) throw new AppError(400, 'INVALID_FILTER', 'Use a valid YYYY-MM-DD date.');
      filters[name] = time + (name === 'to' ? DAY : 0);
    } else if (name === 'source') {
      if (!DOWNLOAD_SOURCES.includes(value as DownloadSource)) throw new AppError(400, 'INVALID_FILTER', 'Invalid download source.');
      filters.source = value as DownloadSource;
    } else { filters[name as 'release' | 'platform' | 'architecture'] = value; }
  }
  if ((filters.from === undefined) !== (filters.to === undefined) ||
      (filters.from !== undefined && filters.to !== undefined && (filters.from >= filters.to || filters.to - filters.from > 366 * DAY || filters.to > localDayStart(now) + DAY))) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'Choose both dates, up to 366 days, ending no later than today.');
  }
  return filters;
}

export function createDownloadAnalyticsRoutes(events: DownloadAnalyticsRepository, versions: Versions): Router {
  const router = Router();
  router.use(['/releases/download', '/admin/downloads'], (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.get('/releases/download/:releaseId', createRateLimiter({ windowMs: 60_000, maxRequests: 60 }), async (req, res, next) => {
    try {
      const release = await versions.findById(String(req.params.releaseId));
      const target = release && safeReleaseDownloadUrl(release.download_url);
      if (!release || !target || release.published_at > Date.now()) throw new AppError(404, 'RELEASE_UNAVAILABLE', 'Download is not available for this release.');
      // Express dispatches HEAD through GET. Never record probes or known prefetches.
      if (req.method === 'HEAD') { res.redirect(302, target); return; }
      if (/prefetch|prerender/i.test(`${req.get('Purpose') ?? ''} ${req.get('Sec-Purpose') ?? ''}`)) { res.status(204).end(); return; }
      const raw = (req.headers.cookie ?? '').split(';').map(c => c.trim()).find(c => c.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
      const client = raw && uuid.test(raw) ? raw : randomUUID();
      res.cookie(cookieName, client, { httpOnly: true, secure: req.secure || process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/v1/releases/download', maxAge: 365 * DAY });
      const source = DOWNLOAD_SOURCES.includes(req.query.source as DownloadSource) ? req.query.source as DownloadSource : 'direct';
      try { await events.record(randomUUID(), release, client, source); }
      catch { console.warn('[download-analytics] Event write failed; download redirected without counting.'); }
      res.redirect(302, target);
    } catch (err) { next(err); }
  });
  router.get('/admin/downloads', authenticateToken, requireAdmin, async (req, res, next) => {
    try {
      const filters = parseDownloadFilters(req.query);
      const data = await events.report(filters, await versions.listAll());
      res.json({ success: true, data });
    } catch (err) { next(err); }
  });
  return router;
}
