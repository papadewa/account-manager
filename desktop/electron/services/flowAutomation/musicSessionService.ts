/**
 * musicSessionService.ts
 *
 * Main-process Flow Music session control. The visible canvas <webview> is a
 * separate guest renderer; inspecting it from the UI can hang when the guest is
 * still on about:blank. This service resolves the registered guest WebContents
 * and performs all navigation/click steps with explicit timeouts.
 */

import { canvasWebviewRegistry } from "./canvasWebviewRegistry.js";

const FLOW_MUSIC_HOME = "https://flowmusic.app/";
const FLOW_MUSIC_AUTH = "https://flowmusic.app/auth?login=true&redirectUrl=%2F";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function safeLoad(wc: any, url: string, timeoutMs = 8000): Promise<boolean> {
  if (!wc || wc.isDestroyed?.()) return false;
  try {
    await Promise.race([
      Promise.resolve(wc.loadURL(url)).then(() => true).catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
    ]);
    return true;
  } catch {
    return false;
  }
}

async function safeExecute<T = any>(wc: any, script: string, timeoutMs = 5000): Promise<T | null> {
  if (!wc || wc.isDestroyed?.()) return null;
  try {
    return await Promise.race([
      wc.executeJavaScript(script, true) as Promise<T>,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

interface PageState {
  url: string;
  bodyLength: number;
  hasLogin: boolean;
  isAuthPage: boolean;
  isGoogleAuth: boolean;
  accountCandidates: Array<{ text: string; id: string }>;
}

function readStateScript(): string {
  return `
    (function() {
      const url = location.href || '';
      const body = document.body ? document.body.innerText : '';
      const buttons = Array.from(document.querySelectorAll('button,a')).map((el) => ({
        text: (el.innerText || '').trim().toLowerCase(),
        aria: (el.getAttribute('aria-label') || '').toLowerCase(),
      }));
      const loginButton = buttons.find((b) =>
        ['log in', 'sign in', 'masuk', 'daftar', 'sign up'].includes(b.text) ||
        /log in|sign in|masuk/i.test(b.aria)
      );
      const accountCandidates = Array.from(document.querySelectorAll('[data-identifier], [data-authuser], [data-email], div[role="link"], li, a'))
        .map((el) => ({
          text: (el.innerText || '').trim().slice(0, 120),
          id: el.getAttribute('data-identifier') || el.getAttribute('data-email') || '',
        }))
        .filter((item) => item.id || item.text.includes('@'))
        .slice(0, 20);
      return {
        url,
        bodyLength: body.trim().length,
        hasLogin: !!loginButton,
        isAuthPage: /\\/auth(\\?|$)/i.test(url),
        isGoogleAuth: /accounts\\.google\\.(com|co)/i.test(url),
        accountCandidates,
      };
    })();
  `;
}

async function readState(wc: any): Promise<PageState | null> {
  // Never execute a script against a guest that is still committing a
  // navigation; doing so can wedge the guest on about:blank.
  if (wc?.isLoading?.()) {
    await delay(1800);
    if (wc.isLoading?.()) return null;
  }
  const state = await safeExecute<PageState>(wc, readStateScript(), 5000);
  if (!state || typeof state.url !== "string") return null;
  return state;
}

async function readGoogleEmail(accountId: string): Promise<string> {
  const flowWc = canvasWebviewRegistry.resolve(accountId, "google_flow");
  if (!flowWc) return "";
  const result = await safeExecute<{ email?: string }>(flowWc, `
    (function() {
      const nodes = Array.from(document.querySelectorAll('[aria-label*="Akun Google" i], [aria-label*="Google Account" i]'));
      for (const node of nodes) {
        const label = node.getAttribute('aria-label') || '';
        const email = (label.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/) || [])[0] || '';
        if (email) return { email };
      }
      const text = document.body ? document.body.innerText : '';
      const email = (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/) || [])[0] || '';
      return { email };
    })();
  `, 4000);
  return result?.email || "";
}

async function clickGoogleAccount(wc: any, email: string): Promise<boolean> {
  const clicked = await safeExecute<boolean>(wc, `
    (function() {
      const email = ${JSON.stringify(email)};
      const rows = Array.from(document.querySelectorAll('[data-identifier], [data-authuser], [data-email], div[role="link"], li, a'));
      const target = rows.find((el) => {
        const id = el.getAttribute('data-identifier') || el.getAttribute('data-email') || '';
        return email && id.toLowerCase() === email.toLowerCase();
      }) || rows.find((el) => email && (el.innerText || '').toLowerCase().includes(email.toLowerCase())) ||
        rows.find((el) => el.getAttribute('data-identifier'));
      if (!target) return false;
      target.click();
      return true;
    })();
  `, 4000);
  return !!clicked;
}

export interface MusicSessionState {
  available: boolean;
  state: "logged-in" | "login-required" | "auth-pending" | "unresponsive" | "unavailable" | "error";
  googleEmail?: string;
  url?: string;
  error?: string;
}

export async function inspectMusicSession(accountId: string): Promise<MusicSessionState> {
  const wc = canvasWebviewRegistry.resolve(accountId, "google_flow_music");
  if (!wc) {
    return { available: false, state: "unavailable", error: "Node Flow Music belum terpasang." };
  }
  const state = await readState(wc);
  if (!state) {
    return { available: true, state: "unresponsive", url: wc.getURL?.() || "", error: "Webview Flow Music belum merespons." };
  }
  const email = await readGoogleEmail(accountId);
  if (state.isGoogleAuth) {
    return { available: true, state: "auth-pending", googleEmail: email, url: state.url };
  }
  if (state.isAuthPage) {
    return {
      available: true,
      state: state.bodyLength < 20 ? "auth-pending" : "login-required",
      googleEmail: email,
      url: state.url,
    };
  }
  if (state.hasLogin) {
    return { available: true, state: "login-required", googleEmail: email, url: state.url };
  }
  return { available: true, state: "logged-in", googleEmail: email, url: state.url };
}

export async function autoLoginMusic(accountId: string): Promise<MusicSessionState> {
  const wc = canvasWebviewRegistry.resolve(accountId, "google_flow_music");
  if (!wc) {
    return { available: false, state: "unavailable", error: "Node Flow Music belum terpasang." };
  }

  const email = await readGoogleEmail(accountId);
  if (wc.isLoading?.()) await delay(2500);
  let state = await readState(wc);

  // A new guest can sit on about:blank until the first explicit navigation.
  if (!state) {
    console.log(`[MusicSession] Guest belum merespons, memuat ulang Flow Music (${accountId})`);
    await safeLoad(wc, FLOW_MUSIC_HOME, 8000);
    await delay(3500);
    state = await readState(wc);
  }
  if (!state) {
    return { available: true, state: "unresponsive", googleEmail: email, error: "Webview Flow Music tidak merespons setelah dimuat ulang." };
  }

  // Some Electron guest views report the intended URL from getURL() while the
  // document itself is still about:blank. Force one reload before giving up.
  if (!/^https?:/i.test(state.url || "")) {
    console.log(`[MusicSession] Guest masih ${state.url || "kosong"}, memaksa reload (${accountId})`);
    try { wc.reload(); } catch { await safeLoad(wc, FLOW_MUSIC_HOME, 8000); }
    await delay(3500);
    state = await readState(wc);
  }
  if (!state) {
    return { available: true, state: "unresponsive", googleEmail: email, error: "Halaman Flow Music tetap kosong setelah dimuat ulang." };
  }

  if (state.isGoogleAuth) {
    await clickGoogleAccount(wc, email);
    await delay(2500);
    state = await readState(wc);
  }

  if (!state) {
    return { available: true, state: "unresponsive", googleEmail: email, error: "Halaman login Flow Music tidak merespons." };
  }

  if (state.hasLogin || state.isAuthPage) {
    console.log(`[MusicSession] Membuka login Flow Music untuk ${email || "akun aktif"} (${accountId})`);
    await safeLoad(wc, FLOW_MUSIC_AUTH, 9000);
    await delay(4500);
  }

  let blankSince: number | null = null;
  let homeRetryUsed = false;

  for (let attempt = 0; attempt < 22; attempt += 1) {
    state = await readState(wc);
    if (!state) {
      await delay(1200);
      continue;
    }

    if (state.isGoogleAuth) {
      await clickGoogleAccount(wc, email);
      await delay(2200);
      continue;
    }

    if (state.isAuthPage && state.bodyLength < 20) {
      if (blankSince == null) blankSince = Date.now();
      if (!homeRetryUsed && Date.now() - blankSince > 9000) {
        homeRetryUsed = true;
        await safeLoad(wc, FLOW_MUSIC_HOME, 8000);
        await delay(3000);
      }
      await delay(1200);
      continue;
    }
    blankSince = null;

    if (!state.hasLogin && !state.isAuthPage) {
      return { available: true, state: "logged-in", googleEmail: email, url: state.url };
    }

    await delay(1500);
  }

  return {
    available: true,
    state: "login-required",
    googleEmail: email,
    url: wc.getURL?.() || "",
    error: "Login Google belum selesai. Selesaikan login di node Flow Music atau buka Flow Music di tab browser.",
  };
}
