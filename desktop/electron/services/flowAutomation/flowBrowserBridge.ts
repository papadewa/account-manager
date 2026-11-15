/**
 * Flow Browser Bridge
 * Safe execution bridge for Electron WebContents with session partition validation.
 */

import { WebContents } from "electron";
import { getDomTraversalHelperScript } from "./flowSelectorRegistry.js";
import { flowLogger } from "./flowAutomationLogger.js";

export interface BridgeExecutionResult<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  durationMs: number;
}

export class FlowBrowserBridge {
  private webContents: WebContents;
  private expectedProfileId: string;

  constructor(webContents: WebContents, expectedProfileId: string) {
    this.webContents = webContents;
    this.expectedProfileId = expectedProfileId;
  }

  public getWebContents(): WebContents {
    return this.webContents;
  }

  public getProfileId(): string {
    return this.expectedProfileId;
  }

  public isAlive(): boolean {
    return !this.webContents.isDestroyed();
  }

  /**
   * Validates that the WebContents session strictly matches the account profile.
   */
  public validateSessionPartition(): boolean {
    if (!this.isAlive()) return false;
    try {
      const ses = this.webContents.session as any;
      const part = ses?._partition || "";
      let storage = "";
      if (typeof ses?.getStoragePath === "function") {
        storage = ses.getStoragePath() || "";
      } else if (ses?.storagePath) {
        storage = String(ses.storagePath);
      }

      const expected = `persist:account_${this.expectedProfileId}`;
      if (part === expected || part.includes(this.expectedProfileId) || storage.includes(this.expectedProfileId)) {
        return true;
      }
      flowLogger.warn(`Session partition mismatch! Expected: ${expected}, Got part: ${part}, storage: ${storage}`);
      return false;
    } catch (e: any) {
      flowLogger.warn("Error validating session partition:", e);
      return false;
    }
  }

  /**
   * Executes a JavaScript snippet in the target WebContents page context with DOM helpers included.
   */
  public async executeInPage<T = any>(scriptBody: string, userGesture: boolean = true): Promise<BridgeExecutionResult<T>> {
    if (!this.isAlive()) {
      return {
        success: false,
        error: "WebContents is destroyed or closed.",
        durationMs: 0,
      };
    }

    const startTime = Date.now();
    try {
      const fullScript = `
        (async function() {
          ${getDomTraversalHelperScript()}
          ${scriptBody}
        })();
      `;

      const data = await this.webContents.executeJavaScript(fullScript, userGesture);
      const durationMs = Date.now() - startTime;
      return {
        success: true,
        data,
        durationMs,
      };
    } catch (err: any) {
      const durationMs = Date.now() - startTime;
      flowLogger.error(`Script execution error in WebContents (${durationMs}ms): ${err.message}`);
      return {
        success: false,
        error: err.message,
        durationMs,
      };
    }
  }

  public getUrl(): string {
    if (!this.isAlive()) return "";
    return this.webContents.getURL() || "";
  }

  public getTitle(): string {
    if (!this.isAlive()) return "";
    return this.webContents.getTitle() || "";
  }

  /**
   * Dispatches a trusted mouse click through Electron. Google Flow's Angular
   * form accepts real input events but may ignore synthetic DOM .click().
   */
  public async sendTrustedClick(x: number, y: number): Promise<boolean> {
    if (!this.isAlive()) return false;
    let attachedHere = false;
    try {
      const px = Math.max(0, Math.round(x));
      const py = Math.max(0, Math.round(y));
      try {
        this.webContents.debugger.attach("1.3");
        attachedHere = true;
      } catch (attachError: any) {
        // DevTools may already own the debugger. Reuse it when attached.
        if (!/already attached/i.test(String(attachError?.message || attachError))) {
          throw attachError;
        }
      }
      try { await this.webContents.debugger.sendCommand("Page.bringToFront"); } catch {}
      try { await this.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }); } catch {}
      await this.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
        type: "mouseMoved", x: px, y: py,
      });
      await this.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
        type: "mousePressed", x: px, y: py, button: "left", clickCount: 1,
      });
      await this.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
        type: "mouseReleased", x: px, y: py, button: "left", clickCount: 1,
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      flowLogger.info(`Trusted click dispatched at ${px},${py}`);
      return true;
    } catch (error: any) {
      flowLogger.warn(`Trusted click failed: ${error?.message || error}`);
      return false;
    } finally {
      if (attachedHere) {
        try { this.webContents.debugger.detach(); } catch {}
      }
    }
  }
}
