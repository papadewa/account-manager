import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { mapBugSubmitError } from "../desktop/src/components/BugReportModal.js";
import {
  CANONICAL_DESKTOP_ORIGIN,
  DEVELOPMENT_DESKTOP_ORIGIN,
  getDesktopEndpoints,
} from "../desktop/electron/config/desktopEndpoints.js";

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

const appSrc = () => read("desktop/src/App.tsx");
const modalSrc = () => read("desktop/src/components/BugReportModal.tsx");
const settingsSrc = () => read("desktop/electron/settings/index.ts");
const endpointsSrc = () => read("desktop/electron/config/desktopEndpoints.ts");
const mainSrc = () => read("desktop/electron/main.ts");
const apiClientSrc = () => read("desktop/electron/services/apiClient.ts");
const serverAppSrc = () => read("web/server/src/app.ts");

describe("Visual QA fix — crash reporter simplification", () => {
  it("has no visible Konteks laporan section", () => {
    const modal = modalSrc();
    expect(modal).not.toContain("Konteks laporan (tanpa login)");
    expect(modal).not.toContain("Pilih konteks laporan");
    expect(modal).not.toContain("— Pilih konteks —");
    expect(modal).not.toMatch(/<select[^>]*>\s*<option value="">— Pilih konteks —/);
  });

  it("keeps the user-facing form focused on Kategori/Judul/Deskripsi", () => {
    const modal = modalSrc();
    for (const needle of ["Kategori *", "Judul *", "Deskripsi *"]) {
      expect(modal).toContain(needle);
    }
  });

  it("keeps contact email, diagnostics opt-out, preview, and privacy warning", () => {
    const modal = modalSrc();
    expect(modal).toContain("Email kontak (opsional)");
    expect(modal).toContain("const [includeDiagnostics, setIncludeDiagnostics] = useState(true)");
    expect(modal).toContain("Lihat pratinjau diagnostik");
    expect(modal).toContain("Jangan tulis password");
  });

  it("derives anonymous context internally per category (crash preselect preserved)", () => {
    const modal = modalSrc();
    expect(modal).toContain("effectiveAnonReason");
    expect(modal).toContain('"CRASH_BEFORE_AUTH"');
    expect(modal).toContain('"LOGIN_FAILURE"');
    expect(modal).toContain('"STARTUP_FAILURE"');
    expect(modal).toContain("useState<BugCategory>(initialCategory || \"BUG\")");
    expect(modal).toContain("anonymous_reason");
  });

  it("never auto-submits the crash report", () => {
    const modal = modalSrc();
    // one definition + two user-initiated buttons (submit + explicit anon retry)
    expect(modal.match(/doSubmit\(/g) || []).toHaveLength(3);
    expect(modal).toContain("onClick={() => doSubmit()}");
    expect(modal).toContain("onClick={() => doSubmit({ anonymousRetry: true })}");
  });
});

describe("Visual QA fix — browser chrome collapse", () => {
  it("defaults to EXPANDED for missing preference (renderer + main defaults)", () => {
    expect(appSrc()).toContain("browserChromeCollapsed: false");
    expect(settingsSrc()).toContain("browserChromeCollapsed: false");
  });

  it("hides navigation toolbar and status bar only when collapsed", () => {
    const app = appSrc();
    expect(app).toContain(
      "{!focusMode && !appSettings.browserChromeCollapsed && <div className=\"h-11"
    );
    expect(app).toContain(
      "{!focusMode && !appSettings.browserChromeCollapsed && <div className=\"h-6"
    );
  });

  it("keeps tab bar, Close Tab, chevron, and web content outside the collapse", () => {
    const app = appSrc();
    expect(app).toContain("!focusMode && tabs.length > 0");
    expect(app).toContain("Close Tab");
    expect(app).toContain("browserRef");
    expect(app).not.toContain("browserChromeCollapsed && <div className=\"h-10");
  });

  it("orders the right utility zone as Close Tab then chevron (chevron right-most)", () => {
    const app = appSrc();
    const utilStart = app.indexOf("Right utility zone");
    expect(utilStart).toBeGreaterThan(-1);
    const util = app.slice(utilStart, utilStart + 3000);
    const closeTab = util.indexOf("Close Tab");
    const chevronDown = util.indexOf("ChevronDown");
    const chevronUp = util.indexOf("ChevronUp");
    expect(closeTab).toBeGreaterThan(-1);
    expect(chevronDown).toBeGreaterThan(closeTab);
    expect(chevronUp).toBeGreaterThan(closeTab);
    // chevron button closes the utility zone: nothing tab-related follows it
    const utilEnd = util.indexOf("</div>", Math.max(chevronDown, chevronUp));
    expect(util.slice(Math.max(chevronDown, chevronUp), utilEnd)).not.toContain("Close Tab");
  });

  it("keeps the utility zone fixed outside the tab scroller", () => {
    const app = appSrc();
    // outer tab bar: fixed row, no scrolling of its own
    expect(app).toContain(
      "<div className=\"h-10 bg-bg-2 border-b border-border flex items-center gap-1 px-2 shrink-0\">"
    );
    // inner tab region: flexible, min-width 0, owns the horizontal scroll
    expect(app).toContain("flex-1 flex items-center gap-1 min-w-0 overflow-x-auto");
    // right utility zone: fixed, non-shrinking, outside the scroller
    const barStart = app.indexOf("{/* Top Tabs Bar */}");
    const utilStart = app.indexOf("Right utility zone");
    const scrollerEnd = app.indexOf("flex-1 flex items-center gap-1 min-w-0 overflow-x-auto");
    expect(utilStart).toBeGreaterThan(scrollerEnd);
    expect(utilStart - barStart).toBeLessThan(6000);
    expect(app).toContain("flex items-center gap-1 pl-2 shrink-0");
  });

  it("uses compact chevron glyphs with accessible labels (no inline handlers)", () => {
    const app = appSrc();
    expect(app).toContain("{appSettings.browserChromeCollapsed ? (");
    expect(app).toContain("<ChevronDown size={14}");
    expect(app).toContain("<ChevronUp size={14}");
    expect(app).toContain('"Sembunyikan toolbar"');
    expect(app).toContain('"Tampilkan toolbar"');
    expect(app).toContain('aria-label={appSettings.browserChromeCollapsed ? "Tampilkan toolbar" : "Sembunyikan toolbar"}');
    // no lowercase inline HTML handlers (React uses camelCase onClick/onChange)
    expect(app).not.toMatch(/[^A-Za-z]onclick=/);
    expect(app).not.toMatch(/[^A-Za-z]onchange=/);
  });

  it("persists via the existing settings architecture (whitelist-aware)", () => {
    const app = appSrc();
    expect(app).toContain("const s = { ...appSettings, browserChromeCollapsed: next };");
    expect(app).toContain("(window as any).api.saveSettings(s)");
    const settings = settingsSrc();
    expect(settings).toContain("browserChromeCollapsed?: boolean;");
    expect(settings).toContain("browserChromeCollapsed must be boolean");
    expect(settings).toContain("whitelist only");
  });

  it("scopes collapse globally, not per tab", () => {
    const app = appSrc();
    const switchFn = app.slice(app.indexOf("async function switchTab"), app.indexOf("async function switchTab") + 1200);
    expect(switchFn).not.toContain("browserChromeCollapsed");
    // single global key, no per-tab storage
    const hits = app.match(/browserChromeCollapsed/g) || [];
    expect(hits.length).toBeGreaterThan(0);
    expect(app).not.toMatch(/browserChromeCollapsedByTab|chromeCollapsed\[|collapsedChromeTabs/);
  });

  it("re-syncs web-content bounds when chrome visibility changes", () => {
    expect(appSrc()).toContain("findOpen, appSettings.browserChromeCollapsed]);");
  });
});

describe("Visual QA fix — existing tab behavior preserved", () => {
  it("keeps preset accents, close-by-preset menu, and tab lifecycle", () => {
    const app = appSrc();
    expect(app).toContain("presetAccent(tab)");
    expect(app).toContain("if (!tab.presetId) return null");
    expect(app).toContain("Preset: ${tab.presetName");
    expect(app).toContain("tabsCloseByPreset(tab.presetId)");
    expect(app).toContain("Tutup Semua Tab dari Preset Ini");
    expect(app).toContain("onClick={()=>switchTab(tab.id)}");
    expect(app).toContain("!focusMode && tabs.length > 0");
  });
});

describe("Visual QA fix — bug report API environment", () => {
  it("resolves dev API to the local backend when unpackaged", () => {
    expect(DEVELOPMENT_DESKTOP_ORIGIN.API).toBe("http://localhost:4000/api/v1");
    // test runner is unpackaged: no env override set here
    expect(getDesktopEndpoints().API).toBe("http://localhost:4000/api/v1");
  });

  it("pins production API to the canonical origin (packaged branch is authoritative)", () => {
    expect(CANONICAL_DESKTOP_ORIGIN.API).toBe("https://accountmanager.my.id/api/v1");
    const src = endpointsSrc();
    expect(src).toContain("if (packaged)");
    expect(src).toContain("return { ...CANONICAL_DESKTOP_ORIGIN };");
    expect(src).toContain("ordinary environment variable redirection");
  });

  it("posts bug reports to /bugs under the resolved base (no localhost in bug path)", () => {
    expect(apiClientSrc()).toContain('"/bugs"');
    const main = mainSrc();
    const bugStart = main.indexOf("async function submitBugReportFromRenderer");
    const bugEnd = main.indexOf('ipcMain.handle("bug:submitReport"');
    const bugSection = main.slice(bugStart, bugEnd + 160);
    expect(bugSection).toContain("apiClient.submitBugReport");
    expect(bugSection).toContain('ipcMain.handle("bug:submitReport"');
    expect(bugSection).toContain("app.getVersion()");
    expect(bugSection).not.toContain("localhost");
    expect(bugSection).not.toContain("127.0.0.1");
  });

  it("keeps production CORS strict (no wildcard)", () => {
    expect(serverAppSrc()).toContain("CORS wildcard is not allowed");
    const security = read("web/server/src/config/security.ts");
    expect(security).toContain("Production CORS_ORIGIN must be omitted");
  });

  it("maps genuine unreachable backends to the observed local message", () => {
    expect(mapBugSubmitError(undefined, null)).toBe(
      "Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi."
    );
  });
});
