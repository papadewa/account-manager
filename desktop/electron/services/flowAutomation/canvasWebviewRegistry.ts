/**
 * canvasWebviewRegistry.ts
 *
 * Phase 15G: Shared registry of canvas <webview> surfaces attached by the
 * renderer. Automation always prefers these visible surfaces over hidden
 * background workers, so the user watches the exact browser being driven.
 */

import type { WebContents } from "electron";
import * as electronModule from "electron";

const electronWebContents: any =
  (electronModule as any)?.webContents || (electronModule as any)?.default?.webContents;

export type CanvasWebviewProvider = "google_flow" | "google_flow_music";

export interface CanvasWebviewEntry {
  accountId: string;
  webContentsId: number;
  provider: CanvasWebviewProvider;
  registeredAt: number;
}

class CanvasWebviewRegistry {
  private entries: Map<string, CanvasWebviewEntry> = new Map();

  private key(accountId: string, provider: CanvasWebviewProvider): string {
    return `${accountId}_${provider}`;
  }

  public register(accountId: string, webContentsId: number, provider: CanvasWebviewProvider): void {
    this.entries.set(this.key(accountId, provider), {
      accountId,
      webContentsId,
      provider,
      registeredAt: Date.now(),
    });
  }

  public unregister(accountId: string, provider: CanvasWebviewProvider): void {
    this.entries.delete(this.key(accountId, provider));
  }

  /**
   * Returns the live WebContents for a registered canvas surface, or null when
   * the node is unmounted, crashed, or the webview was destroyed.
   */
  public resolve(accountId: string, provider: CanvasWebviewProvider): WebContents | null {
    const entry = this.entries.get(this.key(accountId, provider));
    if (!entry) return null;
    try {
      const webContents = electronWebContents?.fromId?.(entry.webContentsId);
      if (!webContents || webContents.isDestroyed?.()) {
        this.entries.delete(this.key(accountId, provider));
        return null;
      }
      return webContents as WebContents;
    } catch {
      return null;
    }
  }
}

export const canvasWebviewRegistry = new CanvasWebviewRegistry();
