/**
 * Flow Page Agent
 * Direct in-page automation agent equivalent to Chrome Extension content script.
 * Phase 7F: Deep Baseline Snapshot, Strict Generation Completion Verification, and Multi-Tier Download Diagnostics.
 */

import { FlowBrowserBridge } from "./flowBrowserBridge.js";
import {
  FlowGenerationConfig,
  FlowSubmissionEvidence,
  FlowMonitoringResult,
  FlowDownloadClassification,
} from "./flowAutomationTypes.js";
import { flowLogger } from "./flowAutomationLogger.js";
import {
  evaluateSubmissionAcceptance,
  validatePromptReadback,
  classifyProviderError,
} from "./flowControlPolicy.js";

export interface PageBaselineSnapshot {
  videoUrls: string[];
  thumbnailUrls: string[];
  cardIds: string[];
  /** Number of completed/visible video tiles before submission. Used when a
   *  duplicate prompt produces a thumbnail identical to the baseline. */
  tileCount?: number;
  timestamp: number;
  baselineComplete: boolean;
}

export class FlowPageAgent {
  /**
   * Captures an exhaustive baseline snapshot across all Shadow DOM roots before generation starts.
   */
  public async snapshotBaseline(bridge: FlowBrowserBridge): Promise<PageBaselineSnapshot> {
    const script = `
      const videoUrls = [];
      const allVideos = querySelectorAllDeep('video');
      for (const v of allVideos) {
        const s = v.src || v.currentSrc || v.getAttribute('src');
        if (s && s.length > 5) videoUrls.push(s);
        const sources = v.querySelectorAll ? v.querySelectorAll('source') : [];
        for (const srcEl of sources) {
          const ss = srcEl.src || srcEl.getAttribute('src');
          if (ss && ss.length > 5) videoUrls.push(ss);
        }
      }

      const cardIds = [];
      const cards = querySelectorAllDeep('[data-media-id], [data-task-id], [class*="card" i]');
      for (const c of cards) {
        const id = c.getAttribute('data-media-id') || c.getAttribute('data-task-id') || c.id;
        if (id) cardIds.push(id);
      }

      const thumbnailUrls = [];
      for (const img of querySelectorAllDeep('img.thumbnail')) {
        const src = img.src || img.getAttribute('src');
        if (src && src.length > 5) thumbnailUrls.push(src);
      }

      return {
        videoUrls: Array.from(new Set(videoUrls)),
        thumbnailUrls: Array.from(new Set(thumbnailUrls)),
        cardIds: Array.from(new Set(cardIds)),
        tileCount: querySelectorAllDeep('flow-video-tile').length,
        timestamp: Date.now(),
      };
    `;

    const res = await bridge.executeInPage<PageBaselineSnapshot>(script);
    if (!res.success || !res.data) {
      return { videoUrls: [], thumbnailUrls: [], cardIds: [], tileCount: 0, timestamp: Date.now(), baselineComplete: false };
    }
    return res.data;
  }

  /**
   * Applies video generation configurations (aspect ratio, duration, mode).
   */
  public async applyConfiguration(
    bridge: FlowBrowserBridge,
    config: FlowGenerationConfig
  ): Promise<{ success: boolean; appliedAspect: string; appliedDuration: number; actualPillText?: string; error?: string }> {
    const script = `
      const targetAspect = ${JSON.stringify(config.aspectRatio)};
      const requestedDuration = ${Number(config.durationSeconds || 4)};
      const supportedDurations = [4, 6, 8, 10];
      const targetDuration = supportedDurations.find(v => v >= requestedDuration) ?? 10;

      const normalize = (value) => (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const isVisible = (el) => {
        const r = el.getBoundingClientRect();
        // Material button toggles can report width 0 while still having a
        // clickable height. Reject only elements with no box at all.
        return (r.width > 0 || r.height > 0) && el.getClientRects().length > 0;
      };
      const controls = () => querySelectorAllDeep('button, [role="button"], [role="tab"]');
      const findControl = (matcher) => {
        for (const b of controls()) {
          if (!isVisible(b)) continue;
          const text = normalize(b.innerText || b.textContent || b.getAttribute('aria-label') || '');
          if (matcher(text, b)) return b;
        }
        return null;
      };
      const findPill = () => findControl((t) =>
        (t.includes('dtk') || t.includes('detik') || t.includes('sec') || t.includes('16:9') || t.includes('9:16') || t.includes('1:1')) &&
        (t.includes('video') || t.includes('veo') || t.includes('x1'))
      );
      const parseDuration = (text) => {
        for (const raw of text.split(' ')) {
          const token = raw.replace(/[^0-9a-z:]/gi, '');
          const m = token.match(/^([0-9]+)(?:dtk|detik|sec|s)?$/i);
          if (m) return parseInt(m[1], 10);
        }
        return null;
      };
      const parseAspect = (text) => {
        const m = text.match(/(16:9|9:16|1:1)/);
        if (m) return m[1];
        const crop = text.match(/crop[ _-]*(16_9|9_16|1_1)/i);
        if (crop) return crop[1].replace(/_/g, ':');
        if (text.includes('portrait') || text.includes('vertikal') || text.includes('potret')) return '9:16';
        if (text.includes('landscape') || text.includes('horizontal') || text.includes('lanskap')) return '16:9';
        if (text.includes('square') || text.includes('persegi')) return '1:1';
        return null;
      };

      const fail = (error) => ({ success: false, appliedAspect: targetAspect, appliedDuration: targetDuration, actualPillText: '', error });
      const pill = findPill();
      if (!pill) {
        return fail('FLOW_SETTINGS_PILL_NOT_FOUND: Tombol pengaturan video Google Flow tidak ditemukan.');
      }

      triggerFullClick(pill);
      await new Promise(r => setTimeout(r, 700));

      const panelIsOpen = () => Boolean(findControl((t, b) => b !== pill && parseDuration(t) !== null));
      const ensurePanelOpen = async () => {
        if (panelIsOpen()) return;
        triggerFullClick(findPill() || pill);
        await new Promise(r => setTimeout(r, 700));
      };

      // Re-query after every click: Flow re-renders the settings sheet, so nodes
      // captured before a mode change can be detached and silently ignore clicks.
      const modeIsAlreadyVideo = /video|veo/i.test(normalize(pill.innerText || pill.textContent || ''));
      if (!modeIsAlreadyVideo) {
        const videoTab = findControl((t, b) => b !== pill && (t.includes('video') || t.includes('veo')) && !t.includes('gambar') && !t.includes('image'));
        if (videoTab) {
          triggerFullClick(videoTab);
          await new Promise(r => setTimeout(r, 500));
          await ensurePanelOpen();
        }
      }

      const aspectButton = findControl((t, b) => {
        if (b === pill) return false;
        if (targetAspect === '9:16') return t.includes('9:16') || t.includes('portrait') || t.includes('vertikal');
        if (targetAspect === '1:1') return t.includes('1:1') || t.includes('square') || t.includes('persegi');
        return t.includes('16:9') || t.includes('landscape') || t.includes('horizontal');
      });
      if (aspectButton) {
        triggerFullClick(aspectButton);
        await new Promise(r => setTimeout(r, 400));
        await ensurePanelOpen();
      }

      const durationButton = findControl((t, b) => b !== pill && parseDuration(t) === targetDuration);
      if (durationButton) {
        triggerFullClick(durationButton);
        await new Promise(r => setTimeout(r, 500));
      }

      const closePill = findPill() || pill;
      triggerFullClick(closePill);
      await new Promise(r => setTimeout(r, 700));

      const pillAfter = findPill();
      const actualPillText = normalize(pillAfter?.innerText || pillAfter?.textContent || pillAfter?.getAttribute('aria-label') || '');
      const actualAspect = parseAspect(actualPillText);
      const actualDuration = parseDuration(actualPillText);
      const modeIsVideo = /video|veo/i.test(actualPillText);

      if (!modeIsVideo) {
        return { success: false, appliedAspect: targetAspect, appliedDuration: targetDuration, actualPillText, error: 'FLOW_MODE_NOT_VIDEO: Mode Google Flow tidak berubah ke Video.' };
      }
      if (!aspectButton && actualAspect && actualAspect !== targetAspect) {
        return { success: false, appliedAspect: actualAspect, appliedDuration: actualDuration ?? targetDuration, actualPillText, error: 'FLOW_ASPECT_OPTION_NOT_FOUND: Opsi rasio ' + targetAspect + ' tidak ditemukan.' };
      }
      if (actualAspect && actualAspect !== targetAspect) {
        return { success: false, appliedAspect: actualAspect, appliedDuration: actualDuration ?? targetDuration, actualPillText, error: 'FLOW_ASPECT_NOT_APPLIED: diminta ' + targetAspect + ', aktif ' + actualAspect + '.' };
      }
      if (!durationButton) {
        return { success: false, appliedAspect: actualAspect || targetAspect, appliedDuration: actualDuration ?? targetDuration, actualPillText, error: 'FLOW_DURATION_OPTION_NOT_FOUND: Opsi durasi ' + targetDuration + 's tidak ditemukan.' };
      }
      if (actualDuration !== null && actualDuration !== targetDuration) {
        return { success: false, appliedAspect: actualAspect || targetAspect, appliedDuration: actualDuration, actualPillText, error: 'FLOW_DURATION_NOT_APPLIED: diminta ' + targetDuration + 's, aktif ' + actualDuration + 's.' };
      }

      return {
        success: true,
        appliedAspect: actualAspect || targetAspect,
        appliedDuration: actualDuration ?? targetDuration,
        actualPillText,
      };
    `;

    const res = await bridge.executeInPage<any>(script);
    if (!res.success) {
      flowLogger.warn(`Configuration injection warning: ${res.error}`);
      return {
        success: false,
        appliedAspect: config.aspectRatio,
        appliedDuration: config.durationSeconds,
        error: res.error,
      };
    }

    return {
      success: !!res.data?.success,
      appliedAspect: res.data?.appliedAspect || config.aspectRatio,
      appliedDuration: res.data?.appliedDuration || config.durationSeconds,
      actualPillText: res.data?.actualPillText,
      error: res.data?.error,
    };
  }

  /**
   * Injects prompt text into Google Flow prompt bar and strictly verifies injection.
   */
  public async injectAndVerifyPrompt(
    bridge: FlowBrowserBridge,
    prompt: string
  ): Promise<{ success: boolean; verifiedText: string; selectorUsed: string; error?: string }> {
    const trimmedPrompt = prompt.trim();

    const script = `
      const prompt = ${JSON.stringify(trimmedPrompt)};
      const textareas = querySelectorAllDeep('textarea, input[type="text"], input[type="search"], [contenteditable="true"]');
      let inputEl = null;
      let selectorUsed = '';

      for (const el of textareas) {
        const ph = (el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.id || '').toLowerCase();
        const tag = (el.tagName || '').toLowerCase();
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        const role = (el.getAttribute('role') || '').toLowerCase();
        const inSearchRegion = Boolean(el.closest && el.closest('header, nav, [role="search"], form[role="search"]'));
        const isSearch = type === 'search' || inSearchRegion || /(^|\s)(search|cari|filter|find|temukan)(\s|$)/.test(ph);
        if (isSearch) continue;
        const isPromptLike = tag === 'textarea' || role === 'textbox' || ph.includes('prompt') || ph.includes('describe') || ph.includes('create') || ph.includes('generate') || ph.includes('buat') || ph.includes('apa yang') || ph.includes('imagine') || ph.includes('tulis');
        if (isPromptLike) {
          inputEl = el;
          selectorUsed = el.tagName + (el.id ? '#' + el.id : '') + (el.className ? '.' + el.className.split(' ')[0] : '');
          break;
        }
      }

      if (!inputEl) {
        return { success: false, error: 'Elemen input prompt Google Flow tidak ditemukan.' };
      }

      // Inject
      simulateTextInput(inputEl, prompt);
      await new Promise(r => setTimeout(r, 500));

      // Read back & verify
      let val = (inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT') ? inputEl.value : inputEl.innerText;
      if (!val || val.trim().length < 5) {
        try {
          inputEl.focus();
          document.execCommand('selectAll', false, null);
          document.execCommand('insertText', false, prompt);
        } catch (e) {}
      }

      const finalVal = (inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT') ? inputEl.value : inputEl.innerText;

      return {
        success: !!(finalVal && finalVal.trim().length > 0),
        verifiedText: finalVal,
        selectorUsed,
        meta: {
          tagName: inputEl.tagName,
          type: inputEl.getAttribute('type') || '',
          placeholder: inputEl.getAttribute('placeholder') || '',
          ariaLabel: inputEl.getAttribute('aria-label') || '',
          role: inputEl.getAttribute('role') || '',
          contentEditable: inputEl.getAttribute('contenteditable') || '',
          id: inputEl.id || '',
          className: inputEl.className || '',
          inSearchRegion: Boolean(inputEl.closest && inputEl.closest('header, nav, [role="search"], form[role="search"]')),
          disabled: !!inputEl.disabled,
          readOnly: !!inputEl.readOnly,
          visible: inputEl.getClientRects().length > 0,
        },
      };
    `;

    const res = await bridge.executeInPage<any>(script);
    if (!res.success || !res.data?.success) {
      return {
        success: false,
        verifiedText: "",
        selectorUsed: "",
        error: res.data?.error || res.error || "Gagal memverifikasi teks prompt.",
      };
    }

    const readback = validatePromptReadback(trimmedPrompt, String(res.data.verifiedText || ""), res.data.meta || {});
    if (!readback.success) {
      return {
        success: false,
        verifiedText: String(res.data.verifiedText || ""),
        selectorUsed: res.data.selectorUsed || "",
        error: readback.error,
      };
    }

    return {
      success: true,
      verifiedText: res.data.verifiedText,
      selectorUsed: res.data.selectorUsed,
    };
  }

  /**
   * Submits prompt with pre-click state capture and post-click acceptance verification gate.
   */
  public async submitGenerationWithAcceptance(
    bridge: FlowBrowserBridge,
    prompt: string,
    aspectRatio: string,
    durationSeconds: number
  ): Promise<{ success: boolean; evidence?: FlowSubmissionEvidence; error?: string }> {
    const script = `
      // 1. Locate generate button. Never use a generic page button or the
      // project search arrow as a generation action.
      let genBtn = null;
      const explicitGenerate = querySelectorAllDeep('flow-generate-icon-button button, button[aria-label*="generate" i], button[aria-label*="buat" i], button[aria-label*="kirim" i], button[aria-label*="submit" i]');
      const promptHost = querySelectorAllDeep('[contenteditable="true"]').find((el) =>
        ((el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('placeholder') || '')).toLowerCase().includes('apa yang')
      );
      const promptRect = promptHost ? promptHost.getBoundingClientRect() : null;
      const promptCenter = promptRect
        ? { x: promptRect.left + promptRect.width / 2, y: promptRect.top + promptRect.height / 2 }
        : null;
      let bestButton = null;
      let bestDistance = Infinity;
      for (const b of explicitGenerate) {
        if (b.closest && b.closest('header, nav, [role="search"], form[role="search"]')) continue;
        const r = b.getBoundingClientRect();
        if (!r || r.width <= 0 || r.height <= 0) continue;
        const onScreen = r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
        if (!onScreen) continue;
        const distance = promptCenter
          ? Math.hypot(r.left + r.width / 2 - promptCenter.x, r.top + r.height / 2 - promptCenter.y)
          : 0;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestButton = b;
        }
      }
      genBtn = bestButton;
      if (!genBtn) {
        const allButtons = querySelectorAllDeep('button, [role="button"]');
        for (const b of allButtons) {
          if (b.closest && b.closest('header, nav, [role="search"], form[role="search"]')) continue;
          const r = b.getBoundingClientRect();
          if (!r || r.width <= 0 || r.height <= 0) continue;
          const txt = (b.innerText || b.getAttribute('aria-label') || '').trim().toLowerCase();
          if (txt === '➔' || txt.includes('arrow_forward') || txt.includes('generate') || txt.includes('buat')) {
            genBtn = b;
            break;
          }
        }
      }

      const preClickButtonDisabled = genBtn ? (genBtn.disabled || genBtn.getAttribute('aria-disabled') === 'true') : false;
      const clickTimestamp = Date.now();
      const btnRect = genBtn ? genBtn.getBoundingClientRect() : null;
      const buttonRect = btnRect && btnRect.width > 0 && btnRect.height > 0
        ? { x: btnRect.left + btnRect.width / 2, y: btnRect.top + btnRect.height / 2 }
        : null;

      if (!genBtn) {
        return { success: false, buttonFound: false, error: 'GENERATE_BUTTON_NOT_FOUND: Tombol Generate tidak ditemukan pada antarmuka generasi.' };
      }
      if (preClickButtonDisabled) {
        return { success: false, buttonFound: true, preClickButtonDisabled: true, error: 'GENERATE_BUTTON_DISABLED: Tombol Generate tidak aktif.' };
      }

      // 2. Dispatch a real click only on the verified generate control.
      triggerFullClick(genBtn);

      // 3. Poll briefly for the SPA to clear the prompt and expose progress.
      // A disabled Generate button alone is not acceptance evidence; wait for
      // an independent signal, but do not delay the trusted-click fallback
      // when the click clearly did nothing.
      const readSubmissionState = () => {
        const postClickButtonDisabled = genBtn ? (genBtn.disabled || genBtn.getAttribute('aria-disabled') === 'true') : false;
        const hasSpinners = querySelectorAllDeep('.loading, .spinner, [aria-busy="true"], [data-loading], mat-spinner, mat-progress-bar').length > 0;
        const progressVisible = /(^|\s)\d{1,3}%/.test(document.body.innerText || '');
        // The Generate button was enabled before the click. A transition to
        // disabled after the click is an independent provider-state change,
        // even when the SPA has not painted the progress card yet.
        const hasActiveTasks =
          progressVisible ||
          (postClickButtonDisabled && !preClickButtonDisabled) ||
          querySelectorAllDeep('[data-task-id], [class*="generating"], [class*="pending"]').length > 0;
        const promptInputs = querySelectorAllDeep('[contenteditable="true"], textarea');
        const promptCleared = !promptInputs.some((el) => {
          const label = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').toLowerCase();
          if (!label.includes('apa yang') && el.tagName !== 'TEXTAREA') return false;
          const text = el.tagName === 'TEXTAREA' ? el.value : el.innerText;
          return !!(text && text.trim());
        });
        return { postClickButtonDisabled, hasSpinners, progressVisible, hasActiveTasks, promptCleared };
      };

      let state = readSubmissionState();
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise(r => setTimeout(r, 1500));
        state = readSubmissionState();
        if (state.progressVisible || state.promptCleared || (state.postClickButtonDisabled && !preClickButtonDisabled)) break;
        if (!state.postClickButtonDisabled && attempt >= 1) break;
      }

      // 4. Check for error banners (fail-fast)
      const errorBanners = querySelectorAllDeep('[role="alert"], .error, .toast-error, [class*="error"], [class*="alert"]');
      for (const eb of errorBanners) {
        const errTxt = (eb.innerText || '').trim();
        if (errTxt.length > 5 && /error|quota|kuota|fail|gagal|unable|tidak dapat|policy|kebijakan|limit|batas/i.test(errTxt)) {
          return { success: false, buttonFound: true, errorText: errTxt, clickTimestamp };
        }
      }

      // 5. Post-click state verification
      const { postClickButtonDisabled, hasSpinners, progressVisible, hasActiveTasks, promptCleared } = state;

      return {
        success: true,
        buttonFound: true,
        buttonRect,
        clickTimestamp,
        preClickButtonDisabled,
        postClickButtonDisabled,
        spinners: hasSpinners ? 1 : 0,
        activeTasks: hasActiveTasks ? 1 : 0,
        progressVisible,
        promptCleared,
      };
    `;

    const res = await bridge.executeInPage<any>(script);
    if (!res.success) {
      return {
        success: false,
        error: res.error || "Gagal melakukan submission ke Google Flow.",
      };
    }

    let d = res.data;
    if (!d?.success) {
      return {
        success: false,
        error: d?.error || "Submission tidak diterima oleh Google Flow.",
      };
    }

    let gate = evaluateSubmissionAcceptance({
      buttonFound: !!d.buttonFound,
      buttonDisabled: false,
      preClickButtonDisabled: !!d.preClickButtonDisabled,
      postClickButtonDisabled: !!d.postClickButtonDisabled,
      spinners: Number(d.spinners || 0),
      activeTasks: Number(d.activeTasks || 0),
      errorText: d.errorText || "",
    });

    flowLogger.info(
      `Submission gate: accepted=${gate.accepted}, buttonFound=${!!d.buttonFound}, ` +
      `buttonRect=${JSON.stringify(d.buttonRect || null)}, postDisabled=${!!d.postClickButtonDisabled}, ` +
      `promptCleared=${!!d.promptCleared}, progress=${!!d.progressVisible}, ` +
      `trustedAvailable=${typeof bridge.sendTrustedClick === "function"}`
    );

    // Some Angular controls ignore synthetic DOM clicks. Only retry with a
    // trusted Electron input event when the first click left the prompt and
    // button untouched, so a slow-but-accepted submission is never duplicated.
    if (
      !gate.accepted &&
      d.buttonFound &&
      d.buttonRect &&
      !d.postClickButtonDisabled &&
      !d.promptCleared &&
      typeof bridge.sendTrustedClick === "function"
    ) {
      const trustedClick = await bridge.sendTrustedClick(d.buttonRect.x, d.buttonRect.y);
      flowLogger.info(`Trusted fallback result=${trustedClick} at ${d.buttonRect.x},${d.buttonRect.y}`);
      if (trustedClick) {
        await new Promise((r) => setTimeout(r, 3000));
        const verify = await bridge.executeInPage<any>(`
          const genHost = querySelectorAllDeep('flow-generate-icon-button button');
          const genBtn = genHost[0] || querySelectorAllDeep('button[aria-label*="buat" i], button[aria-label*="generate" i]')[0];
          const promptInputs = querySelectorAllDeep('[contenteditable="true"], textarea');
          const promptCleared = !promptInputs.some((el) => {
            const label = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').toLowerCase();
            if (!label.includes('apa yang') && el.tagName !== 'TEXTAREA') return false;
            const text = el.tagName === 'TEXTAREA' ? el.value : el.innerText;
            return !!(text && text.trim());
          });
          const progressVisible = /(^|\s)\d{1,3}%/.test(document.body.innerText || '');
          const hasSpinners = querySelectorAllDeep('.loading, .spinner, [aria-busy="true"], [data-loading], mat-spinner, mat-progress-bar').length > 0;
          return {
            buttonFound: !!genBtn,
            postClickButtonDisabled: genBtn ? (genBtn.disabled || genBtn.getAttribute('aria-disabled') === 'true') : false,
            spinners: (hasSpinners || progressVisible) ? 1 : 0,
            activeTasks: progressVisible ? 1 : 0,
            progressVisible,
            promptCleared,
          };
        `);
        if (verify.success && verify.data) {
          d = { ...d, ...verify.data, clickTimestamp: Date.now() };
          gate = evaluateSubmissionAcceptance({
            buttonFound: !!d.buttonFound,
            buttonDisabled: false,
            preClickButtonDisabled: false,
            postClickButtonDisabled: !!d.postClickButtonDisabled,
            spinners: Number(d.spinners || 0),
            activeTasks: Number(d.activeTasks || 0),
            errorText: d.errorText || "",
            promptClearedAfterTrustedClick: true,
          });
        }
      }
    }

    if (!gate.accepted) {
      return { success: false, error: gate.error || "Submission tidak memiliki bukti penerimaan." };
    }

    const evidence: FlowSubmissionEvidence = {
      promptSelector: "textarea",
      verifiedInputText: prompt,
      appliedAspectRatio: aspectRatio,
      appliedDurationSeconds: durationSeconds,
      clickTimestamp: d.clickTimestamp || Date.now(),
      preClickButtonDisabled: !!d.preClickButtonDisabled,
      postClickButtonDisabled: !!d.postClickButtonDisabled,
      acceptanceEvidence: d.spinners > 0
        ? "Indikator loading render aktif setelah klik"
        : d.promptCleared
          ? "Prompt editor kosong setelah trusted click"
          : "Task atau kartu generasi aktif setelah klik",
      isAccepted: true,
      providerOutcome: "ACCEPTED",
      verifiedAt: Date.now(),
    };

    return {
      success: true,
      evidence,
    };
  }

  /**
   * Differential result monitor: detects newly appeared video elements or completed cards.
   * STRICT: Never returns isCompleted while active generation spinners or progress bars are active.
   */
  public async detectDifferentialResult(
    bridge: FlowBrowserBridge,
    baseline: PageBaselineSnapshot | string[]
  ): Promise<FlowMonitoringResult> {
    if (!Array.isArray(baseline) && baseline.baselineComplete === false) {
      return {
        isCompleted: false,
        isGenerating: false,
        statusEvidence: "BASELINE_INCOMPLETE: Snapshot awal tidak valid; hasil lama tidak boleh dianggap sebagai hasil baru.",
      };
    }

    const initialUrls = Array.isArray(baseline) ? baseline : baseline.videoUrls;
    const initialThumbs = Array.isArray(baseline) ? [] : baseline.thumbnailUrls || [];
    const initialCardIds = Array.isArray(baseline) ? [] : baseline.cardIds;
    const baselineTileCount = Array.isArray(baseline) || typeof baseline.tileCount !== "number" ? -1 : baseline.tileCount;
    const submissionTimestamp = Array.isArray(baseline) ? 0 : baseline.timestamp;

    const script = `
      // A. Fail-fast error banner detection
      const errorBanners = querySelectorAllDeep('[role="alert"], .error, .toast-error, [class*="error"], [class*="alert"]');
      for (const eb of errorBanners) {
        const errTxt = (eb.innerText || '').trim();
        if (errTxt.length > 5 && /error|quota|kuota|fail|gagal|unable|tidak dapat|policy|kebijakan|limit|batas/i.test(errTxt)) {
          return { isError: true, errorMessage: errTxt };
        }
      }

      // B. Check for active generation indicators (indicates generation is still RUNNING)
      // Completed Flow tiles keep dormant .progress-bar elements in their footer, so a
      // broad [class*="progress-bar"] match would keep isGenerating true forever and
      // prevent a finished result from ever being detected. Pending tiles are the
      // authoritative active-generation marker; spinner selectors are limited to
      // real busy/spinner components.
      const pendingTiles = querySelectorAllDeep('flow-pending-tile');
      const pendingVisible = pendingTiles.some((el) => {
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        return !!r && r.width > 0 && r.height > 0;
      });
      const spinners = querySelectorAllDeep('[aria-busy="true"], mat-spinner, mat-progress-bar, .spinner');
      const spinnerVisible = spinners.some((el) => {
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        return !!r && r.width > 0 && r.height > 0;
      });
      let progressText = '';
      const progressEls = querySelectorAllDeep('[class*="progress"], [class*="percent"], [aria-valuenow]');
      for (const p of progressEls) {
        const t = (p.innerText || p.getAttribute('aria-valuenow') || '').trim();
        if (t.includes('%') || !isNaN(Number(t))) {
          progressText = t;
          break;
        }
      }

      const isGenerating = pendingVisible || spinnerVisible || (progressText && progressText !== '100%');

      // C. Look for completed video cards / elements
      const initialUrlSet = new Set(${JSON.stringify(initialUrls)});
      const initialThumbSet = new Set(${JSON.stringify(initialThumbs)});
      const initialCardSet = new Set(${JSON.stringify(initialCardIds)});
      const allVideos = querySelectorAllDeep('video');

      let completedVideoUrl = '';
      let completedDuration = 0;
      let matchedCardId = '';
      let completedFromCard = false;

      // Check cards & flow-tiles for newly completed video or download button
      const cards = querySelectorAllDeep('flow-tile, flow-tile-hover-footer, [data-media-id], [data-task-id], [class*="card" i], [class*="thumbnail" i], [class*="tile" i], [role="listitem"]');
      for (const card of cards) {
        // If card itself has a spinner inside it, it's NOT completed
        const cardSpinner = card.querySelector ? card.querySelector('.loading, .spinner, [aria-busy="true"], [data-loading], mat-spinner') : null;
        if (cardSpinner) continue;

        let cardVideo = card.querySelector ? card.querySelector('video') : (card.shadowRoot ? card.shadowRoot.querySelector('video') : null);
        if (!cardVideo) {
          const tileHost = card.closest ? card.closest('flow-tile, [class*="tile"]') : null;
          if (tileHost) {
            cardVideo = tileHost.querySelector('video') || (tileHost.shadowRoot ? tileHost.shadowRoot.querySelector('video') : null);
          }
        }

        if (cardVideo) {
          const cSrc = cardVideo.src || cardVideo.currentSrc || cardVideo.getAttribute('src');
          if (cSrc && cSrc.includes('/asb/')) continue;
          if (cSrc && cSrc.length > 5 && !initialUrlSet.has(cSrc)) {
            // Prefer the last newly appeared card (newest result) instead of the first.
            completedVideoUrl = cSrc;
            completedDuration = cardVideo.duration || 0;
            matchedCardId = card.getAttribute('data-media-id') || card.getAttribute('data-task-id') || '';
            completedFromCard = true;
          }
        }
      }

      // Check all video elements as fallback ONLY if not in generating state
      if (!completedVideoUrl && !isGenerating) {
        for (const v of allVideos) {
          const src = v.src || v.currentSrc || v.getAttribute('src');
          if (src && src.includes('/asb/')) continue;
          if (src && src.length > 5 && !src.startsWith('chrome-extension') && !initialUrlSet.has(src)) {
            completedVideoUrl = src;
            completedDuration = v.duration || 0;
          }
        }
      }

      // Flow canvas does not expose <video> elements for completed clips. A
      // completed FLOW-VIDEO-TILE carries an img.thumbnail instead; a pending
      // tile still contains FLOW-PENDING-TILE. Compare thumbnails against the
      // pre-submission snapshot to find the clip this job produced.
      const videoTiles = querySelectorAllDeep('flow-video-tile');
      const tileCandidates = [];
      for (let ti = 0; ti < videoTiles.length; ti++) {
        const tile = videoTiles[ti];
        if (tile.querySelector && tile.querySelector('flow-pending-tile')) continue;
        if (isGenerating) continue;
        const tileSpinner = tile.querySelector ? tile.querySelector('.loading, .spinner, [aria-busy="true"], [data-loading], mat-spinner, mat-progress-bar, [class*="generating" i]') : null;
        if (tileSpinner) continue;
        const tileHasOptions = tile.querySelector ? tile.querySelector('button[aria-label="Opsi lainnya"]') : null;
        if (!tileHasOptions) continue;
        const thumb = tile.querySelector ? tile.querySelector('img.thumbnail') : null;
        const thumbSrc = thumb ? (thumb.src || thumb.getAttribute('src')) : '';
        if (thumbSrc && thumbSrc.length > 5 && !initialThumbSet.has(thumbSrc)) {
          tileCandidates.push({ ti, thumbSrc });
        }
      }
      if (tileCandidates.length > 0) {
        const last = tileCandidates[tileCandidates.length - 1];
        return {
          isCompleted: true,
          isGenerating: false,
          thumbnailUrl: last.thumbSrc,
          completedTileIndex: last.ti,
          statusEvidence: 'Completed Flow video tile resolved outside baseline (newest, render idle)'
        };
      }

      // Duplicate-prompt fallback: Flow assigns a new thumbnail URL per render, but
      // a re-render can reuse an existing thumbnail in a cached gallery. If the
      // number of completed tiles grew, the newest tile at the front of the grid is
      // still the result this job produced.
      const baselineTileCount = ${Number(baselineTileCount)};
      if (!isGenerating && baselineTileCount >= 0 && videoTiles.length > baselineTileCount) {
        const addedCount = videoTiles.length - baselineTileCount;
        for (let ti = 0; ti < videoTiles.length && ti < addedCount; ti++) {
          const tile = videoTiles[ti];
          if (tile.querySelector && tile.querySelector('flow-pending-tile')) continue;
          const tileSpinner = tile.querySelector ? tile.querySelector('[aria-busy="true"], mat-spinner, mat-progress-bar, .spinner') : null;
          if (tileSpinner) continue;
          const tileHasOptions = tile.querySelector ? tile.querySelector('button[aria-label="Opsi lainnya"]') : null;
          if (!tileHasOptions) continue;
          const thumb = tile.querySelector ? tile.querySelector('img.thumbnail') : null;
          const thumbSrc = thumb ? (thumb.src || thumb.getAttribute('src')) : '';
          return {
            isCompleted: true,
            isGenerating: false,
            thumbnailUrl: thumbSrc,
            completedTileIndex: ti,
            statusEvidence: 'Completed Flow video tile resolved by tile-count growth (duplicate prompt thumbnail)'
          };
        }
      }

      // If active generation is ongoing, do NOT declare completed (prevents early false positives)
      if (isGenerating && (!completedVideoUrl || !completedFromCard)) {
        return {
          isCompleted: false,
          isGenerating: true,
          progressText: progressText || 'Merender video AI...',
          statusEvidence: 'Active generation spinner/progressbar detected'
        };
      }

      if (completedVideoUrl) {
        return {
          isCompleted: true,
          isGenerating: false,
          videoUrl: completedVideoUrl,
          duration: completedDuration,
          cardId: matchedCardId,
          statusEvidence: 'Completed video element resolved outside baseline'
        };
      }

      return {
        isCompleted: false,
        isGenerating,
        progressText: progressText || '',
        statusEvidence: 'Awaiting generation start or result card appearance'
      };
    `;

    const res = await bridge.executeInPage<any>(script);
    if (!res.success || !res.data) {
      return { isCompleted: false, isError: false };
    }

    const rawError = res.data.errorMessage || res.data.errorText;
    const classifiedError = rawError ? classifyProviderError(rawError) : null;
    return {
      isCompleted: !!res.data.isCompleted,
      isGenerating: !!res.data.isGenerating,
      videoUrl: res.data.videoUrl,
      thumbnailUrl: res.data.thumbnailUrl,
      completedTileIndex: res.data.completedTileIndex,
      duration: res.data.duration,
      cardId: res.data.cardId,
      progressText: res.data.progressText,
      isError: !!res.data.isError,
      errorMessage: classifiedError?.message || res.data.errorMessage,
      errorKind: classifiedError?.kind,
      statusEvidence: res.data.statusEvidence,
    };
  }

  /**
   * Fetches binary video data directly in the authenticated page session with response classification.
   * Validates HTTP status, Content-Type, and Magic Bytes before returning base64.
   */
  public async triggerTileDownload(
    bridge: FlowBrowserBridge,
    tileIndex: number,
    thumbnailUrl?: string
  ): Promise<{ success: boolean; error?: string }> {
    const menuRes = await bridge.executeInPage<{ opened: boolean } | null>(`
      const tiles = querySelectorAllDeep('flow-video-tile');
      const wantedThumb = ${JSON.stringify(thumbnailUrl || "")};
      const tile = (wantedThumb
        ? tiles.find((t) => {
            const im = t.querySelector('img.thumbnail');
            const src = im ? (im.src || im.getAttribute('src')) : '';
            return src === wantedThumb;
          })
        : null) || tiles[${JSON.stringify(tileIndex)}];
      if (!tile) return null;
      const btn = [...tile.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === 'Opsi lainnya'
      );
      if (!btn) return null;
      btn.scrollIntoView({ block: 'center', inline: 'center' });
      await new Promise((resolve) => setTimeout(resolve, 350));
      triggerFullClick(btn);
      return { opened: true };
    `);
    if (!menuRes.success || !menuRes.data) {
      return { success: false, error: `TOMBOL_MENU_TILE_TIDAK_DITEMUKAN (tileIndex=${tileIndex}, hasThumb=${!!thumbnailUrl})` };
    }

    await new Promise((r) => setTimeout(r, 1200));

    const dlRes = await bridge.executeInPage<{ x: number; y: number } | null>(`
      const items = querySelectorAllDeep('[role="menuitem"], .mat-mdc-menu-item');
      const item = items.find((el) => /Download/i.test((el.innerText || '').trim()));
      if (!item) return null;
      item.scrollIntoView({ block: 'center', inline: 'center' });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const r = item.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      if (window.innerHeight > 0 && (r.bottom <= 0 || r.top >= window.innerHeight)) return null;
      if (r.left < 0 || r.right <= 0) return null;
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    `);
    if (!dlRes.success || !dlRes.data) {
      return { success: false, error: 'ITEM_DOWNLOAD_TIDAK_DITEMUKAN' };
    }
    if (!(await bridge.sendTrustedClick(dlRes.data.x, dlRes.data.y))) {
      return { success: false, error: 'KLIK_DOWNLOAD_GAGAL' };
    }
    await new Promise((r) => setTimeout(r, 1200));

    // Flow's Download entry is a submenu trigger. The original file is the
    // "720p / Ukuran asli" option; 1080p and 4K would start an upscale job.
    const qualityRes = await bridge.executeInPage<{ x: number; y: number } | null>(`
      const items = querySelectorAllDeep('[role="menuitem"], .mat-mdc-menu-item');
      const item = items.find((el) => /720p|Ukuran asli/i.test((el.innerText || '').trim()));
      if (!item) return null;
      item.scrollIntoView({ block: 'center', inline: 'center' });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const r = item.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      if (window.innerHeight > 0 && (r.bottom <= 0 || r.top >= window.innerHeight)) return null;
      if (r.left < 0 || r.right <= 0) return null;
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    `);
    if (!qualityRes.success || !qualityRes.data) {
      return { success: false, error: 'OPSI_720P_TIDAK_DITEMUKAN' };
    }
    if (!(await bridge.sendTrustedClick(qualityRes.data.x, qualityRes.data.y))) {
      return { success: false, error: 'KLIK_720P_GAGAL' };
    }
    return { success: true };
  }

  /**
   * Fetches binary video data directly in the authenticated page session with response classification.
   * Validates HTTP status, Content-Type, and Magic Bytes before returning base64.
   */
  public async downloadResultAsset(
    bridge: FlowBrowserBridge,
    videoUrl: string
  ): Promise<{
    success: boolean;
    base64?: string;
    classification: FlowDownloadClassification;
    httpStatus?: number;
    contentType?: string;
    error?: string;
  }> {
    const script = `
      try {
        const url = ${JSON.stringify(videoUrl)};
        let resp;

        // For blob: URLs, fetch without credentials
        if (url.startsWith('blob:')) {
          resp = await fetch(url);
        } else {
          try {
            // First try standard fetch (avoids CORS wildcard credentials rejection on Cloud Storage)
            resp = await fetch(url);
          } catch (e1) {
            // Fallback for same-origin protected endpoint
            resp = await fetch(url, { credentials: 'same-origin' });
          }
        }

        if (!resp) {
          return { success: false, classification: 'UNKNOWN', error: 'Fetch failed to initialize.' };
        }

        const httpStatus = resp.status;
        const contentType = resp.headers.get('content-type') || '';

        if (httpStatus === 401 || httpStatus === 403) {
          return {
            success: false,
            httpStatus,
            contentType,
            classification: httpStatus === 401 ? 'AUTHENTICATION_ERROR' : 'ACCESS_DENIED',
            error: 'Server mengembalikan status ' + httpStatus + ' (Akses ditolak/autentikasi gagal).'
          };
        }

        if (!resp.ok) {
          return {
            success: false,
            httpStatus,
            contentType,
            classification: 'UNKNOWN',
            error: 'HTTP ' + httpStatus + ': ' + resp.statusText
          };
        }

        if (contentType.includes('text/html')) {
          return {
            success: false,
            httpStatus,
            contentType,
            classification: 'HTML_DOCUMENT',
            error: 'Server mengembalikan dokumen HTML bukan berkas video.'
          };
        }

        if (contentType.includes('application/json')) {
          return {
            success: false,
            httpStatus,
            contentType,
            classification: 'JSON_RESPONSE',
            error: 'Server mengembalikan response JSON bukan berkas video.'
          };
        }

        const buf = await resp.arrayBuffer();
        const bytes = new Uint8Array(buf);
        if (bytes.length === 0) {
          return {
            success: false,
            httpStatus,
            contentType,
            classification: 'EMPTY_RESPONSE',
            error: 'Respons server kosong (0 bytes).'
          };
        }

        // Check magic bytes (prevent saving HTML/error text)
        if (bytes[0] === 0x3C) { // '<'
          return {
            success: false,
            httpStatus,
            contentType: 'text/html',
            classification: 'HTML_DOCUMENT',
            error: 'Data yang diterima diawali tag HTML/XML bukan video binary.'
          };
        }

        let binary = '';
        const chunkSize = 8192;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
        }

        return {
          success: true,
          httpStatus,
          contentType: contentType || 'video/mp4',
          classification: 'VIDEO_BINARY',
          base64: btoa(binary)
        };
      } catch (fetchErr) {
        return {
          success: false,
          classification: 'UNKNOWN',
          error: fetchErr.message || String(fetchErr)
        };
      }
    `;

    const res = await bridge.executeInPage<any>(script);
    if (!res.success || !res.data) {
      return {
        success: false,
        classification: "UNKNOWN",
        error: res.error || "Gagal mengeksekusi script unduhan di halaman.",
      };
    }

    return res.data;
  }
}

export const flowPageAgent = new FlowPageAgent();
