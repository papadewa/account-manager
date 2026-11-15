/**
 * musicPageAgent.ts
 *
 * Phase 15F: Direct in-page browser automation agent for Google Flow Music / MusicFX.
 * Drives the visible Flow Music canvas <webview> (or the FlowSessionManager
 * background worker as fallback). Clearly separates live browser DOM automation
 * from the deterministic test mock harness.
 */

import { MusicFXPromptPayload, MusicGenerationState } from "./musicAutomationTypes.js";

export interface MusicPageAgentEvidence {
  timestamp: number;
  prompt: string;
  submissionId: string;
  foundSelector?: string;
  audioUrl?: string;
}

export type MusicMockProviderFn = (
  payload: MusicFXPromptPayload
) => Promise<{ success: boolean; audioBuffer?: Buffer; error?: string }>;

export class MusicPageAgent {
  private mockProvider: MusicMockProviderFn | null = null;

  /**
   * Registers a deterministic mock provider for tests or quota-safe execution.
   */
  public setMockProvider(provider: MusicMockProviderFn | null): void {
    this.mockProvider = provider;
  }

  public isMockActive(): boolean {
    return this.mockProvider !== null;
  }

  /**
   * Submits prompt to MusicFX page via WebContents script injection.
   */
  public async submitPrompt(
    webContents: any,
    payload: MusicFXPromptPayload
  ): Promise<{ success: boolean; submissionId?: string; error?: string; evidence?: MusicPageAgentEvidence }> {
    if (this.mockProvider) {
      const subId = `music_sub_${Date.now()}`;
      return {
        success: true,
        submissionId: subId,
        evidence: {
          timestamp: Date.now(),
          prompt: payload.prompt,
          submissionId: subId,
          foundSelector: "MOCK_PROVIDER_PROMPT_INPUT",
        },
      };
    }

    if (!webContents || webContents.isDestroyed?.()) {
      return { success: false, error: "WEBCONTENTS_DESTROYED: WebContents worker sesi tidak tersedia." };
    }

    const escapedPrompt = JSON.stringify(payload.prompt);

    const script = `
      (function() {
        try {
          const selectors = [
            'textarea[aria-label*="Chat message" i]',
            'textarea[placeholder*="create" i]',
            'textarea[placeholder*="create" i]',
            'textarea[placeholder*="describe" i]',
            'textarea[placeholder*="music" i]',
            'textarea[aria-label*="prompt" i]',
            'input[placeholder*="music" i]',
            '[contenteditable="true"]',
            'textarea'
          ];
          let inputEl = null;
          let matchedSel = '';
          for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (el) { inputEl = el; matchedSel = sel; break; }
          }

          if (!inputEl) {
            return { success: false, error: 'PROMPT_INPUT_NOT_FOUND: Elemen input prompt MusicFX tidak ditemukan di DOM.' };
          }

          if (inputEl.tagName === 'INPUT' || inputEl.tagName === 'TEXTAREA') {
            const proto = inputEl.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
            setter.call(inputEl, ${escapedPrompt});
            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
            inputEl.dispatchEvent(new Event('change', { bubbles: true }));
          } else {
            inputEl.focus();
            inputEl.innerText = ${escapedPrompt};
            inputEl.dispatchEvent(new InputEvent('input', { bubbles: true, data: ${escapedPrompt}, inputType: 'insertText' }));
          }

          return {
            success: true,
            matchedSelector: matchedSel,
            timestamp: Date.now()
          };
        } catch (e) {
          return { success: false, error: e.message };
        }
      })();
    `;

    try {
      const res = await webContents.executeJavaScript(script);
      if (!res || !res.success) {
        return { success: false, error: res?.error || "Gagal menginjeksi prompt ke dalam halaman MusicFX." };
      }

      // Flow Music's chat composer ignores synthetic .click() in some builds,
      // so submit with a trusted CDP mouse click on the Send control.
      await new Promise((r) => setTimeout(r, 350));
      const sendRect = await this.findSendButtonRect(webContents);
      let submitted = sendRect ? await this.trustedClick(webContents, sendRect.x, sendRect.y) : false;

      if (!submitted) {
        // Fallbacks: in-page click, then Enter from the composer.
        const fallback = await webContents.executeJavaScript(`
          (function() {
            const selectors = [
              'button[aria-label*="Send message" i]',
              'button[aria-label*="send" i]',
              'button[data-testid*="send" i]',
              'button[type="submit"]'
            ];
            let btn = null;
            for (const sel of selectors) {
              const b = document.querySelector(sel);
              if (b && !b.disabled) { btn = b; break; }
            }
            if (!btn) {
              btn = Array.from(document.querySelectorAll('button')).find(
                (b) => !b.disabled && /send|submit|generate|create/i.test(b.innerText || b.getAttribute('aria-label') || '')
              );
            }
            if (btn) { btn.click(); return { ok: true, via: 'click' }; }
            const input = document.querySelector('textarea[aria-label*="Chat message" i], textarea, [contenteditable="true"]');
            if (input) {
              input.focus();
              input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
              return { ok: true, via: 'enter' };
            }
            return { ok: false };
          })();
        `);
        submitted = !!fallback?.ok;
      }

      if (!submitted) {
        return {
          success: false,
          error: "GENERATE_BUTTON_NOT_FOUND: Tombol eksekusi generasi musik tidak ditemukan atau dinonaktifkan.",
        };
      }

      const subId = `music_sub_${Date.now()}`;
      return {
        success: true,
        submissionId: subId,
        evidence: {
          timestamp: res.timestamp || Date.now(),
          prompt: payload.prompt,
          submissionId: subId,
          foundSelector: res.matchedSelector,
        },
      };
    } catch (err: any) {
      return { success: false, error: `Kesalahan eksekusi script WebContents: ${err.message}` };
    }
  }

  /**
   * Locates the enabled Send control and returns its viewport center.
   */
  private async findSendButtonRect(webContents: any): Promise<{ x: number; y: number } | null> {
    try {
      const rect = await webContents.executeJavaScript(`
        (function() {
          const selectors = [
            'button[aria-label*="Send message" i]',
            'button[aria-label*="send" i]',
            'button[data-testid*="send" i]',
            'button[type="submit"]'
          ];
          let btn = null;
          for (const sel of selectors) {
            const b = document.querySelector(sel);
            if (b && !b.disabled) { btn = b; break; }
          }
          if (!btn) {
            btn = Array.from(document.querySelectorAll('button')).find(
              (b) => !b.disabled && /send|submit|generate|create/i.test(b.innerText || b.getAttribute('aria-label') || '')
            );
          }
          if (!btn) return null;
          btn.scrollIntoView({ block: 'center', inline: 'center' });
          const r = btn.getBoundingClientRect();
          if (!r.width || !r.height) return null;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        })();
      `);
      return rect || null;
    } catch {
      return null;
    }
  }

  /**
   * Dispatches a CDP trusted mouse click at the given viewport coordinates.
   */
  private async trustedClick(webContents: any, x: number, y: number): Promise<boolean> {
    let attachedHere = false;
    try {
      try {
        webContents.debugger.attach("1.3");
        attachedHere = true;
      } catch (attachError: any) {
        if (!/already attached/i.test(String(attachError?.message || attachError))) throw attachError;
      }
      try { await webContents.debugger.sendCommand("Page.bringToFront"); } catch {}
      try { await webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }); } catch {}
      await webContents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await webContents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await webContents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
      await new Promise((r) => setTimeout(r, 400));
      return true;
    } catch {
      return false;
    } finally {
      if (attachedHere) {
        try { webContents.debugger.detach(); } catch {}
      }
    }
  }

  /**
   * Monitors generation until completed audio element or download link appears.
   */
  public async monitorGeneration(
    webContents: any,
    submissionId: string,
    timeoutMs: number = 30000
  ): Promise<{ success: boolean; state: MusicGenerationState; audioUrl?: string; audioBuffer?: Buffer; error?: string }> {
    if (this.mockProvider) {
      const mockRes = await this.mockProvider({ prompt: "mock", projectId: "p", accountId: "acc_mock", profileId: "prof_mock" });
      if (mockRes.success && mockRes.audioBuffer) {
        return {
          success: true,
          state: "COMPLETED",
          audioBuffer: mockRes.audioBuffer,
          audioUrl: "https://mock.provider/music.mp3",
        };
      }
      return {
        success: false,
        state: "FAILED",
        error: mockRes.error || "Mock provider gagal menghasilkan buffer musik.",
      };
    }

    if (!webContents || webContents.isDestroyed?.()) {
      return { success: false, state: "FAILED", error: "WEBCONTENTS_DESTROYED" };
    }

    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      const pollScript = `
        (function() {
          const audioEl = document.querySelector('audio[src], audio source[src], audio');
          if (audioEl) {
            const src = audioEl.src || audioEl.getAttribute('src') || audioEl.querySelector('source')?.getAttribute('src');
            if (src && src.length > 5) return { completed: true, url: src };
          }
          const downloadBtn = document.querySelector('a[download][href], [data-testid*="download"][href], a[href*=".mp3"], a[href*=".wav"], a[href*="audio"]');
          if (downloadBtn) {
            const href = downloadBtn.getAttribute('href');
            if (href) return { completed: true, url: href };
          }
          // Look for any link/button with audio file extension
          const links = Array.from(document.querySelectorAll('a[href], button[data-href]'));
          for (const l of links) {
            const h = (l.getAttribute('href') || l.getAttribute('data-href') || '').toLowerCase();
            const clean = h.split('?')[0];
            if (clean.endsWith('.mp3') || clean.endsWith('.wav') || clean.endsWith('.ogg') || clean.endsWith('.m4a') || clean.endsWith('.aac')) return { completed: true, url: h };
          }
          // Flow Music (chat UI) renders completed songs as /song/<id> links.
          const songLinks = Array.from(document.querySelectorAll('a[href*="/song/"]'));
          const songUrls = songLinks.map((a) => a.getAttribute('href')).filter(Boolean);
          const creating = /creating/i.test(document.body.innerText || '');
          if (songUrls.length > 0 && !creating) {
            return { completed: true, url: songUrls[songUrls.length - 1], songCount: songUrls.length };
          }
          const errorEl = document.querySelector('[class*="error" i], [aria-live="assertive"]');
          if (errorEl && errorEl.innerText) {
            return { completed: false, error: errorEl.innerText };
          }
          return { completed: false };
        })();
      `;

      try {
        const check = await webContents.executeJavaScript(pollScript);
        if (check?.completed && check.url) {
          return { success: true, state: "COMPLETED", audioUrl: check.url };
        }
        if (check?.error) {
          return { success: false, state: "FAILED", error: check.error };
        }
      } catch (e: any) {
        return { success: false, state: "FAILED", error: e.message };
      }

      await new Promise((r) => setTimeout(r, 1000));
    }

    return { success: false, state: "FAILED", error: `GENERATION_TIMEOUT: Musik tidak selesai dalam waktu ${timeoutMs / 1000} detik.` };
  }

  /**
   * Downloads generated audio buffer via in-page fetch using the authenticated session cookies.
   */
  public async downloadAudioBuffer(
    webContents: any,
    audioUrl: string
  ): Promise<{ success: boolean; audioBuffer?: Buffer; error?: string }> {
    if (this.mockProvider) {
      const mockRes = await this.mockProvider({ prompt: "mock", projectId: "p", accountId: "acc_mock", profileId: "prof_mock" });
      return { success: mockRes.success, audioBuffer: mockRes.audioBuffer, error: mockRes.error };
    }

    if (!webContents || webContents.isDestroyed?.()) {
      return { success: false, error: "WEBCONTENTS_DESTROYED" };
    }

    const downloadScript = `
      (async function() {
        try {
          const res = await fetch(${JSON.stringify(audioUrl)}, { credentials: 'include' });
          if (!res.ok) return { success: false, error: 'HTTP ' + res.status + ' ' + res.statusText };
          const buf = await res.arrayBuffer();
          const bytes = Array.from(new Uint8Array(buf));
          return { success: true, bytes };
        } catch (e) {
          return { success: false, error: e.message };
        }
      })();
    `;

    try {
      const res = await webContents.executeJavaScript(downloadScript);
      if (!res || !res.success || !Array.isArray(res.bytes)) {
        return { success: false, error: res?.error || "Gagal mengunduh byte buffer audio dari halaman." };
      }
      return { success: true, audioBuffer: Buffer.from(res.bytes) };
    } catch (e: any) {
      return { success: false, error: `Gagal menjalankan in-page download: ${e.message}` };
    }
  }

  /**
   * Downloads the newest generated song through Flow Music's "More options"
   * menu. Flow Music exposes no downloadable media URL, so the browser download
   * is intercepted and written to targetPath instead of opening a Save dialog.
   */
  public async downloadSongViaMenu(
    webContents: any,
    targetPath: string,
    timeoutMs: number = 90000
  ): Promise<{ success: boolean; error?: string }> {
    if (!webContents || webContents.isDestroyed?.()) {
      return { success: false, error: "WEBCONTENTS_DESTROYED" };
    }
    const ses = webContents.session;
    if (!ses || typeof ses.once !== "function") {
      return { success: false, error: "SESSION_UNAVAILABLE" };
    }

    const trustedClick = async (x: number, y: number): Promise<boolean> => {
      let attachedHere = false;
      try {
        try {
          webContents.debugger.attach("1.3");
          attachedHere = true;
        } catch (attachError: any) {
          if (!/already attached/i.test(String(attachError?.message || attachError))) throw attachError;
        }
        try { await webContents.debugger.sendCommand("Page.bringToFront"); } catch {}
        try { await webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }); } catch {}
        await webContents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        await webContents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        await webContents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
        await new Promise((r) => setTimeout(r, 400));
        return true;
      } catch {
        return false;
      } finally {
        if (attachedHere) {
          try { webContents.debugger.detach(); } catch {}
        }
      }
    };

    const findDownloadRect = async (): Promise<{ x: number; y: number } | null> => {
      try {
        const r = await webContents.executeJavaScript(`
          (function(){
            const items = Array.from(document.querySelectorAll('[role="menuitem"], button'));
            const item = items.find(el => /^download$/i.test((el.textContent || '').trim()));
            if (!item) return null;
            const rect = item.getBoundingClientRect();
            if (!rect.width || !rect.height) return null;
            return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
          })();
        `);
        return r || null;
      } catch {
        return null;
      }
    };

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: { success: boolean; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { ses.removeListener("will-download", onWillDownload); } catch {}
        resolve(result);
      };

      const onWillDownload = (_event: any, item: any) => {
        try {
          item.setSavePath(targetPath);
          item.once("done", (_e: any, state: string) => {
            if (state === "completed") finish({ success: true });
            else finish({ success: false, error: `DOWNLOAD_${String(state).toUpperCase()}` });
          });
        } catch (err: any) {
          finish({ success: false, error: `DOWNLOAD_SETUP_FAILED: ${err.message}` });
        }
      };

      const timer = setTimeout(
        () => finish({ success: false, error: "DOWNLOAD_TIMEOUT: Menu Flow Music tidak memulai unduhan." }),
        timeoutMs
      );
      ses.once("will-download", onWillDownload);

      (async () => {
        // 1. Open the options menu of the newest song.
        const opened = await webContents.executeJavaScript(`
          (function(){
            const btns = Array.from(document.querySelectorAll('button')).filter(
              (b) => /more options for/i.test(b.getAttribute('aria-label') || '')
            );
            if (!btns.length) return { ok: false, error: 'MORE_OPTIONS_NOT_FOUND' };
            const btn = btns[btns.length - 1];
            btn.scrollIntoView({ block: 'center', inline: 'center' });
            btn.click();
            return { ok: true };
          })();
        `);
        if (!opened || !opened.ok) {
          return finish({ success: false, error: opened?.error || "MENU_OPEN_FAILED" });
        }
        await new Promise((r) => setTimeout(r, 900));

        // 2. Trusted-click the Download menu entry.
        const rect = await findDownloadRect();
        if (!rect) {
          return finish({ success: false, error: "DOWNLOAD_ITEM_NOT_FOUND" });
        }
        if (!(await trustedClick(rect.x, rect.y))) {
          return finish({ success: false, error: "KLIK_DOWNLOAD_GAGAL" });
        }
        await new Promise((r) => setTimeout(r, 1200));

        // 3. Some builds open a format submenu; choose the first available option.
        const subRect = await webContents.executeJavaScript(`
          (function(){
            const items = Array.from(document.querySelectorAll('[role="menuitem"], button'));
            const item = items.find((el) => /^(mp3|wav|m4a|original|ukuran asli|download)/i.test((el.textContent || '').trim()));
            if (!item) return null;
            const rect = item.getBoundingClientRect();
            if (!rect.width || !rect.height) return null;
            return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2), text: (item.textContent || '').trim() };
          })();
        `).catch(() => null);
        if (subRect && subRect.x != null) {
          await trustedClick(subRect.x, subRect.y);
        }
      })().catch((err: any) => finish({ success: false, error: `MENU_DOWNLOAD_FAILED: ${err?.message || err}` }));
    });
  }
}

export const musicPageAgent = new MusicPageAgent();
