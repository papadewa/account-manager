/**
 * Flow Capability Inspector
 * Discovers and inspects actual UI capabilities in Google Flow.
 */

import { FlowBrowserBridge } from "./flowBrowserBridge.js";
import { FlowCapabilities } from "./flowAutomationTypes.js";
import { flowLogger } from "./flowAutomationLogger.js";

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

      return {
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

    flowLogger.info(`Capabilities inspected: hasPill=${hasPill}, activeAspect=${activeAspect}, activeDuration=${activeDuration}`);

    return {
      provider: "google_flow",
      supportedModes: ["video", "image"],
      supportedAspectRatios: ["16:9", "9:16", "1:1"],
      supportedDurations: [4, 6, 8, 10],
      supportedModels: ["Google Veo"],
      isReady: hasPill,
      lastInspectedAt: Date.now(),
      activeModel: "Google Veo",
      activeAspectRatio: activeAspect,
      activeDuration: activeDuration,
      details: hasPill ? "Pill pengaturan Flow terdeteksi." : "Pill pengaturan Flow belum terlihat di kanvas.",
    };
  }
}

export const flowCapabilityInspector = new FlowCapabilityInspector();
