// @vitest-environment jsdom
/**
 * Flow settings-sheet regression tests for the Omni Flash picker.
 *
 * These use a toggling settings sheet, like the real Google Flow sheet: the
 * pill opens AND closes it. The previous automation opened the sheet twice, so
 * the second click closed it and every option query came back empty. These
 * tests consume no provider quota.
 */
import { afterEach, describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { flowPageAgent } from "../desktop/electron/services/flowAutomation/flowPageAgent.js";
import { getDomTraversalHelperScript } from "../desktop/electron/services/flowAutomation/flowSelectorRegistry.js";

const doms: JSDOM[] = [];

afterEach(() => {
  while (doms.length) {
    const dom = doms.pop();
    try {
      dom?.window.close();
    } catch {
      /* jsdom teardown is best effort */
    }
  }
});

function makeToggleSheetBridge() {
  const url = "https://labs.google/fx/tools/flow/project/omni";
  const html = `
    <button id="pill" aria-label="Video 16:9 8 dtk">Video 16:9 8 dtk</button>
    <div id="sheet" style="display:none">
      <button id="modelrow" aria-label="Model Omni 1.2 Flash">Omni Flash 1.2</button>
      <div id="models" style="display:none">
        <button role="menuitemradio" aria-checked="true" data-model="1.2">Omni Flash 1.2</button>
        <button role="menuitemradio" aria-checked="false" data-model="1.1">Omni Flash 1.1</button>
      </div>
      <button id="ar169" aria-pressed="true">16:9</button>
      <button id="ar916" aria-pressed="false">9:16</button>
      <div id="durations"></div>
    </div>
    <script>
      const pill = document.getElementById('pill');
      const sheet = document.getElementById('sheet');
      const modelRow = document.getElementById('modelrow');
      const models = document.getElementById('models');
      const durations = document.getElementById('durations');
      let model = '1.2';
      let aspect = '16:9';

      const renderDurations = () => {
        const menu = model === '1.1' ? [4, 6, 8, 10] : [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
        durations.innerHTML = menu
          .map((value) => '<button aria-label="' + value + ' detik">' + value + ' dtk</button>')
          .join('');
      };
      const renderPill = () => {
        pill.textContent = 'Video ' + aspect + ' ' + (pill.dataset.duration || '8') + ' dtk';
        pill.setAttribute('aria-label', pill.textContent);
      };

      // Real Flow's pill is a toggle: it opens the sheet and closes it again.
      pill.addEventListener('click', () => {
        sheet.style.display = sheet.style.display === 'none' ? 'block' : 'none';
      });
      modelRow.addEventListener('click', () => {
        models.style.display = models.style.display === 'none' ? 'block' : 'none';
      });
      models.addEventListener('click', (event) => {
        const option = event.target.closest('button');
        if (!option) return;
        model = option.dataset.model;
        for (const item of models.querySelectorAll('button')) {
          item.setAttribute('aria-checked', String(item === option));
        }
        modelRow.textContent = option.textContent;
        modelRow.setAttribute('aria-label', 'Model ' + option.textContent);
        models.style.display = 'none';
        renderDurations();
      });
      const setAspect = (next) => {
        aspect = next;
        document.getElementById('ar169').setAttribute('aria-pressed', String(next === '16:9'));
        document.getElementById('ar916').setAttribute('aria-pressed', String(next === '9:16'));
        renderPill();
      };
      document.getElementById('ar169').addEventListener('click', () => setAspect('16:9'));
      document.getElementById('ar916').addEventListener('click', () => setAspect('9:16'));
      durations.addEventListener('click', (event) => {
        const button = event.target.closest('button');
        if (!button) return;
        pill.dataset.duration = button.getAttribute('aria-label').split(' ')[0];
        renderPill();
        sheet.style.display = 'none';
      });

      renderDurations();
      renderPill();
    </script>
  `;

  const dom = new JSDOM(html, { url, runScripts: "dangerously", pretendToBeVisual: true });
  doms.push(dom);
  const proto = dom.window.HTMLElement.prototype as any;
  proto.getClientRects = function () {
    return [{ width: 100, height: 20 }];
  };
  proto.getBoundingClientRect = function () {
    return { width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20, x: 0, y: 0 };
  };

  return {
    dom,
    getUrl: () => url,
    getTitle: () => dom.window.document.title,
    getWebContents: () => ({ isDestroyed: () => false, isLoading: () => false }),
    isAlive: () => true,
    validateSessionPartition: () => true,
    getProfileId: () => "prof_test",
    executeInPage: async (body: string) => {
      try {
        const script = `(async function(){ ${getDomTraversalHelperScript()} ${body} })()`;
        const data = await dom.window.eval(script);
        return { success: true, data, durationMs: 1 };
      } catch (error: any) {
        return { success: false, error: error.message, durationMs: 1 };
      }
    },
  } as any;
}

describe("Flow Omni Flash settings sheet", () => {
  it("opens the toggling sheet once and verifies aspect + duration", async () => {
    const bridge = makeToggleSheetBridge();
    const result = await flowPageAgent.applyConfiguration(bridge, {
      aspectRatio: "16:9",
      durationSeconds: 8,
      mode: "video",
    });

    expect(result.success).toBe(true);
    expect(result.appliedAspect).toBe("16:9");
    expect(result.appliedDuration).toBe(8);
  });

  it("selects Omni 1.1 and uses its 4/6/8/10 menu", async () => {
    const bridge = makeToggleSheetBridge();
    const result = await flowPageAgent.applyConfiguration(bridge, {
      aspectRatio: "16:9",
      durationSeconds: 6,
      videoModel: "omni-flash-1.1",
      mode: "video",
    });

    expect(result.success).toBe(true);
    expect(result.appliedModel).toBe("omni-flash-1.1");
    expect(result.appliedDuration).toBe(6);
    expect(result.availableDurations).toEqual([4, 6, 8, 10]);
  });

  it("promotes an unsupported 1.1 duration to the next option the model renders", async () => {
    const bridge = makeToggleSheetBridge();
    const result = await flowPageAgent.applyConfiguration(bridge, {
      aspectRatio: "16:9",
      durationSeconds: 5,
      videoModel: "omni-flash-1.1",
      mode: "video",
    });

    expect(result.success).toBe(true);
    expect(result.appliedModel).toBe("omni-flash-1.1");
    expect(result.appliedDuration).toBe(6);
  });
});
