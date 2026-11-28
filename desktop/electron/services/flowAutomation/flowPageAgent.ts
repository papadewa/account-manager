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
import { resolveOmniFlashModel } from "../../../../shared/omniFlash.js";
import {
  evaluateSubmissionAcceptance,
  validatePromptReadback,
  classifyProviderError,
} from "./flowControlPolicy.js";
import { resolveFlowDuration } from "./flowConfig.js";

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

export interface ChipState {
  chips: number;
  images: string[];
}

/**
 * What the prompt column actually received for a requested reference image.
 * Recorded on the job so a finished render can be audited without replaying a
 * paid generation.
 */
export interface ReferenceAttachmentEvidence {
  fileName?: string;
  method?: string;
  chipCountBefore: number;
  chipCountAfter: number;
  /** Image URL Flow rendered inside the prompt-bar chip. */
  chipImageSrc?: string;
  /** False when the chip is still an upload placeholder. */
  thumbnailConfirmed: boolean;
  clearedChips?: number;
  verifiedAt: number;
  warning?: string;
}

export interface ReferenceAttachmentOptions {
  /** A second reference must be added next to the existing chip, not replace it. */
  preserveExistingChips?: boolean;
  chipTimeoutMs?: number;
  thumbnailTimeoutMs?: number;
  /**
   * How long a native drop may take before Flow creates the prompt chip. Flow
   * uploads and processes the dropped file in the background, so the chip for
   * an accepted drop can appear well after the drop event returns.
   */
  dropChipTimeoutMs?: number;
}

const DEFAULT_CHIP_TIMEOUT_MS = 6000;
const DEFAULT_THUMBNAIL_TIMEOUT_MS = 12000;
/** Flow's background processing of a dropped reference can take tens of seconds. */
const DEFAULT_DROP_CHIP_TIMEOUT_MS = 45000;

const CHIP_STATE_SCRIPT = `
  return {
    chips: querySelectorAllDeep('flow-ingredient-chip').length,
    // blob:/data: URLs count too: Flow assigns the placeholder image before the
    // uploaded asset URL is available.
    images: querySelectorAllDeep('flow-ingredient-chip img')
      .map((img) => String(img.src || ''))
      .filter((src) => src.length > 5),
  };
`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readChipState(bridge: FlowBrowserBridge): Promise<ChipState> {
  const res = await bridge.executeInPage<ChipState>(CHIP_STATE_SCRIPT);
  if (!res.success || !res.data) return { chips: 0, images: [] };
  return {
    chips: Number(res.data.chips) || 0,
    images: Array.isArray(res.data.images) ? res.data.images : [],
  };
}

/**
 * Waits for the prompt bar to gain a chip (or a chip image) that was not there
 * before the attempt. A leftover chip from a previous shot never satisfies it.
 */
async function waitForNewChip(
  bridge: FlowBrowserBridge,
  chipsBefore: number,
  imagesBefore: Set<string>,
  timeoutMs: number
): Promise<{ confirmed: boolean; chipState: ChipState; newImage?: string }> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let chipState: ChipState = { chips: chipsBefore, images: Array.from(imagesBefore) };
  do {
    await sleep(500);
    chipState = await readChipState(bridge);
    const newImage = chipState.images.find((src) => !imagesBefore.has(src));
    if (newImage) return { confirmed: true, chipState, newImage };
    if (chipState.chips > chipsBefore) return { confirmed: true, chipState };
  } while (Date.now() < deadline);
  return { confirmed: false, chipState };
}

/**
 * A chip can appear while Flow is still processing the upload and only carries
 * a placeholder image. Poll until the chip shows an image that was not present
 * before this attempt so the receipt distinguishes "attached" from "Flow
 * actually rendered the reference".
 */
async function waitForChipThumbnail(
  bridge: FlowBrowserBridge,
  imagesBefore: Set<string>,
  timeoutMs: number
): Promise<{ chipState: ChipState; newImage?: string }> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let chipState = await readChipState(bridge);
  let newImage = chipState.images.find((src) => !imagesBefore.has(src));
  while (!newImage && Date.now() < deadline) {
    await sleep(500);
    chipState = await readChipState(bridge);
    newImage = chipState.images.find((src) => !imagesBefore.has(src));
  }
  return { chipState, newImage };
}

/**
 * Removes reference chips left in the prompt column by a previous shot.
 *
 * The native drag-and-drop attach path never touched existing chips, so the
 * first reference of shot N silently rendered together with shot N-1's
 * character image. Clearing keeps the submitted references equal to the
 * references the canvas actually wired to this shot.
 */
async function clearPromptChips(bridge: FlowBrowserBridge): Promise<number> {
  let cleared = 0;
  for (let pass = 0; pass < 12; pass += 1) {
    const res = await bridge.executeInPage<{ clicked: boolean }>(`
      const chips = querySelectorAllDeep('flow-ingredient-chip');
      if (chips.length === 0) return { clicked: false };
      const removable = chips.find((chip) => {
        const icon = chip.querySelector('.hover-icon-overlay mat-icon');
        return icon && /cancel|close|delete|hapus/i.test(String(icon.textContent || ''));
      });
      if (!removable) return { clicked: false };
      const remove = removable.querySelector('.hover-icon-overlay');
      remove.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      remove.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      triggerFullClick(remove);
      return { clicked: true };
    `);
    if (!res.success || !res.data?.clicked) break;
    cleared += 1;
    await sleep(450);
    const state = await readChipState(bridge);
    if (state.chips === 0) break;
  }
  return cleared;
}

function buildReferenceEvidence(params: {
  method: string;
  fileName?: string;
  chipsBefore: number;
  chipState: ChipState;
  newImage?: string;
  clearedChips?: number;
  chipConfirmed: boolean;
}): ReferenceAttachmentEvidence {
  const thumbnailConfirmed = Boolean(params.newImage);
  const warning = !params.chipConfirmed
    ? "REFERENCE_CHIP_MISSING: chip gambar referensi tidak muncul di kotak prompt Google Flow."
    : thumbnailConfirmed
      ? undefined
      : "REFERENCE_THUMBNAIL_UNCONFIRMED: chip referensi muncul tetapi Google Flow belum merender gambarnya.";
  return {
    fileName: params.fileName,
    method: params.method,
    chipCountBefore: params.chipsBefore,
    chipCountAfter: params.chipState.chips,
    chipImageSrc: params.newImage,
    thumbnailConfirmed,
    clearedChips: params.clearedChips,
    verifiedAt: Date.now(),
    warning,
  };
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
  /**
   * Applies video generation configurations (aspect ratio, duration, mode).
   *
   * The canvas is the source of truth: the aspect the user picked and the
   * duration on the shot node must be the values Google Flow submits with.
   * Flow re-renders its settings sheet on every click, so options are
   * re-queried each time and the result is verified against BOTH the panel
   * selection state and the live settings pill. An option that could not be
   * found or confirmed is reported as a failure instead of being assumed.
   */
  public async applyConfiguration(
    bridge: FlowBrowserBridge,
    config: FlowGenerationConfig
  ): Promise<{
    success: boolean;
    appliedAspect: string;
    appliedModel?: string;
    appliedDuration: number;
    actualPillText?: string;
    availableDurations?: number[];
    requestedDuration?: number;
    error?: string;
  }> {
    const script = `
      const targetAspect = ${JSON.stringify(config.aspectRatio)};
      const requestedDuration = ${Number(config.durationSeconds || 8)};
      // Used only when the settings sheet renders no duration options at all.
      // Resolved here because this script runs inside the provider page.
      const fallbackDuration = ${resolveFlowDuration(config.durationSeconds)};
      const targetModel = ${JSON.stringify(config.videoModel || "")};
      const targetModelVersion = ${JSON.stringify(resolveOmniFlashModel(config.videoModel).version)};

      const normalize = (value) => (value || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const isVisible = (el) => {
        const r = el.getBoundingClientRect();
        // Material button toggles can report width 0 while still having a
        // clickable height. Reject only elements with no box at all.
        return (r.width > 0 || r.height > 0) && el.getClientRects().length > 0;
      };
      const controls = () => querySelectorAllDeep('button, [role="button"], [role="tab"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="menuitem"], [role="radio"], [role="option"]');
      const inChrome = (el) => Boolean(el.closest && el.closest('header, nav, [role="search"], form[role="search"]'));
      const labelOf = (el) => normalize(
        (el.innerText || el.textContent || '') + ' ' +
        (el.getAttribute('aria-label') || '') + ' ' +
        (el.getAttribute('data-value') || '') + ' ' +
        (el.getAttribute('value') || '')
      );
      const isSelected = (el) => {
        if (!el) return false;
        const aria = (el.getAttribute('aria-checked') || el.getAttribute('aria-selected') || el.getAttribute('aria-pressed') || '').toLowerCase();
        if (aria === 'true') return true;
        const cls = String(el.className || '');
        return /(^|[\\s_-])(selected|checked|is-selected)([\\s_-]|$)/i.test(cls);
      };
      const durationOf = (text) => {
        const m = String(text || '').match(/(\\d{1,2})\\s*(?:dtk|detik|sec|secs|second|seconds|s)(?![a-z0-9])/i);
        return m ? parseInt(m[1], 10) : null;
      };
      const parseAspect = (text) => {
        const value = String(text || '').toLowerCase();
        const m = value.match(/(16:9|9:16|1:1)/);
        if (m) return m[1];
        const crop = value.match(/crop[ _-]*(16_9|9_16|1_1)/i);
        if (crop) return crop[1].replace(/_/g, ':');
        if (value.includes('portrait') || value.includes('vertikal') || value.includes('potret')) return '9:16';
        if (value.includes('landscape') || value.includes('horizontal') || value.includes('lanskap')) return '16:9';
        if (value.includes('square') || value.includes('persegi')) return '1:1';
        return null;
      };

      // The settings pill carries the model plus (usually) duration/aspect. It
      // is the only control whose text is what Flow actually submits with.
      const findPill = () => {
        let best = null;
        let bestScore = -1;
        for (const b of controls()) {
          if (!isVisible(b) || inChrome(b)) continue;
          const label = labelOf(b);
          const aria = normalize(b.getAttribute('aria-label') || '');
          const looksLikeSettings =
            /(dtk|detik|sec\\b|\\bs\\b|16:9|9:16|1:1|crop_|x1|x2)/.test(label) ||
            /setting|pengaturan|video|veo/.test(aria);
          const looksLikeModel =
            /veo|video|image|gambar|nano|banana|gemini|fast|quality|x1|x2/.test(label) ||
            /veo|video/.test(aria);
          if (!looksLikeSettings || !looksLikeModel) continue;
          let score = 0;
          if (/setting|pengaturan/i.test(aria)) score += 10;
          if (/veo|video/i.test(aria)) score += 6;
          if (/16:9|9:16|1:1|dtk|detik|sec/.test(label)) score += 3;
          if (score > bestScore) {
            bestScore = score;
            best = b;
          }
        }
        return best;
      };

      const fail = (error) => ({
        success: false,
        appliedAspect: targetAspect,
        appliedDuration: requestedDuration,
        requestedDuration,
        actualPillText: '',
        error,
      });

      const pill = findPill();
      if (!pill) {
        return fail('FLOW_SETTINGS_PILL_NOT_FOUND: Tombol pengaturan video Google Flow tidak ditemukan.');
      }

      const durationOptions = () => {
        const values = [];
        for (const el of controls()) {
          if (!isVisible(el) || el === pill || (el.contains && el.contains(pill))) continue;
          const value = durationOf(labelOf(el));
          if (value && value >= 2 && value <= 30) values.push(value);
        }
        return Array.from(new Set(values)).sort((a, b) => a - b);
      };
      const isPanelOpen = () => durationOptions().length > 0;
      const togglePanel = async () => {
        triggerFullClick(findPill() || pill);
        await new Promise(r => setTimeout(r, 700));
      };
      const ensurePanelOpen = async () => {
        if (isPanelOpen()) return true;
        await togglePanel();
        if (isPanelOpen()) return true;
        // Flow animates the sheet; wait one more frame before treating it as closed.
        await new Promise(r => setTimeout(r, 400));
        return isPanelOpen();
      };

      // Open the sheet exactly once. It used to be opened twice (openPanel then
      // ensurePanelOpen), so the toggle closed it again and every option query
      // afterwards came back empty.
      await ensurePanelOpen();

      // The model is chosen before the duration menu is read: Omni 1.1 exposes
      // only 4/6/8/10s while 1.2 exposes every second from 3s to 15s.
      const modelPattern = (version) => new RegExp('(^|[^0-9])' + version.replace('.', '[._ ]?') + '([^0-9]|$)');
      const targetVersionRe = targetModel ? modelPattern(targetModelVersion) : null;
      const otherVersionRe = targetModel ? modelPattern(targetModelVersion === '1.1' ? '1.2' : '1.1') : null;
      const modelOptionMatches = (labelText) => {
        if (!targetVersionRe) return false;
        const label = String(labelText || '').toLowerCase();
        if (!/omni|flash|veo/.test(label)) return false;
        if (otherVersionRe && otherVersionRe.test(label)) return false;
        return targetVersionRe.test(label);
      };
      const findModelOption = () => {
        if (!targetVersionRe) return null;
        for (const b of controls()) {
          if (!isVisible(b) || b === pill || (b.contains && b.contains(pill))) continue;
          if (modelOptionMatches(labelOf(b))) return b;
        }
        return null;
      };
      let modelSelected = !targetModel;
      let modelEvidence = targetModel ? '' : 'not-requested';
      if (targetModel) {
        let option = findModelOption();
        if (option && isSelected(option)) {
          modelSelected = true;
          modelEvidence = 'panel-selected';
        }
        if (!option) {
          // The sheet shows the active model as a row that expands into the menu.
          let trigger = null;
          for (const b of controls()) {
            if (!isVisible(b) || b === pill || (b.contains && b.contains(pill))) continue;
            const label = labelOf(b);
            if (/omni|veo|model/.test(label) && !durationOf(label)) {
              trigger = b;
              break;
            }
          }
          if (trigger) {
            triggerFullClick(trigger);
            await new Promise(r => setTimeout(r, 600));
            option = findModelOption();
          }
        }
        if (!option) {
          return {
            success: false,
            appliedAspect: targetAspect,
            appliedModel: targetModel,
            appliedDuration: requestedDuration,
            requestedDuration,
            actualPillText: labelOf(findPill() || pill),
            availableDurations: durationOptions(),
            error: 'FLOW_MODEL_OPTION_NOT_FOUND: opsi model ' + targetModel + ' tidak ada di panel Google Flow.',
          };
        }
        if (!modelSelected) {
          triggerFullClick(option);
          await new Promise(r => setTimeout(r, 700));
          const checkedImmediately = isSelected(option);
          await ensurePanelOpen();
          // After a pick, Flow closes the menu and the model row shows the
          // active revision. Either the option itself or that row is evidence.
          let modelRowText = '';
          for (const b of controls()) {
            if (!isVisible(b) || b === pill || (b.contains && b.contains(pill))) continue;
            const label = labelOf(b);
            if (/omni|veo|flash/.test(label) && !durationOf(label)) {
              modelRowText = label;
              break;
            }
          }
          modelSelected =
            checkedImmediately ||
            modelOptionMatches(modelRowText) ||
            modelOptionMatches(labelOf(findPill() || pill));
          modelEvidence = modelSelected ? 'panel-selected' : 'unverified';
        }
      }

      // Flow exposes a discrete list of durations; pick the smallest option
      // that still covers the shot instead of assuming the provider default.
      const availableDurations = durationOptions();
      const supported = availableDurations.length ? availableDurations : [fallbackDuration];
      const targetDuration = supported.find((value) => value >= requestedDuration) ?? supported[supported.length - 1];

      // Flow does not always repeat the mode inside the pill label (it can read
      // "16:9 · 8s" while the Veo/video tab is active). A settings sheet that
      // lists second-based durations is itself proof of video mode: image
      // generation has no duration in seconds.
      const modeIsAlreadyVideo = /video|veo/i.test(labelOf(pill)) || durationOptions().length > 0;
      if (!modeIsAlreadyVideo) {
        let videoTab = null;
        for (const b of controls()) {
          if (!isVisible(b) || b === pill) continue;
          const t = labelOf(b);
          if ((t.includes('video') || t.includes('veo')) && !t.includes('gambar') && !t.includes('image')) {
            videoTab = b;
            break;
          }
        }
        if (videoTab) {
          triggerFullClick(videoTab);
          await new Promise(r => setTimeout(r, 500));
          await ensurePanelOpen();
        }
      }

      const aspectMatcher = (t) => targetAspect === '9:16'
        ? (t.includes('9:16') || t.includes('9_16') || t.includes('portrait') || t.includes('vertikal'))
        : targetAspect === '1:1'
          ? (t.includes('1:1') || t.includes('1_1') || t.includes('square') || t.includes('persegi'))
          : (t.includes('16:9') || t.includes('16_9') || t.includes('landscape') || t.includes('horizontal'));
      let aspectButton = null;
      for (let attempt = 0; attempt < 3 && !aspectButton; attempt += 1) {
        if (!isPanelOpen()) await ensurePanelOpen();
        for (const b of controls()) {
          if (!isVisible(b) || b === pill || (b.contains && b.contains(pill))) continue;
          if (aspectMatcher(labelOf(b))) {
            aspectButton = b;
            break;
          }
        }
        if (!aspectButton) await new Promise(r => setTimeout(r, 400));
      }
      let panelAspectSelected = false;
      if (aspectButton) {
        triggerFullClick(aspectButton);
        await new Promise(r => setTimeout(r, 400));
        panelAspectSelected = isSelected(aspectButton);
        await ensurePanelOpen();
      }

      let durationButton = null;
      for (const b of controls()) {
        if (!isVisible(b) || b === pill || (b.contains && b.contains(pill))) continue;
        if (durationOf(labelOf(b)) === targetDuration) {
          durationButton = b;
          break;
        }
      }
      let panelDurationSelected = false;
      if (durationButton) {
        triggerFullClick(durationButton);
        await new Promise(r => setTimeout(r, 500));
        panelDurationSelected = isSelected(durationButton);
      }

      // Close the sheet only when it is actually still open, then read the
      // live pill text: that is the configuration Flow will submit with, so
      // verification never relies on the click alone.
      if (durationOptions().length > 0) {
        triggerFullClick(findPill() || pill);
        await new Promise(r => setTimeout(r, 700));
      }

      const pillAfter = findPill() || pill;
      const actualPillText = labelOf(pillAfter);
      const actualAspect = parseAspect(actualPillText);
      const pillDuration = durationOf(actualPillText);
      const actualDuration = pillDuration ?? (panelDurationSelected ? targetDuration : null);

      const videoModeConfirmed = /video|veo/i.test(actualPillText) || availableDurations.length > 0;
      if (!videoModeConfirmed) {
        return {
          success: false,
          appliedAspect: actualAspect || targetAspect,
          appliedDuration: actualDuration ?? targetDuration,
          requestedDuration,
          actualPillText,
          availableDurations,
          error: 'FLOW_MODE_NOT_VIDEO: Mode Google Flow tidak berubah ke Video. pill="' + actualPillText + '" durations=[' + availableDurations.join(',') + ']',
        };
      }
      if (targetModel && !modelSelected) {
        return {
          success: false,
          appliedAspect: actualAspect || targetAspect,
          appliedModel: targetModel,
          appliedDuration: actualDuration ?? targetDuration,
          requestedDuration,
          actualPillText,
          availableDurations,
          error: 'FLOW_MODEL_UNVERIFIED: model ' + targetModel + ' tidak dapat diverifikasi (bukti: ' + modelEvidence + ').',
        };
      }
      if (!aspectButton) {
        return {
          success: false,
          appliedAspect: actualAspect || targetAspect,
          appliedDuration: actualDuration ?? targetDuration,
          requestedDuration,
          actualPillText,
          availableDurations,
          error: 'FLOW_ASPECT_OPTION_NOT_FOUND: Opsi rasio ' + targetAspect + ' tidak ditemukan di panel Google Flow.',
        };
      }
      if (actualAspect && actualAspect !== targetAspect) {
        return {
          success: false,
          appliedAspect: actualAspect,
          appliedDuration: actualDuration ?? targetDuration,
          requestedDuration,
          actualPillText,
          availableDurations,
          error: 'FLOW_ASPECT_NOT_APPLIED: diminta ' + targetAspect + ', aktif ' + actualAspect + '.',
        };
      }
      if (!actualAspect && !panelAspectSelected) {
        return {
          success: false,
          appliedAspect: targetAspect,
          appliedDuration: actualDuration ?? targetDuration,
          requestedDuration,
          actualPillText,
          availableDurations,
          error: 'FLOW_ASPECT_UNVERIFIED: rasio ' + targetAspect + ' tidak dapat diverifikasi pada panel Google Flow.',
        };
      }
      // Flow may promote a request to the smallest duration it can render, but
      // it must never render shorter than the shot node asks for.
      if (durationButton && actualDuration !== null && actualDuration < requestedDuration) {
        return {
          success: false,
          appliedAspect: actualAspect || targetAspect,
          appliedDuration: actualDuration,
          requestedDuration,
          actualPillText,
          availableDurations,
          error: 'FLOW_DURATION_SHORT: diminta ' + requestedDuration + 's, Flow hanya menyediakan ' + actualDuration + 's.',
        };
      }

      return {
        success: true,
        appliedAspect: actualAspect || targetAspect,
        appliedModel: targetModel && modelSelected ? targetModel : undefined,
        appliedDuration: actualDuration ?? targetDuration,
        requestedDuration,
        actualPillText,
        availableDurations,
      };
    `;

    const res = await bridge.executeInPage<any>(script);
    if (!res.success) {
      flowLogger.warn(`Configuration injection warning: ${res.error}`);
      return {
        success: false,
        appliedAspect: config.aspectRatio,
        appliedDuration: config.durationSeconds,
        requestedDuration: config.durationSeconds,
        error: res.error,
      };
    }

    return {
      success: !!res.data?.success,
      appliedAspect: res.data?.appliedAspect || config.aspectRatio,
      appliedModel: res.data?.appliedModel || undefined,
      appliedDuration: res.data?.appliedDuration || config.durationSeconds,
      requestedDuration: res.data?.requestedDuration ?? config.durationSeconds,
      actualPillText: res.data?.actualPillText,
      availableDurations: res.data?.availableDurations,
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

      // Check if prompt container contains ingredient chips (from reference image)
      const existingChips = querySelectorAllDeep('flow-ingredient-chip');
      const hasChips = existingChips.length > 0;

      // Inject without destroying attached ingredient chips
      if (inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT') {
        simulateTextInput(inputEl, prompt);
      } else if (hasChips && inputEl.getAttribute('contenteditable') === 'true') {
        // Contenteditable with attached chips: place caret at end after chips and insert text
        inputEl.focus();
        try {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(inputEl);
          range.collapse(false); // Do not select chips, collapse to end!
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('insertText', false, prompt);
        } catch (e) {
          inputEl.appendChild(document.createTextNode(' ' + prompt));
        }
        inputEl.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        inputEl.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      } else {
        simulateTextInput(inputEl, prompt);
      }
      await new Promise(r => setTimeout(r, 500));

      // Read back & verify
      let val = (inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT') ? inputEl.value : inputEl.innerText;
      if (!val || val.trim().length < 5) {
        try {
          inputEl.focus();
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(inputEl);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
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
   * Attaches a character/shot reference image to the Google Flow prompt.
   *
   * Flow's prompt bar has no <input type="file">: dropping a file only uploads
   * it into the media library, so the shot still renders without the reference.
   * The only path that binds an image to a generation is the prompt-bar
   * ingredient picker ("Tambahkan bahan ke kotak perintah" -> pick the uploaded
   * asset -> "Tambahkan ke perintah"). This method uploads the image under a
   * unique file name, waits until Flow has finished processing it, adds it as a
   * reference ingredient and verifies the chip is present. A missing chip is
   * reported as a failure instead of a silent text-only generation.
   */
  public async attachReferenceImage(
    bridge: FlowBrowserBridge,
    imageInfo: { filePath?: string; base64Data?: string; mimeType?: string },
    options: ReferenceAttachmentOptions = {}
  ): Promise<{
    success: boolean;
    method?: string;
    error?: string;
    fileName?: string;
    evidence?: ReferenceAttachmentEvidence;
  }> {
    if (!bridge.isAlive()) {
      return { success: false, error: "WebContents is closed" };
    }

    const chipTimeoutMs = options.chipTimeoutMs ?? DEFAULT_CHIP_TIMEOUT_MS;
    const thumbnailTimeoutMs = options.thumbnailTimeoutMs ?? DEFAULT_THUMBNAIL_TIMEOUT_MS;
    // A dispatched native drop is the preferred path: Flow accepts the file and
    // only creates the chip once it has processed the upload. Verifying with the
    // short picker timeout abandoned a drop that was still processing, which
    // then made the picker upload the same image a second time.
    const dropChipTimeoutMs =
      options.dropChipTimeoutMs ?? options.chipTimeoutMs ?? DEFAULT_DROP_CHIP_TIMEOUT_MS;

    flowLogger.info(
      `Attempting to attach reference image: filePath=${imageInfo.filePath || "none"}, base64=${!!imageInfo.base64Data}, preserveChips=${!!options.preserveExistingChips}`
    );

    // Chips persist in Flow's prompt bar between generations. Snapshot them so
    // an attach can prove it added the requested image instead of succeeding
    // on a chip left over from a previous shot's character.
    const chipSnapshot = await readChipState(bridge);
    let chipsBefore = chipSnapshot.chips;
    let previousChipImages: string[] = chipSnapshot.images;

    // Clear what a previous shot left behind before attaching this shot's first
    // reference. A second reference (index > 0) must keep the first one.
    let clearedChips = 0;
    if (!options.preserveExistingChips) {
      clearedChips = await clearPromptChips(bridge);
      if (clearedChips > 0) {
        const cleared = await readChipState(bridge);
        chipsBefore = cleared.chips;
        previousChipImages = cleared.images;
        flowLogger.info(
          `Cleared ${clearedChips} stale reference chip(s) from a previous shot before attaching the new reference.`
        );
      }
      if (chipsBefore > 0) {
        flowLogger.warn(
          `REFERENCE_STALE_CHIP_REMAINS: ${chipsBefore} chip referensi lama tidak dapat dihapus dari kotak prompt.`
        );
      }
    }
    const previousImages = new Set(previousChipImages);
    const droppedFileName = imageInfo.filePath
      ? String(imageInfo.filePath).split(/[\\/]/).pop()
      : undefined;

    // 1. PRIMARY METHOD: Direct Native Drag & Drop onto the prompt box column
    // Bypasses the slow library popup entirely: image immediately lands in the prompt box,
    // and Google Flow queues video generation to execute automatically once image processing finishes.
    if (imageInfo.filePath) {
      try {
        const targetCoordRes = await bridge.executeInPage<{ x: number; y: number } | null>(`
          const target = querySelectorDeep('flow-prompt-box')
            || document.querySelector('.prompt-box-content')
            || document.querySelector('.prompt-box-content [contenteditable="true"]')
            || querySelectorDeep('[contenteditable="true"]')
            || document.querySelector('textarea');
          if (!target) return null;
          const rect = target.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return null;
          return {
            x: Math.round(rect.left + rect.width / 2),
            y: Math.round(rect.top + rect.height / 2),
          };
        `);

        if (targetCoordRes.success && targetCoordRes.data) {
          const { x, y } = targetCoordRes.data;
          flowLogger.info(`Target prompt box coordinates found at (${x}, ${y}). Dispatching native file drop...`);
          const dropRes = await bridge.dispatchNativeDrop([imageInfo.filePath], x, y);
          if (dropRes.success) {
            const wait = await waitForNewChip(bridge, chipsBefore, previousImages, dropChipTimeoutMs);
            if (wait.confirmed) {
              const thumbnail = wait.newImage
                ? { chipState: wait.chipState, newImage: wait.newImage }
                : await waitForChipThumbnail(bridge, previousImages, thumbnailTimeoutMs);
              flowLogger.info(
                "Reference image dropped directly into prompt box and verified as a prompt ingredient chip!"
              );
              const evidence = buildReferenceEvidence({
                method: "native_drag_and_drop",
                fileName: droppedFileName,
                chipsBefore,
                chipState: thumbnail.chipState,
                newImage: thumbnail.newImage,
                clearedChips,
                chipConfirmed: true,
              });
              if (evidence.warning) flowLogger.warn(evidence.warning);
              return { success: true, method: "native_drag_and_drop", evidence };
            }
            flowLogger.warn(
              "Native drop produced no new prompt ingredient chip; using the ingredient picker so the requested reference image is actually attached."
            );
          } else {
            flowLogger.warn(`Native drop dispatch failed (${dropRes.error}), falling back to file chooser.`);
          }
        }
      } catch (dropErr: any) {
        flowLogger.warn(`Native drag-and-drop attempt failed: ${dropErr?.message || dropErr}`);
      }
    }

    // 2. FALLBACK METHOD: Upload via CDP File Chooser interception if we have a file path
    if (imageInfo.filePath) {
      try {
        const fcRes = await bridge.uploadViaFileChooser([imageInfo.filePath], async () => {
          await bridge.executeInPage(`
            // Check if add menu button exists and click it
            const addBtn = querySelectorAllDeep('button').find((b) =>
              /tambahkan bahan|add (materials|ingredients?|media|asset)/i.test(b.getAttribute('aria-label') || b.innerText || '') ||
              b.querySelector('mat-icon, svg')?.textContent?.includes('add')
            );
            if (addBtn) triggerFullClick(addBtn);
            await new Promise(r => setTimeout(r, 600));

            // Click upload button in overlay or direct file input
            const fileInput = querySelectorDeep('input[type="file"]');
            if (fileInput) {
              fileInput.click();
              return;
            }
            const uploadBtn = querySelectorAllDeep('.cdk-overlay-pane button, button').find(b =>
              /unggah|upload|pilih file|tambahkan file/i.test(b.innerText || b.getAttribute('aria-label') || '')
            );
            if (uploadBtn) triggerFullClick(uploadBtn);
          `);
        });

        if (fcRes.success) {
          flowLogger.info("File supplied via CDP file chooser. Waiting for ingredient chip...");
          for (let attempt = 0; attempt < 8; attempt++) {
            await new Promise((r) => setTimeout(r, 1200));
            const wait = await waitForNewChip(bridge, chipsBefore, previousImages, 600);
            if (wait.confirmed) {
              const thumbnail = wait.newImage
                ? { chipState: wait.chipState, newImage: wait.newImage }
                : await waitForChipThumbnail(bridge, previousImages, thumbnailTimeoutMs);
              flowLogger.info("Reference image verified as prompt ingredient via file chooser!");
              return {
                success: true,
                method: "cdp_file_chooser",
                evidence: buildReferenceEvidence({
                  method: "cdp_file_chooser",
                  fileName: droppedFileName,
                  chipsBefore,
                  chipState: thumbnail.chipState,
                  newImage: thumbnail.newImage,
                  clearedChips,
                  chipConfirmed: true,
                }),
              };
            }
            // If asset appears in picker list, click "Tambahkan ke perintah"
            await bridge.executeInPage(`
              const addToPrompt = Array.from(document.querySelectorAll('.cdk-overlay-pane button'))
                .find((b) => /tambahkan ke perintah|add to prompt/i.test(String(b.innerText || '')));
              if (addToPrompt && !addToPrompt.disabled) triggerFullClick(addToPrompt);
            `);
          }
        }
      } catch (fcErr: any) {
        flowLogger.warn(`uploadViaFileChooser attempt error: ${fcErr?.message || fcErr}`);
      }
    }

    // 2. Direct file input, when this Flow build exposes one.
    if (imageInfo.filePath) {
      const cdpRes = await bridge.setFileInputFiles([imageInfo.filePath]);
      if (cdpRes.success) {
        await new Promise((r) => setTimeout(r, 1500));
        const wait = await waitForNewChip(bridge, chipsBefore, previousImages, chipTimeoutMs);
        if (wait.confirmed) {
          const thumbnail = wait.newImage
            ? { chipState: wait.chipState, newImage: wait.newImage }
            : await waitForChipThumbnail(bridge, previousImages, thumbnailTimeoutMs);
          flowLogger.info("Reference image attached via CDP DOM.setFileInputFiles and verified as a prompt ingredient.");
          return {
            success: true,
            method: "cdp_file_input",
                            evidence: buildReferenceEvidence({
              method: "cdp_file_input",
              fileName: droppedFileName,
              chipsBefore,
              chipState: thumbnail.chipState,
              newImage: thumbnail.newImage,
              clearedChips,
              chipConfirmed: true,
            }),
          };
        }
        flowLogger.warn("CDP setFileInputFiles filled an input but no prompt ingredient chip appeared; using the ingredient picker.");
      } else {
        flowLogger.warn(`CDP setFileInputFiles did not succeed: ${cdpRes.error}; using the ingredient picker.`);
      }
    }

    if (!imageInfo.base64Data) {
      return { success: false, error: "Tidak ada path file atau base64 gambar referensi yang valid." };
    }

    const fileName = `character_reference_${Date.now()}.png`;

    const pickerScript = `
      try {
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const fileName = ${JSON.stringify(fileName)};
        const mime = ${JSON.stringify(imageInfo.mimeType || "image/png")};
        const preserveExisting = ${JSON.stringify(!!options.preserveExistingChips)};
        const chipInfo = () => ({
          chips: querySelectorAllDeep('flow-ingredient-chip').length,
          images: querySelectorAllDeep('flow-ingredient-chip img')
            .map((img) => String(img.src || ''))
            .filter((src) => src.length > 5),
        });

        // Flow keeps the reference chips after a generation, so every shot
        // would otherwise stack another copy of the character image onto the
        // prompt. Only reference chips expose a remove (cancel) icon; ingredient chips
        // use an "add" icon, so clicking that would append yet another chip.
        // Clear what Flow allows, then reuse whatever is left instead of
        // stacking one more copy of the character image per shot.
        // A second reference (character + prop) must sit next to the first
        // chip, so clearing only happens when a single reference is requested.
        let clearedChips = 0;
        if (!preserveExisting) {
          for (let pass = 0; pass < 12; pass += 1) {
            const chipsNow = querySelectorAllDeep('flow-ingredient-chip');
            if (chipsNow.length === 0) break;
            const removable = chipsNow.find((chip) => {
              const icon = chip.querySelector('.hover-icon-overlay mat-icon');
              return icon && /cancel|close|delete|hapus/i.test(String(icon.textContent || ''));
            });
            if (!removable) break;
            const remove = removable.querySelector('.hover-icon-overlay');
            remove.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
            remove.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
            triggerFullClick(remove);
            clearedChips += 1;
            await sleep(450);
            if (querySelectorAllDeep('flow-ingredient-chip').length >= chipsNow.length) break;
          }
          await sleep(700);
        }

        // A chip left over from a previous shot means the requested image was
        // not attached. Reuse is only valid when the prompt bar already shows
        // an image that was not there before this attempt.
        const previousImages = ${JSON.stringify(previousChipImages)};
        const existing = chipInfo();
        if (!preserveExisting && existing.chips > 0) {
          const hasNewImage = existing.images.some((src) => previousImages.indexOf(src) === -1);
          if (hasNewImage) {
            return {
              success: true,
              stage: 'reuse',
              reused: true,
              chips: existing.chips,
              chipImages: existing.images.length,
              chipImageSrcs: existing.images,
              clearedChips,
              fileName,
            };
          }
          return {
            success: false,
            stage: 'stale_chip',
            chips: existing.chips,
            chipImages: existing.images.length,
            chipImageSrcs: existing.images,
            clearedChips,
            fileName,
            error: 'Chip referensi lama masih menempel di kotak prompt; gambar referensi shot ini belum terunggah.',
          };
        }
        const before = existing.chips;

        const byteChars = atob(${JSON.stringify(imageInfo.base64Data)});
        const byteNumbers = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
        const file = new File([new Uint8Array(byteNumbers)], fileName, { type: mime });

        const dropTarget = document.querySelector('.prompt-box-content [contenteditable="true"]')
          || querySelectorDeep('[contenteditable="true"]')
          || document.body;
        const dt = new DataTransfer();
        dt.items.add(file);
        for (const type of ['dragenter', 'dragover', 'drop']) {
          dropTarget.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
        }

        // Only the ingredient popover counts; other overlays (tooltips,
        // settings sheets) also render inside a .cdk-overlay-pane and would
        // otherwise make this loop believe the picker is already open.
        const findPanel = () => document.querySelector(
          '.cdk-overlay-pane flow-add-menu-popover-content, .cdk-overlay-pane .add-menu-popover-container'
        );
        const findAddMenu = () => querySelectorAllDeep('button').find((b) =>
          /tambahkan bahan|add (materials|ingredients?|media)/i.test(b.getAttribute('aria-label') || '')
        );
        const findItem = () => {
          const items = Array.from(document.querySelectorAll('.cdk-overlay-pane .asset-item'));
          return items.find((item) => String(item.innerText || '').includes(fileName)) || null;
        };
        const findAddToPrompt = () => Array.from(document.querySelectorAll('.cdk-overlay-pane button'))
          .find((b) => /tambahkan ke perintah|add to prompt/i.test(String(b.innerText || '')));

        let ready = null;
        const startedAt = Date.now();
        for (let attempt = 0; attempt < 6; attempt += 1) {
          if (!findPanel()) {
            const addMenu = findAddMenu();
            if (!addMenu) {
              return { success: false, stage: 'add_menu_missing', error: 'Tombol "Tambahkan bahan" tidak ditemukan di Google Flow.' };
            }
            triggerFullClick(addMenu);
            await sleep(900);
          }
          const item = findItem();
          if (item) {
            const uploading = /mengupload|uploading/i.test(String(item.innerText || ''));
            const thumb = item.querySelector('img') ? String(item.querySelector('img').src || '') : '';
            // The "Tambahkan ke perintah" action only exists once the asset is
            // the selected item in the picker, so select it before waiting for
            // the button to become enabled.
            if (!uploading && !/asset-item-active/.test(String(item.className || ''))) {
              triggerFullClick(item);
              await sleep(800);
            }
            const addToPrompt = findAddToPrompt();
            if (!uploading && thumb.startsWith('http') && addToPrompt && !addToPrompt.disabled) {
              ready = { item, addToPrompt };
              break;
            }
          }
          await sleep(900);
        }
        if (!ready) {
          const listed = !!findItem();
          return {
            success: false,
            stage: 'upload_not_ready',
            elapsedMs: Date.now() - startedAt,
            listed,
            error: listed
              ? 'Gambar referensi terunggah tetapi tombol "Tambahkan ke perintah" belum aktif.'
              : 'Gambar referensi tidak muncul di panel bahan Google Flow.',
          };
        }

        triggerFullClick(ready.item);
        await sleep(700);
        const addToPrompt = findAddToPrompt() || ready.addToPrompt;
        if (!addToPrompt || addToPrompt.disabled) {
          return { success: false, stage: 'add_button_disabled', error: 'Tombol "Tambahkan ke perintah" tidak aktif.' };
        }
        triggerFullClick(addToPrompt);
        await sleep(2200);
        if (findPanel()) {
          try {
            document.body.click();
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
          } catch (e) {}
        }
        await sleep(500);

        const after = chipInfo();
        return {
          success: after.chips > before,
          stage: 'verify',
          chips: after.chips,
          chipImages: after.images.length,
          chipImageSrcs: after.images,
          clearedChips,
          uploadMs: Date.now() - startedAt,
          fileName,
          error: after.chips > before ? undefined : 'Chip gambar referensi tidak muncul di kotak prompt Google Flow.',
        };
      } catch (err) {
        return { success: false, stage: 'exception', error: String(err && err.message || err) };
      }
    `;

    const res = await bridge.executeInPage<{
      success: boolean;
      stage?: string;
      error?: string;
      chips?: number;
      chipImages?: number;
      chipImageSrcs?: string[];
      clearedChips?: number;
      reused?: boolean;
      uploadMs?: number;
      fileName?: string;
    }>(pickerScript);

    if (res.success && res.data?.success) {
      const chipImageSrcs = Array.isArray(res.data.chipImageSrcs) ? res.data.chipImageSrcs : [];
      const chipState: ChipState = { chips: Number(res.data.chips) || 0, images: chipImageSrcs };
      if (res.data.reused) {
        flowLogger.info(
          `Using the reference image already attached to the Flow prompt (${res.data.chips} chip, ${res.data.clearedChips || 0} old chip cleared).`
        );
        const reusedImage = chipImageSrcs.find((src) => previousImages.has(src));
        return {
          success: true,
          method: "existing_prompt_chip",
          fileName: res.data.fileName || fileName,
          evidence: buildReferenceEvidence({
            method: "existing_prompt_chip",
            fileName: res.data.fileName || fileName,
            chipsBefore,
            chipState,
            newImage: reusedImage,
            clearedChips: res.data.clearedChips,
            chipConfirmed: true,
          }),
        };
      }
      const attachedImage = chipImageSrcs.find((src) => !previousImages.has(src));
      const thumbnail = attachedImage
        ? { chipState, newImage: attachedImage }
        : await waitForChipThumbnail(bridge, previousImages, thumbnailTimeoutMs);
      const evidence = buildReferenceEvidence({
        method: "ingredient_picker",
        fileName: res.data.fileName || fileName,
        chipsBefore,
        chipState: thumbnail.chipState,
        newImage: thumbnail.newImage,
        clearedChips: res.data.clearedChips,
        chipConfirmed: true,
      });
      flowLogger.info(
        `Reference image added as prompt ingredient (${res.data.chips} chip, ${res.data.chipImages} image, ${res.data.clearedChips || 0} old chip cleared) in ${res.data.uploadMs}ms`
      );
      if (evidence.warning) flowLogger.warn(evidence.warning);
      return {
        success: true,
        method: "ingredient_picker",
        fileName: res.data.fileName || fileName,
        evidence,
      };
    }

    const error =
      res.data?.error ||
      res.error ||
      "Gambar referensi tidak berhasil ditambahkan ke kotak prompt Google Flow.";
    flowLogger.warn(`Reference image attach failed at ${res.data?.stage || "unknown"}: ${error}`);
    return { success: false, error };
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
      // Flow scrolls the canvas after a render; the prompt bar and Generate
      // button can end up above the viewport (negative y). Bring the prompt
      // back into view before measuring or clicking.
      if (promptHost) {
        promptHost.scrollIntoView({ block: 'center', inline: 'center' });
        await new Promise(r => setTimeout(r, 300));
      }
      const promptRect = promptHost ? promptHost.getBoundingClientRect() : null;
      const promptCenter = promptRect
        ? { x: promptRect.left + promptRect.width / 2, y: promptRect.top + promptRect.height / 2 }
        : null;
      let bestButton = null;
      let bestDistance = Infinity;
      let bestOffscreen = null;
      let bestOffscreenDistance = Infinity;
      for (const b of explicitGenerate) {
        if (b.closest && b.closest('header, nav, [role="search"], form[role="search"]')) continue;
        const r = b.getBoundingClientRect();
        if (!r || r.width <= 0 || r.height <= 0) continue;
        const onScreen = r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
        const distance = promptCenter
          ? Math.hypot(r.left + r.width / 2 - promptCenter.x, r.top + r.height / 2 - promptCenter.y)
          : 0;
        if (onScreen) {
          if (distance < bestDistance) {
            bestDistance = distance;
            bestButton = b;
          }
        } else if (distance < bestOffscreenDistance) {
          bestOffscreenDistance = distance;
          bestOffscreen = b;
        }
      }
      // Flow re-renders the prompt bar/canvas after a shot settles, which can
      // leave the Generate control just outside the viewport (negative y).
      // Discarding it here made the rollout report GENERATE_BUTTON_NOT_FOUND
      // even though the button existed. The click path scrolls the button into
      // view first, so fall back to the nearest off-screen candidate.
      genBtn = bestButton || bestOffscreen;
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

      if (genBtn) {
        genBtn.scrollIntoView({ block: 'center', inline: 'center' });
        await new Promise(r => setTimeout(r, 300));
      }
      const preClickButtonDisabled = genBtn ? (genBtn.disabled || genBtn.getAttribute('aria-disabled') === 'true') : false;
      // Flow keeps the rejection banner of a previous failed render on screen.
      // Reading every matching element after the click treated that stale
      // banner as this submission's rejection and aborted a generation Flow had
      // actually accepted. Only banners that appear after this click count.
      const readErrorBanners = () => querySelectorAllDeep('[role="alert"], .error, .toast-error, [class*="error"], [class*="alert"]')
        .map((eb) => {
          const r = eb.getBoundingClientRect();
          return {
            text: (eb.innerText || '').trim().replace(/\\s+/g, ' '),
            visible: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight,
          };
        })
        .filter((b) => b.text.length > 5 && /error|quota|kuota|fail|gagal|unable|tidak dapat|policy|kebijakan|limit|batas/i.test(b.text));
      const bannersBeforeClick = new Set(readErrorBanners().map((b) => b.text));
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

      // 4. Check for error banners that appeared after this click (fail-fast).
      // A banner already on screen before the click belongs to a previous
      // attempt and must not fail the generation we just submitted.
      const freshError = readErrorBanners().find((b) => b.visible && !bannersBeforeClick.has(b.text));
      if (freshError) {
        return { success: false, buttonFound: true, errorText: freshError.text, clickTimestamp };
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
        error:
          d?.error ||
          (d?.errorText
            ? `FLOW_ERROR_BANNER: ${d.errorText}`
            : "Submission tidak diterima oleh Google Flow."),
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
      const spinners = querySelectorAllDeep('flow-pending-tile mat-spinner, flow-pending-tile .spinner, .generating mat-spinner, .generating .spinner');
      const spinnerVisible = spinners.some((el) => {
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        return !!r && r.width > 0 && r.height > 0;
      });
      let progressText = '';
      for (const pt of pendingTiles) {
        const pEls = pt.querySelectorAll ? pt.querySelectorAll('[class*="progress"], [class*="percent"], [aria-valuenow]') : [];
        for (const p of pEls) {
          const t = (p.innerText || p.getAttribute('aria-valuenow') || '').trim();
          if (t.includes('%') || (/^\d{1,3}$/.test(t) && Number(t) < 100)) {
            progressText = t;
            break;
          }
        }
        if (progressText) break;
      }

      const isGenerating = pendingVisible || (spinnerVisible && pendingTiles.length > 0) || (Boolean(progressText) && progressText !== '100%');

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
        (b) => /more options|opsi lainnya/i.test(b.getAttribute('aria-label') || '')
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

    // Menu items can sit at the viewport edge (Flow opens the menu upward for
    // tiles near the top). A coordinate click at y=0 misses them, so scroll
    // and click the element directly instead.
    const dlRes = await bridge.executeInPage<{ clicked: boolean } | null>(`
      const items = querySelectorAllDeep('[role="menuitem"], .mat-mdc-menu-item');
      const item = items.find((el) => /download|unduh/i.test((el.innerText || '').trim()));
      if (!item) return null;
      item.scrollIntoView({ block: 'center', inline: 'center' });
      await new Promise((resolve) => setTimeout(resolve, 200));
      triggerFullClick(item);
      return { clicked: true };
    `);
    if (!dlRes.success || !dlRes.data?.clicked) {
      return { success: false, error: 'ITEM_DOWNLOAD_TIDAK_DITEMUKAN' };
    }
    await new Promise((r) => setTimeout(r, 1200));

    // Flow's Download entry is a submenu trigger. The original file is the
    // "720p / Original size" option; 1080p and 4K would start an upscale job.
    const qualityRes = await bridge.executeInPage<{ clicked: boolean } | null>(`
      const items = querySelectorAllDeep('[role="menuitem"], .mat-mdc-menu-item');
      const item = items.find((el) => /720p|ukuran asli|original size|source/i.test((el.innerText || '').trim()));
      if (!item) return null;
      item.scrollIntoView({ block: 'center', inline: 'center' });
      await new Promise((resolve) => setTimeout(resolve, 200));
      triggerFullClick(item);
      return { clicked: true };
    `);
    if (!qualityRes.success || !qualityRes.data?.clicked) {
      return { success: false, error: 'OPSI_720P_TIDAK_DITEMUKAN' };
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
