import fs from "fs";
import path from "path";
import { WebContents } from "electron";
import {
  hostFromUrl,
  isProviderLoggedOutUrl,
  providerMatchesUrl,
  resolveDirectorProvider,
  type DirectorProvider,
} from "./providerRegistry.js";

/**
 * Robust LLM Session Engine for Director.
 * Always drives a real account tab in Account Manager, preserving auth,
 * cookies, and chat history. It deliberately never opens a second hidden
 * window on the same profile: Dola/ChatGPT revoke a login when they see the
 * same account used by a concurrent invisible client.
 */
export type DirectorSessionAuthState = "authenticated" | "unauthenticated" | "unknown";

export interface DirectorSessionAuthResult {
  state: DirectorSessionAuthState;
  detail: string;
}

export class DirectorLlmSession {
  private active = 0;
  /** One generation at a time per tab: two prompts must never share a composer. */
  private tabQueues = new Map<number, Promise<void>>();

  public isBusy(): boolean {
    return this.active > 0;
  }

  public isTabBusy(wc: WebContents): boolean {
    return Boolean(wc && !wc.isDestroyed() && this.tabQueues.has(wc.id));
  }

  /**
   * Serialize work per WebContents. Director uses the user's real account tab,
   * so two stage revisions fired together would overwrite each other's prompt
   * and submit twice — which providers treat as abuse and answer with 401.
   */
  private async runExclusive<T>(wc: WebContents, task: () => Promise<T>): Promise<T> {
    const key = wc.id;
    const previous = this.tabQueues.get(key) || Promise.resolve();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.tabQueues.set(key, tail);
    await previous.catch(() => undefined);
    try {
      return await task();
    } finally {
      release();
      if (this.tabQueues.get(key) === tail) this.tabQueues.delete(key);
    }
  }

  /**
   * Same-origin, read-only auth probe. Returns "unauthenticated" only on hard
   * evidence (401/403, redirect to a login/logout path, or an explicit
   * no-session payload) so a provider without a session endpoint stays usable.
   */
  public async probeSessionAuth(
    wc: WebContents,
    provider?: DirectorProvider,
    timeoutMs = 15000
  ): Promise<DirectorSessionAuthResult> {
    if (!wc || wc.isDestroyed()) return { state: "unknown", detail: "tab unavailable" };
    try {
      const raw = await Promise.race([
        wc.executeJavaScript(provider?.id === "dola" ? dolaSessionProbeScript() : sessionProbeScript(), true),
        new Promise<DirectorSessionAuthResult>((resolve) =>
          setTimeout(() => resolve({ state: "unknown", detail: "probe timeout" }), timeoutMs)
        ),
      ]);
      const state = raw?.state;
      if (state === "authenticated" || state === "unauthenticated") {
        return { state, detail: String(raw?.detail || "") };
      }
      return { state: "unknown", detail: String(raw?.detail || "no session endpoint") };
    } catch (error: any) {
      return { state: "unknown", detail: String(error?.message || error) };
    }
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
    return this.runExclusive(wc, async () => {
      if (wc.isDestroyed()) throw new Error("Tab web LLM telah ditutup saat menunggu antrean.");
      // A tab created for this run starts on its group URL/about:blank and needs
      // a moment before its host belongs to the provider.
      await waitForProviderHost(wc, provider, 20000);
      if (!providerMatchesUrl(wc.getURL(), provider)) {
        throw new Error(
          `Tab yang terbuka bukan ${provider.label} (host: ${hostFromUrl(wc.getURL()) || "tidak diketahui"}).`
        );
      }
      this.assertNotLoginPage(wc.getURL(), provider);
      if (isProviderLoggedOutUrl(wc.getURL())) throw loggedOutError(provider, wc.getURL());
      // Providers run their own auth bootstrap after the document finishes
      // loading. Typing too early makes the chat request hit an
      // unauthenticated API; Dola answers 401 and reacts by wiping its login
      // (`/chat/?from_logout=1`), which logs the stored account out. Settle the
      // page BEFORE verifying the session: a composer is rendered long before
      // the auth round-trip finishes.
      await waitForPageSettled(wc);
      await this.assertSessionReady(wc, provider);
      this.active += 1;
      try {
        const baseline = await readLatestResponse(wc);
        const injected = await waitForAndEnterPrompt(wc, prompt, 25000);
        if (!injected.ok) {
          throw new Error(`Kolom input chat ${provider.label} tidak ditemukan pada tab yang sedang aktif.`);
        }
        if (!injected.submitted) {
          console.log(
            `[Director] prompt not submitted provider=${provider.id} composerLength=${injected.composerText.length}`
          );
          await persistSessionFailure(wc, provider, "prompt-not-submitted");
          throw new Error(
            `Prompt gagal terkirim ke ${provider.label}: teks masih tertahan di kotak chat. Buka Tab Web akun ini, kirim satu pesan manual, lalu generate ulang.`
          );
        }
        console.log(`[Director] response-wait provider=${provider.id} timeout=${timeoutMs} expectJson=${expectJson}`);
        const response = await waitForResponse(wc, timeoutMs, baseline, expectJson, provider);
        console.log(`[Director] response-received provider=${provider.id} length=${response.length}`);
        if (!response.trim()) {
          await persistSessionFailure(wc, provider, "empty-response");
          throw new Error(`Sesi ${provider.label} tidak menghasilkan jawaban dalam batas waktu.`);
        }
        if (baseline.trim() && response.trim() === baseline.trim()) {
          throw new Error(`Tidak ada jawaban baru dari ${provider.label}; kemungkinan prompt tidak terkirim.`);
        }
        return response;
      } finally {
        this.active -= 1;
      }
    });
  }

  private assertNotLoginPage(url: string, provider: DirectorProvider): void {
    if (/accounts\.google\.com|signin|login|auth/i.test(url) && !providerMatchesUrl(url, provider)) {
      throw new Error(
        `Sesi ${provider.label} belum login. Buka Tab Web akun ini, login, lalu generate ulang.`
      );
    }
  }

  private async assertSessionReady(
    wc: WebContents,
    provider: DirectorProvider,
    timeoutMs = provider.id === "dola" ? 20000 : 12000
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let lastState: { loginPrompt?: string; hasComposer?: boolean; url?: string; guestCta?: string } = {};
    let lastAuth: DirectorSessionAuthResult | null = null;
    while (Date.now() < deadline) {
      if (wc.isDestroyed()) throw new Error(`Tab ${provider.label} ditutup sebelum sesi siap.`);
      if (isProviderLoggedOutUrl(wc.getURL())) throw loggedOutError(provider, wc.getURL());
      this.assertNotLoginPage(wc.getURL(), provider);
      try {
        const state = await wc.executeJavaScript(`(() => {
          const text = ((document.body && document.body.innerText) || '').toLowerCase();
          const composer = document.querySelector(
            '#prompt-textarea, div.ProseMirror[contenteditable="true"], rich-textarea .ql-editor[contenteditable="true"], ' +
            'div[contenteditable="true"][role="textbox"], textarea[placeholder*="message" i], textarea[placeholder*="ask" i]'
          );
          // A composer alone does not prove a login: Dola keeps the same chat
          // box on its guest page, so sending there produced a 401 that made
          // Dola drop the whole session. Match every guest surface, not only a
          // plain "Log in" button (Google/Apple/email CTAs and promo copy).
          const guestTextMarkers = [
            'log in to unlock',
            'continue with google',
            'sign in with google',
            'sign in to continue',
            'log in to continue',
            'create an account to continue',
            'masuk untuk melanjutkan',
          ];
          const loginPrompt = guestTextMarkers.find((marker) => text.indexOf(marker) !== -1) || '';
          const guestLabels = [
            'log in',
            'login',
            'sign in',
            'signin',
            'masuk',
            'sign up',
            'signup',
            'daftar',
            'create account',
            'create an account',
            'continue with google',
            'sign in with google',
            'continue with email',
            'continue with apple',
          ];
          const isVisible = (el) => {
            const rect = el.getBoundingClientRect();
            const style = window.getComputedStyle(el);
            return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
          };
          const guestCta = Array.from(document.querySelectorAll('button, a, [role="button"]'))
            .filter(isVisible)
            .map((el) => (((el.innerText || el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).trim().toLowerCase().replace(/\\s+/g, ' ')))
            .filter(Boolean)
            .find((label) => guestLabels.indexOf(label) !== -1) || '';
          return { loginPrompt, hasComposer: Boolean(composer), url: location.href, guestCta };
        })()`, true);
        lastState = state || {};
        if (lastState.guestCta) {
          throw new Error(`Sesi ${provider.label} belum login (halaman menampilkan tombol "${lastState.guestCta}"). Buka Tab Web akun ini, login, lalu generate ulang.`);
        }
        if (lastState.loginPrompt) {
          throw new Error(`Sesi ${provider.label} belum login (halaman menampilkan "${lastState.loginPrompt}"). Buka Tab Web akun ini, login, lalu generate ulang.`);
        }
        if (lastState.hasComposer) {
          // Never type into a tab the provider will reject: one 401 makes Dola
          // wipe the login for the whole profile. Verify the session with a
          // same-origin probe first and stop before injecting the prompt.
          const auth = await this.probeSessionAuth(wc, provider);
          lastAuth = auth;
          if (auth.state === "unauthenticated") {
            // Dola answers with X-Tt-Agw-Login: 0 while its silent Google
            // re-login is still finishing. Give that flow a moment instead of
            // sending a prompt that would make Dola kick the account.
            if (provider.id === "dola" && Date.now() + 1500 < deadline) {
              console.log(
                `[Director] dola-session-not-ready detail=${auth.detail} (menunggu login selesai)`
              );
              await delay(1500);
              continue;
            }
            throw new Error(
              `Sesi ${provider.label} tidak valid/kedaluwarsa (${auth.detail}). Prompt tidak dikirim agar login tidak terhapus (logout). Selesaikan login di Tab Web akun ini, lalu generate ulang.`
            );
          }
          console.log(
            `[Director] auth-probe provider=${provider.id} state=${auth.state}${auth.detail ? ` detail=${auth.detail}` : ""}`
          );
          return;
        }
      } catch (error: any) {
        if (/belum login|tidak valid/.test(String(error?.message || ""))) throw error;
      }
      await delay(500);
    }
    if (lastAuth?.state === "unauthenticated") {
      throw new Error(
        `Sesi ${provider.label} tidak valid/kedaluwarsa (${lastAuth.detail}). Prompt tidak dikirim agar login tidak terhapus (logout). Selesaikan login di Tab Web akun ini, lalu generate ulang.`
      );
    }
    if (lastState.loginPrompt) {
      throw new Error(`Sesi ${provider.label} belum login. Buka Tab Web akun ini, login, lalu generate ulang.`);
    }
    throw new Error(`Kolom input chat ${provider.label} tidak ditemukan pada tab yang sedang aktif.`);
  }
}

/**
 * Dola (Doubao/Cici) marks every /alice response with X-Tt-Agw-Login: 0 once
 * the account session is kicked/expired. The web client reacts by navigating
 * to /chat/?from_logout=1 and wiping the login, so Director must check this
 * with its own fetch (which bypasses Dola's interceptor) BEFORE typing.
 * /alice/conversation/list is read-only and returns code 0 only when the
 * session cookie is still valid.
 */
function dolaSessionProbeScript(): string {
  return `(async () => {
  let response;
  try {
    response = await fetch('/alice/conversation/list', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'follow',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'agw-js-conv': 'str',
      },
      body: JSON.stringify({ size: 5 }),
    });
  } catch (error) {
    return { state: 'unknown', detail: 'network ' + String((error && error.name) || error) };
  }
  const loginHeader = response.headers.get('x-tt-flow-login') || response.headers.get('x-tt-agw-login') || '';
  let body = null;
  try { body = await response.json(); } catch {}
  const code = body && typeof body.code === 'number' ? body.code : null;
  const message = (body && (body.msg || body.message)) ? String(body.msg || body.message) : '';
  // Measured on a live profile: a kicked session answers
  // {code:710012001,msg:"Session expired..."} with X-Tt-Agw-Login: 0, while a
  // valid one answers {code:0} with X-Tt-Agw-Login: 1. Either signal alone is
  // treated as logout, so a half-finished silent re-login can never receive a
  // prompt (that is what makes Dola wipe the login for the whole profile).
  if (response.status === 401 || response.status === 403) {
    return {
      state: 'unauthenticated',
      detail: 'dola HTTP ' + response.status + (loginHeader ? ' login header=' + loginHeader : '') + (code !== null ? ' code=' + code : '') + (message ? ' ' + message : ''),
    };
  }
  if (loginHeader === '0') {
    return {
      state: 'unauthenticated',
      detail: 'dola login header=0' + (code !== null ? ' code=' + code : '') + (message ? ' ' + message : ''),
    };
  }
  if (code !== null && code !== 0) {
    return {
      state: 'unauthenticated',
      detail: 'dola code=' + code + (message ? ' ' + message : '') + (loginHeader ? ' login header=' + loginHeader : ''),
    };
  }
  if (response.status === 200 && code === 0) {
    return { state: 'authenticated', detail: 'conversation/list code=0 login header=' + (loginHeader || 'none') };
  }
  return { state: 'unknown', detail: 'HTTP ' + response.status + (code !== null ? ' code=' + code : '') };
})()`;
}

/**
 * Same-origin, read-only session probe used before any prompt is injected.
 * Only hard evidence counts as "unauthenticated" so providers without a
 * session endpoint (or endpoints that 404) keep working.
 */
function sessionProbeScript(): string {
  return `(async () => {
  const timeoutSignal = (ms) => {
    try { return AbortSignal.timeout(ms); } catch {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    }
  };
  const endpoints = ['/api/auth/session', '/api/auth/me', '/api/me', '/api/user', '/api/session', '/api/v1/me'];
  const loginSegments = ['/login', '/signin', '/sign-in', '/logout', '/signout', '/sign-out'];
  const deadline = Date.now() + 8000;
  const seen = [];
  for (const path of endpoints) {
    if (Date.now() > deadline) break;
    let response;
    try {
      response = await fetch(path, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        redirect: 'follow',
        headers: { accept: 'application/json' },
        signal: timeoutSignal(3000),
      });
    } catch (error) {
      seen.push({ path, error: String((error && error.name) || error) });
      continue;
    }
    let finalPath = '';
    try {
      const parsed = new URL(response.url);
      finalPath = parsed.pathname || '';
    } catch {}
    seen.push({ path, status: response.status, finalPath });
    const normalizedFinal = finalPath.toLowerCase();
    if (normalizedFinal && normalizedFinal !== path.toLowerCase()) {
      const redirectedToLogin = loginSegments.some((segment) => normalizedFinal.indexOf(segment) !== -1);
      if (redirectedToLogin) return { state: 'unauthenticated', detail: path + ' -> ' + finalPath };
    }
    if (response.status === 401 || response.status === 403) {
      return { state: 'unauthenticated', detail: path + ' HTTP ' + response.status };
    }
    if (response.status !== 200) continue;
    let body = null;
    try { body = await response.json(); } catch { continue; }
    if (!body || typeof body !== 'object') continue;
    if (body.authenticated === false || body.isAuthenticated === false || body.loggedIn === false || body.isLoggedIn === false) {
      return { state: 'unauthenticated', detail: path + ' reports no session' };
    }
    const user = body.user || body.account || (body.session && body.session.user) || (body.data && body.data.user);
    if (user) return { state: 'authenticated', detail: path + ' user' };
    if (path === '/api/auth/session' && Object.keys(body).length === 0) {
      return { state: 'unauthenticated', detail: path + ' empty session' };
    }
  }
  return { state: 'unknown', detail: JSON.stringify(seen).slice(0, 600) };
})()`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wait until the provider page stopped fetching and finished loading.
 * Dola/ChatGPT mint their session right after hydration; a prompt injected
 * during that window is rejected with 401, and Dola treats 401 as "session
 * expired" and signs the account out.
 */
async function waitForPageSettled(wc: WebContents, timeoutMs = 15000): Promise<void> {
  if (!wc || wc.isDestroyed()) return;
  const deadline = Date.now() + timeoutMs;
  let previousResources = -1;
  let stable = 0;
  while (Date.now() < deadline) {
    if (!wc || wc.isDestroyed()) return;
    let state: { readyState?: string; resources?: number } = {};
    try {
      state = await wc.executeJavaScript(
        `(() => ({
          readyState: document.readyState,
          resources: performance.getEntriesByType('resource').length,
        }))()`,
        true
      );
    } catch {
      return;
    }
    const resources = typeof state?.resources === "number" ? state.resources : -1;
    if (state?.readyState === "complete" && resources === previousResources) {
      stable += 1;
      if (stable >= 3) {
        // One extra beat for the auth/token round-trip to commit.
        await delay(800);
        return;
      }
    } else {
      stable = 0;
    }
    previousResources = resources;
    await delay(500);
  }
}

/** Wait until the tab actually navigated to the provider host. */
async function waitForProviderHost(
  wc: WebContents,
  provider: DirectorProvider,
  timeoutMs = 20000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!wc || wc.isDestroyed()) return false;
    if (providerMatchesUrl(wc.getURL(), provider)) return true;
    await delay(400);
  }
  return Boolean(wc && !wc.isDestroyed() && providerMatchesUrl(wc.getURL(), provider));
}

function loggedOutError(provider: DirectorProvider, url: string): Error {
  const where = hostFromUrl(url) || url || "halaman login";
  return new Error(
    `Sesi ${provider.label} sudah logout (${where}). Login ulang di Tab Web akun ini, lalu generate ulang.`
  );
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

async function waitForAndEnterPrompt(
  wc: WebContents,
  prompt: string,
  maxWaitMs = 25000
): Promise<{ ok: boolean; submitted: boolean; composerText: string }> {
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
    if (wc.isDestroyed()) return { ok: false, submitted: false, composerText: "" };
    try {
      focused = Boolean(await wc.executeJavaScript(focusScript, true));
      if (focused) break;
    } catch {}
    await delay(750);
  }
  if (!focused) return { ok: false, submitted: false, composerText: "" };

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

  // Click the provider's send control, then prove the message actually left the
  // composer. Dola/ProseMirror can accept injected text while the send button is
  // still disabled; without this check that looked like a 120s empty timeout.
  await submitPrompt(wc);
  let submitted = await waitForPromptSubmitted(wc, 8000);
  if (!submitted) {
    console.log("[Director] submit retry via native Enter");
    pressEnter(wc);
    submitted = await waitForPromptSubmitted(wc, 4000);
  }
  if (!submitted) {
    console.log("[Director] submit retry via send control");
    await submitPrompt(wc);
    submitted = await waitForPromptSubmitted(wc, 4000);
  }
  const composerText = (await readComposerText(wc)) || "";
  return { ok: true, submitted, composerText };
}

async function submitPrompt(wc: WebContents): Promise<boolean> {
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
    return Boolean(await wc.executeJavaScript(sendScript, true));
  } catch {
    return false;
  }
}

function pressEnter(wc: WebContents): void {
  try {
    wc.sendInputEvent({ type: "keyDown", keyCode: "Enter" } as any);
    wc.sendInputEvent({ type: "keyUp", keyCode: "Enter" } as any);
  } catch {}
}

/** Composer text after injection; null when the composer is not on the page. */
async function readComposerText(wc: WebContents): Promise<string | null> {
  if (!wc || wc.isDestroyed()) return null;
  try {
    const value = await wc.executeJavaScript(`(() => {
      const el = ${composerLookupScript()};
      if (!el) return null;
      return el.tagName === 'TEXTAREA' || el.tagName === 'INPUT'
        ? (el.value || '')
        : (el.innerText || el.textContent || '');
    })()`, true);
    return value === null || value === undefined ? null : String(value).trim();
  } catch {
    return null;
  }
}

async function waitForPromptSubmitted(wc: WebContents, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (wc.isDestroyed()) return false;
    const text = await readComposerText(wc);
    // An empty composer means the provider took the message.
    if (text === "") return true;
    await delay(400);
  }
  return false;
}

/**
 * Describe what the provider page actually shows. Used when a generation times
 * out so the log explains why instead of only reporting an empty answer.
 */
async function describePage(wc: WebContents): Promise<string> {
  if (!wc || wc.isDestroyed()) return "{\"state\":\"webContents destroyed\"}";
  const script = `(() => {
    const el = ${composerLookupScript()};
    const composerText = el
      ? (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' ? (el.value || '') : (el.innerText || el.textContent || ''))
      : '';
    const labels = Array.from(document.querySelectorAll('button'))
      .map((b) => (b.getAttribute('aria-label') || b.getAttribute('data-testid') || b.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30))
      .filter(Boolean)
      .slice(0, 20);
    const body = (document.body && document.body.innerText) || '';
    return JSON.stringify({
      url: location.href,
      title: document.title,
      hasComposer: Boolean(el),
      composerLength: String(composerText).trim().length,
      messageNodes: document.querySelectorAll('[class*="message" i]').length,
      buttons: labels,
      bodyLength: body.length,
      bodyHead: body.slice(0, 500),
    });
  })()`;
  try {
    return String(await wc.executeJavaScript(script, true));
  } catch (error: any) {
    return `{"probeError":${JSON.stringify(String(error?.message || error))}}`;
  }
}

/**
 * Save the real page state (text probe + screenshot) whenever a session run
 * fails, so Data/logs/director explains the failure afterwards.
 */
async function persistSessionFailure(wc: WebContents, provider: DirectorProvider, reason: string): Promise<void> {
  try {
    const dataRoot = path.join(process.env.PORTABLE_EXECUTABLE_DIR || process.cwd(), "Data");
    const logsDir = path.join(dataRoot, "logs", "director");
    fs.mkdirSync(logsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const probe = await describePage(wc);
    console.log(`[Director] page probe provider=${provider.id} reason=${reason} ${probe}`);
    const base = path.join(logsDir, `session-${provider.id}-${stamp}`);
    fs.writeFileSync(
      `${base}.txt`,
      `# Director session failure\nprovider: ${provider.id}\nreason: ${reason}\n\n${probe}\n`,
      "utf-8"
    );
    try {
      const image = await wc.capturePage();
      fs.writeFileSync(`${base}.png`, image.toPNG());
    } catch (captureError: any) {
      console.log(`[Director] screenshot failed: ${captureError?.message || captureError}`);
    }
    console.log(`[Director] session failure saved to ${base}.txt`);
  } catch (error: any) {
    console.log(`[Director] failed to save session failure: ${error?.message || error}`);
  }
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
    // Walk selectors in priority order and return the last NON-EMPTY node.
    // ChatGPT keeps an empty assistant container as the last match while a
    // reply streams in (and after it settles), so taking the last node blindly
    // reported a finished answer as 0 characters.
    for (const sel of selectors) {
      const found = Array.from(document.querySelectorAll(sel));
      if (found.length === 0) continue;
      for (let i = found.length - 1; i >= 0; i--) {
        const text = (found[i].innerText || found[i].textContent || '').trim();
        if (text) return text;
      }
    }
    return '';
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
  expectJson = false,
  provider?: DirectorProvider
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let previous = "";
  let stable = 0;
  const normalizedBaseline = baseline.trim();

  // Give the model a moment to start streaming before the first check.
  await delay(3000);

  while (Date.now() < deadline) {
    if (wc.isDestroyed()) throw new Error("Jendela/Tab sesi LLM ditutup sebelum jawaban diterima.");
    // A provider that expires the login mid-request navigates to its logout
    // page instead of answering. Fail in seconds with the real reason instead
    // of burning the whole timeout and reporting an empty response.
    const currentUrl = wc.getURL();
    if (isProviderLoggedOutUrl(currentUrl)) {
      console.log(`[Director] session logged out provider=${provider?.id || "unknown"} url=${currentUrl}`);
      throw loggedOutError(
        provider || { id: "provider", label: "sesi browser", chatUrl: currentUrl, hosts: [] },
        currentUrl
      );
    }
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
  console.log(
    `[Director] response-timeout provider=${provider?.id || "unknown"} baselineLength=${normalizedBaseline.length} lastLength=${previous.length} ${await describePage(wc)}`
  );
  return previous === normalizedBaseline ? "" : previous;
}

export const directorLlmSession = new DirectorLlmSession();
