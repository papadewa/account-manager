/**
 * Flow Capability Inspector
 * Discovers and inspects actual UI capabilities in Google Flow.
 */

import { FlowBrowserBridge } from "./flowBrowserBridge.js";
import { FlowCapabilities } from "./flowAutomationTypes.js";
import { flowLogger } from "./flowAutomationLogger.js";
import { OMNI_FLASH_MODELS, resolveOmniFlashModel, type OmniFlashModelId } from "../../../../shared/omniFlash.js";

export class FlowCapabilityInspector {
  /**
   * Inspects active capabilities from Google Flow's interface.
   */
  public async inspectCapabilities(bridge: FlowBrowserBridge): Promise<FlowCapabilities> {
    if (!bridge.isAlive()) {
      return {
        provider: "google_flow",
        supportedModes: [],
        supportedAspectRatios: [],
        supportedDurations: [],
        supportedModels: [],
        isReady: false,
        lastInspectedAt: Date.now(),
        details: "WebContents tidak aktif.",
      };
    }

    const script = `
      const allBtns = querySelectorAllDeep('button, [role="button"]');
      let pill = null;
      for (const b of allBtns) {
        const t = (b.innerText || b.getAttribute('aria-label') || '').toLowerCase();
        if ((t.includes('dtk') || t.includes('sec') || t.includes('16:9') || t.includes('9:16')) && (t.includes('video') || t.includes('x1'))) {
          pill = b;
          break;
        }
      }

      const activeText = pill ? (pill.innerText || pill.getAttribute('aria-label') || '') : '';
      
      let activeAspect = '16:9';
      if (activeText.includes('9:16') || activeText.includes('crop_9_16')) activeAspect = '9:16';
      else if (activeText.includes('1:1') || activeText.includes('crop_1_1')) activeAspect = '1:1';

      let activeDuration = 5;
      const dMatch = activeText.match(/(\\d+)\\s*(?:dtk|s|sec)/i);
      if (dMatch) {
        activeDuration = parseInt(dMatch[1], 10);
      }

      const lower = activeText.toLowerCase();
      const hasOmni = /omni/.test(lower);
      const is12 = hasOmni && /1[._\\s-]?2/.test(lower) && !/1[._\\s-]?1/.test(lower);
      const is11 = hasOmni && /1[._\\s-]?1/.test(lower);

      return {
        activeModel: is12 ? 'omni-flash-1.2' : is11 ? 'omni-flash-1.1' : null,
        hasPill: !!pill,
        activeText,
        activeAspect,
        activeDuration,
      };
    `;

    const res = await bridge.executeInPage<any>(script);
    const hasPill = res.success && res.data?.hasPill;
    const activeAspect = res.data?.activeAspect || "16:9";
    const activeDuration = res.data?.activeDuration || 5;
    const activeModelId = (res.data?.activeModel || undefined) as OmniFlashModelId | undefined;
    const activeModel = activeModelId ? resolveOmniFlashModel(activeModelId) : undefined;

    flowLogger.info(
      `Capabilities inspected: hasPill=${hasPill}, activeAspect=${activeAspect}, activeDuration=${activeDuration}, activeModel=${activeModel?.id || "unknown"}`
    );

    return {
      provider: "google_flow",
      supportedModes: ["video", "image"],
      supportedAspectRatios: ["16:9", "9:16", "1:1"],
      supportedDurations: activeModel ? [...activeModel.durations] : [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      supportedModels: OMNI_FLASH_MODELS.map((model) => model.label),
      isReady: hasPill,
      lastInspectedAt: Date.now(),
      activeModel: activeModel?.label,
      activeAspectRatio: activeAspect,
      activeDuration: activeDuration,
      details: hasPill ? "Pill pengaturan Flow terdeteksi." : "Pill pengaturan Flow belum terlihat di kanvas.",
    };
  }
}

export const flowCapabilityInspector = new FlowCapabilityInspector();
