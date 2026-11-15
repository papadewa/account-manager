/**
 * Flow Selector Registry
 * Versioned, multi-candidate selector dictionary with fallback heuristics.
 */

import { FlowSelectorEntry } from "./flowAutomationTypes.js";

export const FLOW_SELECTORS = {
  // 1. Prompt Input Selectors
  PROMPT_INPUT: {
    id: "PROMPT_INPUT",
    description: "Main prompt textarea or contenteditable element on the canvas",
    selectors: [
      'div[contenteditable="true"][aria-label*="buat" i]',
      'div[contenteditable="true"][aria-label*="apa yang" i]',
      'div[contenteditable="true"][aria-label*="prompt" i]',
      'div[contenteditable="true"][aria-label*="describe" i]',
      'textarea[placeholder*="describe" i]',
      'textarea[placeholder*="prompt" i]',
      'textarea[placeholder*="buat" i]',
      'textarea[placeholder*="create" i]',
      'textarea[aria-label*="prompt" i]',
      'textarea[aria-label*="describe" i]',
      'div[contenteditable="true"]',
      "textarea",
      'input[type="text"][placeholder*="prompt" i]',
      'input[type="text"]',
    ],
    shadowRootAware: true,
  } as FlowSelectorEntry,

  // 2. Generate Button Selectors
  GENERATE_BUTTON: {
    id: "GENERATE_BUTTON",
    description: "Submit / Generate button next to or inside the prompt bar",
    selectors: [
      'flow-generate-icon-button button',
      'button[aria-label*="pembuatan" i]',
      'button[aria-label*="generate" i]',
      'button[aria-label*="buat" i]',
      'button[aria-label*="kirim" i]',
      'button[aria-label*="submit" i]',
      'button:has(mat-icon:contains("arrow_forward"))',
      'button[type="submit"]',
      'button:has(span:contains("➔"))',
      'button:has(svg[data-icon="arrow"])',
      'button[role="button"]',
    ],
    shadowRootAware: true,
  } as FlowSelectorEntry,

  // 3. Settings Pill Trigger
  SETTINGS_PILL: {
    id: "SETTINGS_PILL",
    description: "Pill button that opens video settings (duration, aspect ratio, mode)",
    selectors: [
      'button[aria-label*="setelan" i]',
      'button[aria-label*="settings" i]',
      'button[aria-label*="pengaturan" i]',
      'button[aria-label*="mode" i]',
      'button:has(span[class*="pill"])',
      'button[role="button"]',
    ],
    shadowRootAware: true,
  } as FlowSelectorEntry,

  // 4. New Project Button
  NEW_PROJECT_BUTTON: {
    id: "NEW_PROJECT_BUTTON",
    description: "Button on Google Flow home page to create a new project canvas",
    selectors: [
      'button[aria-label*="new project" i]',
      'button[aria-label*="buat project" i]',
      'a[aria-label*="new project" i]',
      'button[role="button"]',
      "a",
    ],
    shadowRootAware: true,
  } as FlowSelectorEntry,

  // 5. Existing Project Link
  PROJECT_LINK: {
    id: "PROJECT_LINK",
    description: "Link to open an existing project canvas",
    selectors: [
      'a[href*="/project/"]',
      'div[role="link"][data-project-id]',
      '[data-testid*="project-card"]',
    ],
    shadowRootAware: true,
  } as FlowSelectorEntry,

  // 6. Error Banners
  ERROR_BANNER: {
    id: "ERROR_BANNER",
    description: "Error alert, quota warning, or failure notification container",
    selectors: [
      '[role="alert"]',
      ".error",
      ".toast-error",
      '[class*="error-banner" i]',
      '[class*="snackbar-error" i]',
      '[class*="alert" i]',
    ],
    shadowRootAware: true,
  } as FlowSelectorEntry,

  // 7. Loading / Busy Indicators
  LOADING_INDICATOR: {
    id: "LOADING_INDICATOR",
    description: "Active loading spinners or progress indicators",
    selectors: [
      ".loading",
      ".spinner",
      '[aria-busy="true"]',
      "[data-loading]",
      '[class*="spinner" i]',
      '[class*="loading" i]',
      '[class*="progress" i]',
      "mat-spinner",
      "mat-progress-bar",
    ],
    shadowRootAware: true,
  } as FlowSelectorEntry,

  // 8. Result Video Elements
  RESULT_VIDEO: {
    id: "RESULT_VIDEO",
    description: "Generated video elements rendered on the canvas cards",
    selectors: [
      "video",
      '[data-media-id] video',
      '[class*="card" i] video',
      '[class*="thumbnail" i] video',
      '[role="listitem"] video',
    ],
    shadowRootAware: true,
  } as FlowSelectorEntry,
};

/**
 * Returns helper JavaScript snippet to find elements matching selector entries with full Shadow DOM traversal.
 */
export function getDomTraversalHelperScript(): string {
  return `
    function querySelectorDeep(selector, root = document) {
      try {
        const el = root.querySelector(selector);
        if (el) return el;
        const all = root.querySelectorAll('*');
        for (const node of all) {
          if (node.shadowRoot) {
            const found = querySelectorDeep(selector, node.shadowRoot);
            if (found) return found;
          }
        }
      } catch (e) {}
      return null;
    }

    function querySelectorAllDeep(selector, root = document) {
      const results = [];
      try {
        const els = root.querySelectorAll(selector);
        results.push(...Array.from(els));
        const all = root.querySelectorAll('*');
        for (const node of all) {
          if (node.shadowRoot) {
            results.push(...querySelectorAllDeep(selector, node.shadowRoot));
          }
        }
      } catch (e) {}
      return results;
    }

    function triggerFullClick(el) {
      if (!el) return false;
      let clicked = false;
      const fire = (fn) => { try { fn(); } catch (e) {} };
      fire(() => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, view: window })));
      fire(() => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window })));
      fire(() => el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, view: window })));
      fire(() => el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window })));
      fire(() => { el.click(); clicked = true; });
      return clicked;
    }

    function simulateTextInput(el, text) {
      if (!el) return false;
      el.focus();
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) {
          setter.call(el, text);
        } else {
          el.value = text;
        }
      } else {
        el.innerText = text;
      }
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return true;
    }
  `;
}
