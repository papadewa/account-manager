/**
 * Flow Page Detector
 * Accurately classifies the Google Flow SPA page state and assists in navigating to the editor canvas.
 */

import { FlowBrowserBridge } from "./flowBrowserBridge.js";
import { PageDetectionResult } from "./flowAutomationTypes.js";
import { flowLogger } from "./flowAutomationLogger.js";
import { classifyPageInspection } from "./flowControlPolicy.js";

export class FlowPageDetector {
  /**
   * Detects the exact state of the Google Flow page.
   */
  public async detectPage(bridge: FlowBrowserBridge): Promise<PageDetectionResult> {
    const url = bridge.getUrl();
    const title = bridge.getTitle();

    if (!bridge.isAlive()) {
      return {
        pageType: "PAGE_ERROR",
        url,
        title,
        hasPromptInput: false,
        hasGenerateButton: false,
        isInputEditable: false,
        isGenerateButtonEnabled: false,
        details: "WebContents tidak aktif.",
      };
    }

    if (bridge.getWebContents().isLoading()) {
      return {
        pageType: "PAGE_LOADING",
        url,
        title,
        hasPromptInput: false,
        hasGenerateButton: false,
        isInputEditable: false,
        isGenerateButtonEnabled: false,
        details: "Halaman Google Flow sedang memuat...",
      };
    }

    if (url.includes("accounts.google.com") || url.includes("signin") || url.includes("/ServiceLogin")) {
      return {
        pageType: "PAGE_AUTH",
        url,
        title,
        hasPromptInput: false,
        hasGenerateButton: false,
        isInputEditable: false,
        isGenerateButtonEnabled: false,
        details: "Dibutuhkan otentikasi login Google.",
      };
    }

    if (url.includes("unsupported-country") || url.includes("unavailable") || url.includes("404")) {
      return {
        pageType: "PAGE_ERROR",
        url,
        title,
        hasPromptInput: false,
        hasGenerateButton: false,
        isInputEditable: false,
        isGenerateButtonEnabled: false,
        details: "Layanan Google Flow tidak tersedia di wilayah ini atau halaman error 404.",
      };
    }

    const inspectionScript = `
      const currentUrl = window.location.href;
      const isProjectPage = currentUrl.includes('/project/');

      // Search for prompt textarea
      const textareas = querySelectorAllDeep('textarea, input[type="text"], input[type="search"], [contenteditable="true"]');
      let promptInput = null;
      let searchFieldSelected = false;
      for (const el of textareas) {
        const ph = (el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.id || '').toLowerCase();
        const tag = (el.tagName || '').toLowerCase();
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        const role = (el.getAttribute('role') || '').toLowerCase();
        const inSearchRegion = Boolean(el.closest && el.closest('header, nav, [role="search"], form[role="search"]'));
        const isSearch = type === 'search' || inSearchRegion || /(^|\s)(search|cari|filter|find|temukan)(\s|$)/.test(ph);
        if (isSearch) {
          searchFieldSelected = true;
          continue;
        }
        const isPromptLike = tag === 'textarea' || role === 'textbox' || ph.includes('prompt') || ph.includes('describe') || ph.includes('create') || ph.includes('generate') || ph.includes('buat') || ph.includes('apa yang') || ph.includes('imagine') || ph.includes('tulis');
        const isEditable = el.getAttribute('contenteditable') === 'true';
        if (!promptInput && isPromptLike && (tag === 'textarea' || tag === 'input' || role === 'textbox' || isEditable)) {
          promptInput = el;
          break;
        }
      }

      // Search for generate button
      let genBtn = null;
      const genHost = querySelectorAllDeep('flow-generate-icon-button');
      if (genHost.length > 0) {
        genBtn = genHost[0].querySelector('button') || genHost[0];
      }
      if (!genBtn) {
        const buttons = querySelectorAllDeep('button, [role="button"]');
        for (const b of buttons) {
          if (b.getAttribute('aria-hidden') === 'true') continue;
          const txt = (b.innerText || b.getAttribute('aria-label') || '').trim();
          if (
            txt === '➔' ||
            txt.includes('➔') ||
            txt.toLowerCase().includes('generate') ||
            txt.toLowerCase().includes('buat') ||
            txt.toLowerCase().includes('pembuatan') ||
            txt.toLowerCase().includes('arrow_forward') ||
            txt.toLowerCase().includes('render')
          ) {
            genBtn = b;
            break;
          }
        }
      }

      // Search for new project button / project links
      let projectCount = 0;
      const projectLinks = querySelectorAllDeep('a[href*="/project/"]');
      projectCount = projectLinks.length;

      const isInputEditable = promptInput ? !promptInput.disabled && !promptInput.readOnly && promptInput.getClientRects().length > 0 : false;
      const isGenBtnEnabled = genBtn ? !genBtn.disabled && genBtn.getAttribute('aria-disabled') !== 'true' && genBtn.getAttribute('aria-hidden') !== 'true' : false;

      // When the account runs out of Flow credits, the SPA swaps the Generate
      // control for a "not enough points" warning button. That is not a loading
      // state: without credits the render can never start, so report it instead
      // of waiting for a button that will not come back.
      const insufficientCredits = querySelectorAllDeep('[aria-label*="poin tidak cukup" i], [aria-label*="not enough credit" i], [aria-label*="insufficient credit" i], [aria-label*="not enough points" i]')
        .some((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });

      return {
        isProjectPage,
        hasPromptInput: !!promptInput,
        hasGenerateButton: !!genBtn,
        isInputEditable,
        isGenerateButtonEnabled: isGenBtnEnabled,
        insufficientCredits,
        projectCount,
        searchFieldSelected,
      };
    `;

    const res = await bridge.executeInPage<any>(inspectionScript);
    if (!res.success || !res.data) {
      return {
        pageType: "PAGE_UNKNOWN",
        url,
        title,
        hasPromptInput: false,
        hasGenerateButton: false,
        isInputEditable: false,
        isGenerateButtonEnabled: false,
        details: `Gagal menginspeksi halaman: ${res.error}`,
      };
    }

    const { isProjectPage, hasPromptInput, hasGenerateButton, isInputEditable, isGenerateButtonEnabled, insufficientCredits, projectCount, searchFieldSelected } = res.data;
    const classified = classifyPageInspection(url, title, {
      isProjectPage,
      hasPromptInput,
      hasGenerateButton,
      isInputEditable,
      isGenerateButtonEnabled,
      projectCount,
      searchFieldSelected,
    });

    return {
      pageType: classified.pageType,
      url,
      title,
      hasPromptInput,
      hasGenerateButton,
      isInputEditable,
      isGenerateButtonEnabled,
      insufficientCredits: !!insufficientCredits,
      projectCount,
      searchFieldSelected,
      details: classified.details,
    };
  }

  /**
   * Helper that checks if the bridge is currently on PAGE_PROJECTS, and if so,
   * clicks 'New Project' or opens an existing project to reach PAGE_EDITOR.
   */
  public async ensureProjectEditor(bridge: FlowBrowserBridge): Promise<{ success: boolean; message: string }> {
    const current = await this.detectPage(bridge);
    if (current.pageType === "PAGE_EDITOR") {
      return { success: true, message: "Sudah berada di halaman editor project." };
    }

    // Google Flow serves its project list at the root URL and renders
    // "Open project"/"Buka project" as buttons rather than /project/ links.
    // Allow the caller to attempt this from any non-editor page (the caller
    // skips auth pages), otherwise Auto-Pilot gets stuck on the projects list
    // whenever it starts from Director and the canvas webview is unmounted.
    flowLogger.info(`Attempting to auto-navigate to project editor from ${current.pageType}...`);

    const navScript = `
      const buttons = querySelectorAllDeep('button, a, [role="button"]');
      for (const b of buttons) {
        const txt = (b.innerText || b.getAttribute('aria-label') || '').toLowerCase();
        if (
          txt.includes('open project') ||
          txt.includes('buka project') ||
          txt.includes('new project') ||
          txt.includes('buat project') ||
          txt.includes('start creating') ||
          txt.includes('proyek baru')
        ) {
          triggerFullClick(b);
          return { clicked: true, action: 'open_project' };
        }
      }

      const links = querySelectorAllDeep('a[href*="/project/"]');
      if (links.length > 0) {
        triggerFullClick(links[0]);
        return { clicked: true, action: 'open_project_link' };
      }

      return { clicked: false };
    `;

    const res = await bridge.executeInPage<any>(navScript);
    if (res.success && res.data?.clicked) {
      flowLogger.info(`Navigated via: ${res.data.action}`);
      // Flow's SPA can take longer than a fixed 4s to paint the canvas and
      // prompt bar. Poll until the editor page is detected so readiness does
      // not fail on a navigation that is still in flight.
      let verify = await this.detectPage(bridge);
      for (let attempt = 0; attempt < 10 && verify.pageType !== "PAGE_EDITOR"; attempt++) {
        await new Promise((r) => setTimeout(r, 2000));
        verify = await this.detectPage(bridge);
      }
      return {
        success: verify.pageType === "PAGE_EDITOR",
        message: verify.pageType === "PAGE_EDITOR"
          ? "Berhasil membuka editor project."
          : "Mengklik tautan project, menunggu kanvas terbuka...",
      };
    }

    return { success: false, message: "Tombol 'Open project'/'Buka project' atau tautan project tidak ditemukan." };
  }
}

export const flowPageDetector = new FlowPageDetector();
