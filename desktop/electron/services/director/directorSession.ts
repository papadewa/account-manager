import { BrowserWindow, WebContents, session as electronSession } from "electron";
import { partitionFor } from "../../browser/profileManager.js";
import {
  hostFromUrl,
  providerMatchesUrl,
  resolveDirectorProvider,
  type DirectorProvider,
} from "./providerRegistry.js";

interface HiddenSessionWindow {
  win: BrowserWindow;
  lastUsed: number;
  cleanupTimer?: NodeJS.Timeout;
}

/**
 * Robust LLM Session Engine for Director.
 * Connects directly to active browser tabs in Account Manager (preserving auth,
 * cookies, and chat history), or operates via a dedicated persistent profile
 * window with provider validation and auto-retrying DOM selectors.
 */
export class DirectorLlmSession {
  private active = 0;
  private windows = new Map<string, HiddenSessionWindow>();

  public isBusy(): boolean {
    return this.active > 0;
  }

  /**
   * Execute on an already-open WebContents (e.g. from an active tab in Account Manager).
   * The tab's current host must match the selected provider; otherwise we reject
   * instead of sending the prompt to Gemini/ChatGPT while the UI says Dola.
   */
  public async generateOnWebContents(
    wc: WebContents,
    prompt: string,
    provider: DirectorProvider,
    timeoutMs = 90000,
    expectJson = false
  ): Promise<string> {
    if (!wc || wc.isDestroyed()) throw new Error("Tab web LLM telah ditutup atau tidak tersedia.");
    if (!providerMatchesUrl(wc.getURL(), provider)) {
      throw new Error(
        `Tab yang terbuka bukan ${provider.label} (host: ${hostFromUrl(wc.getURL()) || "tidak diketahui"}).`
      );
    }
    await this.assertSessionReady(wc, provider);
    this.active += 1;
    try {
      const baseline = await readLatestResponse(wc);
      const injected = await waitForAndEnterPrompt(wc, prompt, 25000);
      if (!injected) {
        throw new Error(`Kolom input chat ${provider.label} tidak ditemukan pada tab yang sedang aktif.`);
      }
      console.log(`[Director] response-wait provider=${provider.id} timeout=${timeoutMs} expectJson=${expectJson}`);
      const response = await waitForResponse(wc, timeoutMs, baseline, expectJson);
      console.log(`[Director] response-received provider=${provider.id} length=${response.length}`);
      if (!response.trim()) {
        throw new Error(`Sesi ${provider.label} tidak menghasilkan jawaban dalam batas waktu.`);
      }
      if (baseline.trim() && response.trim() === baseline.trim()) {
        throw new Error(`Tidak ada jawaban baru dari ${provider.label}; kemungkinan prompt tidak terkirim.`);
      }
      return response;
    } finally {
      this.active -= 1;
    }
  }

  /**
   * Execute in a persistent hidden window owned by the selected profile.
   * The window is kept alive briefly after generation so the provider can sync
   * the conversation to its server-side history before the renderer is closed.
   */
  public async generate(
    prompt: string,
    profileId: string,
    provider: DirectorProvider,
    timeoutMs = 90000
  ): Promise<string> {
    if (!profileId) throw new Error("Profil akun tidak tersedia untuk sesi browser.");
    if (!provider?.chatUrl) {
      throw new Error("Layanan LLM akun ini tidak memiliki URL yang valid. Buka Tab Web dan pastikan alamatnya benar.");
    }
    this.active += 1;
    try {
      const win = this.ensureWindow(profileId, provider);
      await this.ensureProviderPage(win, provider);
      await this.assertSessionReady(win.webContents, provider);
      const baseline = await readLatestResponse(win.webContents);
      const injected = await waitForAndEnterPrompt(win.webContents, prompt, 25000);
      if (!injected) {
        throw new Error(`Kolom input prompt ${provider.label} tidak ditemukan (halaman belum selesai memuat atau UI berubah).`);
      }
      const response = await waitForResponse(win.webContents, timeoutMs, baseline);
      if (!response.trim()) {
        throw new Error(`Sesi ${provider.label} tidak menghasilkan respons dalam batas waktu.`);
      }
      if (baseline.trim() && response.trim() === baseline.trim()) {
        throw new Error(`Tidak ada jawaban baru dari ${provider.label}; kemungkinan prompt tidak terkirim.`);
      }
      this.scheduleWindowCleanup(profileId, provider.id, win);
      return response;
    } finally {
      this.active -= 1;
    }
  }

  private ensureWindow(profileId: string, provider: DirectorProvider): BrowserWindow {
    const key = `${profileId}:${provider.id}`;
    const existing = this.windows.get(key);
    if (existing && !existing.win.isDestroyed()) {
      if (existing.cleanupTimer) clearTimeout(existing.cleanupTimer);
      existing.cleanupTimer = undefined;
      existing.lastUsed = Date.now();
      return existing.win;
    }

    const partition = partitionFor(profileId);
    try {
      if (electronSession && typeof electronSession.fromPartition === "function") {
        electronSession.fromPartition(partition);
      }
    } catch {}

    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 900,
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: false,
      },
    });

    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, url) => {
      // Allow provider pages and login redirects, but never local/script URLs.
      if (/^(file|javascript|vbscript|data):/i.test(url)) {
        event.preventDefault();
      }
    });

    const entry: HiddenSessionWindow = { win, lastUsed: Date.now() };
    this.windows.set(key, entry);
    win.on("closed", () => {
      if (entry.cleanupTimer) clearTimeout(entry.cleanupTimer);
      this.windows.delete(key);
    });
    return win;
  }

  private async ensureProviderPage(win: BrowserWindow, provider: DirectorProvider): Promise<void> {
    const wc = win.webContents;
    if (wc.isDestroyed()) throw new Error("Window sesi LLM sudah ditutup.");

    const currentUrl = wc.getURL();
    if (!providerMatchesUrl(currentUrl, provider)) {
      if (currentUrl && /accounts\.google\.com|signin|login|auth/i.test(currentUrl)) {
        this.assertNotLoginPage(currentUrl, provider);
      }
      await win.loadURL(provider.chatUrl);
      await waitForPageReady(wc, 20000);
    }

    const finalUrl = wc.getURL();
    this.assertNotLoginPage(finalUrl, provider);
    if (!providerMatchesUrl(finalUrl, provider)) {
      throw new Error(
        `Halaman ${provider.label} dialihkan ke host lain (${hostFromUrl(finalUrl) || finalUrl || "kosong"}).`
      );
    }
  }

  private assertNotLoginPage(url: string, provider: DirectorProvider): void {
    if (/accounts\.google\.com|signin|login|auth/i.test(url) && !providerMatchesUrl(url, provider)) {
      throw new Error(
        `Sesi ${provider.label} belum login. Buka Tab Web akun ini, login, lalu generate ulang.`
      );
    }
  }

  private async assertSessionReady(wc: WebContents, provider: DirectorProvider, timeoutMs = 12000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let lastState: { loginPrompt?: boolean; hasComposer?: boolean; url?: string } = {};
    while (Date.now() < deadline) {
      if (wc.isDestroyed()) throw new Error(`Tab ${provider.label} ditutup sebelum sesi siap.`);
      this.assertNotLoginPage(wc.getURL(), provider);
      try {
        const state = await wc.executeJavaScript(`(() => {
          const text = (document.body && document.body.innerText) || '';
          const composer = document.querySelector(
            '#prompt-textarea, div.ProseMirror[contenteditable="true"], rich-textarea .ql-editor[contenteditable="true"], ' +
            'div[contenteditable="true"][role="textbox"], textarea[placeholder*="message" i], textarea[placeholder*="ask" i]'
          );
          const loginPrompt = /log in to unlock|continue with google|sign in to continue|masuk untuk melanjutkan/i.test(text) && !composer;
          return { loginPrompt, hasComposer: Boolean(composer), url: location.href };
        })()`, true);
        lastState = state || {};
        if (lastState.loginPrompt) {
          throw new Error(`Sesi ${provider.label} belum login. Buka Tab Web akun ini, login, lalu generate ulang.`);
        }
        if (lastState.hasComposer) return;
      } catch (error: any) {
        if (String(error?.message || "").includes("belum login")) throw error;
      }
      await delay(500);
    }
    if (lastState.loginPrompt) {
      throw new Error(`Sesi ${provider.label} belum login. Buka Tab Web akun ini, login, lalu generate ulang.`);
    }
    throw new Error(`Kolom input chat ${provider.label} tidak ditemukan pada tab yang sedang aktif.`);
  }

  private scheduleWindowCleanup(profileId: string, providerId: string, win: BrowserWindow): void {
    const key = `${profileId}:${providerId}`;
    const entry = this.windows.get(key);
    if (!entry || entry.win !== win || win.isDestroyed()) return;
    if (entry.cleanupTimer) clearTimeout(entry.cleanupTimer);
    const usedAt = Date.now();
    entry.lastUsed = usedAt;
    entry.cleanupTimer = setTimeout(() => {
      const latest = this.windows.get(key);
      if (!latest || latest.win !== win) return;
      if (latest.lastUsed !== usedAt) return;
      if (!win.isDestroyed()) win.destroy();
    }, 120000);
    if (typeof entry.cleanupTimer.unref === "function") entry.cleanupTimer.unref();
  }

  public closeAll(): void {
    for (const entry of this.windows.values()) {
      if (entry.cleanupTimer) clearTimeout(entry.cleanupTimer);
      if (!entry.win.isDestroyed()) entry.win.destroy();
    }
    this.windows.clear();
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForPageReady(wc: WebContents, timeoutMs = 20000): Promise<void> {
  if (!wc || wc.isDestroyed()) return;
  if (!wc.isLoading()) {
    await delay(2000);
    return;
  }
  return new Promise<void>((resolve) => {
    let resolved = false;
    const finish = () => {
      if (!resolved) {
        resolved = true;
        setTimeout(resolve, 2000);
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    wc.once("did-finish-load", () => {
      clearTimeout(timer);
      finish();
    });
    wc.once("did-stop-loading", () => {
      clearTimeout(timer);
      finish();
    });
  });
}

/**
 * Universal chat input selector and injector.
 * Polls for the input element across common chat frameworks (Dola, ChatGPT, Gemini, Claude, Grok, DeepSeek).
 */
const COMPOSER_SELECTORS = [
  '#prompt-textarea',
  'div[id="prompt-textarea"]',
  'rich-textarea .ql-editor[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"]',
  'div.ProseMirror[contenteditable="true"]',
  'div[role="textbox"][contenteditable="true"]',
  'div[role="textbox"]',
  'div[contenteditable="true"]',
  '[contenteditable="true"]',
  'textarea[placeholder*="chat" i]',
  'textarea[placeholder*="tanya" i]',
  'textarea[placeholder*="message" i]',
  'textarea[placeholder*="ask" i]',
  'textarea[placeholder*="prompt" i]',
  'textarea[data-testid*="chat" i]',
  'textarea',
  'input[type="text"][placeholder*="message" i]',
  'input[type="text"]',
];

function composerLookupScript(): string {
  return `(() => {
    const selectors = ${JSON.stringify(COMPOSER_SELECTORS)};
    let el = null;
    let firstCandidate = null;
    for (const selector of selectors) {
      const candidates = Array.from(document.querySelectorAll(selector));
      if (!firstCandidate && candidates.length > 0) firstCandidate = candidates[0];
      const visible = candidates.find(c => {
        const rect = c.getBoundingClientRect();
        return rect.width > 20 && rect.height > 15;
      });
      if (visible) { el = visible; break; }
    }
    // A provider tab hidden behind Director can report a zero-sized rect while
    // the DOM is alive. Fall back to the first candidate so native insertion
    // can still target the composer.
    return el || firstCandidate;
  })()`;
}

async function waitForAndEnterPrompt(wc: WebContents, prompt: string, maxWaitMs = 25000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  const literal = JSON.stringify(prompt);

  const focusScript = `(() => {
    const el = ${composerLookupScript()};
    if (!el) return false;
    try {
      el.focus();
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        el.select?.();
      } else {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      return true;
    } catch { return false; }
  })()`;

  let focused = false;
  while (Date.now() < deadline) {
    if (wc.isDestroyed()) return false;
    try {
      focused = Boolean(await wc.executeJavaScript(focusScript, true));
      if (focused) break;
    } catch {}
    await delay(750);
  }
  if (!focused) return false;

  // Prefer DOM insertion when the provider page is visible: ProseMirror
  // accepts execCommand/insertText and the provider sees a normal edit. Native
  // wc.insertText is kept only as a fallback for a hidden surface.
  const fillScript = `(() => {
    const el = ${composerLookupScript()};
    if (!el) return false;
    const text = ${literal};
    try {
      el.focus();
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        setter ? setter.call(el, text) : (el.value = text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        selection?.removeAllRanges();
        selection?.addRange(range);
        let inserted = false;
        try { inserted = document.execCommand('insertText', false, text); } catch {}
        if (!inserted) {
          el.innerText = text;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      return true;
    } catch { return false; }
  })()`;

  const isFilled = () => wc.executeJavaScript(`(() => {
    const el = ${composerLookupScript()};
    if (!el) return false;
    const value = el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' ? el.value : (el.innerText || el.textContent || '');
    return String(value || '').trim().length > 0;
  })()`, true).catch(() => false);

  await wc.executeJavaScript(fillScript, true).catch(() => false);
  await delay(250);
  let filled = Boolean(await isFilled());

  if (!filled) {
    try {
      wc.focus();
      wc.insertText(prompt);
    } catch {}
    await delay(350);
    filled = Boolean(await isFilled());
  }

  // Click the provider's send control after the editor state has settled.
  const sendScript = `(() => {
    const sendSelectors = [
      'button[data-testid="chat_input_send_button"]',
      'button[data-testid*="send" i]',
      'button[aria-label*="send" i]',
      'button[aria-label*="kirim" i]',
      'button[title*="send" i]',
      'button[title*="kirim" i]',
      'button.send-button',
      'button[type="submit"]',
    ];
    let sendBtn = null;
    for (const s of sendSelectors) {
      const btn = document.querySelector(s);
      if (btn && !btn.disabled) { sendBtn = btn; break; }
    }
    if (!sendBtn) {
      const buttons = Array.from(document.querySelectorAll('button'));
      sendBtn = buttons.find((button) => {
        const label = (button.getAttribute('aria-label') || button.getAttribute('data-testid') || button.textContent || '').toLowerCase();
        return /send|kirim|submit|send-button/.test(label) && !button.disabled;
      });
    }
    if (sendBtn) { sendBtn.click(); return true; }
    const el = ${composerLookupScript()};
    if (!el) return false;
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    return true;
  })()`;
  try {
    await wc.executeJavaScript(sendScript, true);
  } catch {}
  return true;
}

async function readLatestResponse(wc: WebContents): Promise<string> {
  if (!wc || wc.isDestroyed()) return "";
  const script = responseScript();
  try {
    return String(await wc.executeJavaScript(script, true)).trim();
  } catch {
    return "";
  }
}

function responseScript(): string {
  return `(() => {
    const selectors = [
      '[data-testid="receive_message"]',
      '[data-testid="message-block-container"]',
      '[class*="receiveMessage" i]',
      '[data-testid="message_text_content"]',
      'message-content',
      '.model-response-text',
      '[data-message-author-role="assistant"]',
      '[data-testid*="assistant" i]',
      'article[data-testid*="conversation" i]',
      'div[class*="assistant" i]',
      'div[class*="model" i]',
      'div[class*="response" i]',
      'div[class*="bot" i]',
      'div[class*="chat-message" i]',
      'div[class*="bubble" i]',
      '.markdown',
      '.prose',
      'article'
    ];
    let nodes = [];
    for (const sel of selectors) {
      const found = Array.from(document.querySelectorAll(sel));
      if (found.length > 0) {
        nodes = found;
        break;
      }
    }
    const last = nodes[nodes.length - 1];
    return last ? (last.innerText || last.textContent || '').trim() : '';
  })()`;
}

/**
 * Universal response monitor.
 * Waits for a response that differs from the pre-send baseline, then requires
 * it to be stable for several polls (streaming complete).
 */
function looksCompleteJson(text: string): boolean {
  const value = String(text || "").trim();
  // Dola appends its action bar (e.g. "Today 17:14") inside the message node.
  // Parse the outermost JSON payload instead of requiring the node to end at }.
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) return false;
  try {
    JSON.parse(value.slice(start, end + 1));
    return true;
  } catch {
    return false;
  }
}

async function waitForResponse(
  wc: WebContents,
  timeoutMs: number,
  baseline = "",
  expectJson = false
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let previous = "";
  let stable = 0;
  const normalizedBaseline = baseline.trim();

  // Give the model a moment to start streaming before the first check.
  await delay(3000);

  while (Date.now() < deadline) {
    if (wc.isDestroyed()) throw new Error("Jendela/Tab sesi LLM ditutup sebelum jawaban diterima.");
    try {
      const text: string = String(await wc.executeJavaScript(responseScript(), true)).trim();
      if (text && text.length > 30 && text !== normalizedBaseline) {
        if (text === previous) {
          stable += 1;
        } else {
          stable = 0;
        }
        if (stable >= 3 && (!expectJson || looksCompleteJson(text))) {
          console.log(
            `[Director] response accepted len=${text.length} json=${looksCompleteJson(text)} expectJson=${expectJson}`
          );
          return text;
        }
      } else {
        stable = 0;
      }
      previous = text;
    } catch {}
    await delay(1200);
  }
  return previous === normalizedBaseline ? "" : previous;
}

export const directorLlmSession = new DirectorLlmSession();
