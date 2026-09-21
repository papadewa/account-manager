// @vitest-environment jsdom
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi } from 'vitest';
import { ReleaseView } from '../web/public/src/components/ReleaseView';
import { PublicLanguageProvider } from '../web/public/src/i18n/PublicLanguage';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const html = fs.readFileSync('web/admin/index.html', 'utf8');
const response = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status === 200, data }), { status });
const report = () => ({
  totals: { total: 2, unique: 1, today: 2, days7: 2, days30: 2 }, firstEventAt: Date.now(),
  daily: [{ date: '2026-09-21', total: 2, unique: 1 }],
  releases: [{ releaseKey: 'test', version: '<img src=x onerror=alert(1)>', platform: 'win32', architecture: 'x64', channel: 'STABLE', total: 2, unique: 1, publishedAt: Date.now() }],
  sources: [{ source: 'portal', total: 2, unique: 1 }],
  platforms: [{ platform: 'win32', architecture: 'x64', total: 2, unique: 1 }],
  options: { releases: [{ id: 'test', label: 'Test release' }], platforms: ['win32'], architectures: ['x64'] },
  releasesTruncated: false,
});
function boot(fetchReport: (url: string) => Promise<Response>) {
  return new JSDOM(html, {
    url: 'http://localhost/atur/', runScripts: 'dangerously',
    beforeParse(w: any) {
      w.sessionStorage.setItem('am_admin_token', 'test-only');
      w.fetch = (url: string) => url.startsWith('/api/v1/admin/downloads') ? fetchReport(url) : Promise.resolve(response({}, 404));
      w.alert = () => {};
    },
  });
}

describe('Download analytics UI', () => {
  it('renders real counts, accessible daily data and untrusted release text safely; copies stay identical', async () => {
    expect(fs.readFileSync('web/server/src/public/admin/index.html', 'utf8')).toBe(html);
    const dom = boot(async () => response(report()));
    try {
      await (dom.window as any).loadDownloadAnalytics();
      const doc = dom.window.document;
      expect(doc.getElementById('download-results')!.hidden).toBe(false);
      expect(doc.getElementById('download-unique')!.textContent).toBe('1');
      expect(doc.querySelector('#download-daily tr')!.textContent).toBe('2026-09-2121');
      expect(doc.querySelector('#download-performance img')).toBeNull();
      expect(doc.getElementById('download-performance')!.textContent).toContain('<img src=x onerror=alert(1)>');
      expect(doc.querySelector('#download-chart circle')).not.toBeNull();
    } finally { dom.window.close(); }
  });

  it('hides stale counts on failure and recovers when the form is retried', async () => {
    let fail = false;
    const dom = boot(async () => response(fail ? {} : report(), fail ? 500 : 200));
    try {
      const w = dom.window as any;
      await w.loadDownloadAnalytics(); fail = true; await w.loadDownloadAnalytics();
      expect(w.document.getElementById('download-results').hidden).toBe(true);
      expect(w.document.getElementById('download-status').textContent).toContain('gagal dimuat');
      fail = false; await w.loadDownloadAnalytics();
      expect(w.document.getElementById('download-results').hidden).toBe(false);
    } finally { dom.window.close(); }
  });

  it('discards slower responses for previous filters', async () => {
    let resolveOld!: (value: Response) => void;
    let calls = 0;
    const dom = boot(() => ++calls === 1 ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve(response({ ...report(), totals: { ...report().totals, total: 9 } })));
    try {
      const w = dom.window as any;
      const pending = w.loadDownloadAnalytics();
      await w.loadDownloadAnalytics(); resolveOld(response(report())); await pending;
      expect(w.document.getElementById('download-total').textContent).toBe('9');
    } finally { dom.window.close(); }
  });

  it('validates paired dates without a request and sends filters safely', async () => {
    const fetch = vi.fn(async (_url: string) => response(report()));
    const dom = boot(fetch);
    try {
      const w = dom.window as any;
      w.document.getElementById('download-from').value = '2026-09-01';
      await w.loadDownloadAnalytics(); expect(fetch).not.toHaveBeenCalled();
      w.document.getElementById('download-to').value = '2026-09-21';
      w.document.getElementById('download-source').value = 'portal';
      await w.loadDownloadAnalytics();
      expect(fetch.mock.calls[0][0]).toContain('source=portal&from=2026-09-01&to=2026-09-21');
    } finally { dom.window.close(); }
  });

  it('uses release-specific tracking links and never exposes an untracked fallback when identity is missing', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const release = { id: 'rel/one', version: '1.0.0', channel: 'STABLE' as const, platform: 'win32', architecture: 'x64', releaseDate: new Date().toISOString(), releaseNotes: [], downloadUrl: 'https://example.invalid/app.exe', downloadAvailable: true, size: 1000, sha256: '', signature: null, signingKeyId: null, signatureAlgorithm: null, mandatory: false };
    try {
      await act(async () => { root.render(<PublicLanguageProvider initialLanguage="id"><ReleaseView release={release} source="landing-page" /></PublicLanguageProvider>); });
      expect(host.querySelector('a')?.getAttribute('href')).toBe('/api/v1/releases/download/rel%2Fone?source=landing-page');
      await act(async () => { root.render(<PublicLanguageProvider initialLanguage="id"><ReleaseView release={{ ...release, id: undefined }} /></PublicLanguageProvider>); });
      expect(host.querySelector('a')).toBeNull();
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
});
