/**
 * Flow Browser Bridge
 * Safe execution bridge for Electron WebContents with session partition validation.
 */

import path from "path";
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

  /**
   * Sets files on a target file input element via Chrome DevTools Protocol (CDP DOM.setFileInputFiles).
   * Locates the input element across standard DOM and Shadow DOM roots.
   */
  public async setFileInputFiles(
    files: string[],
    inputSelector: string = 'input[type="file"]'
  ): Promise<{ success: boolean; error?: string }> {
    if (!this.isAlive()) return { success: false, error: "WebContents is not alive" };
    let attachedHere = false;
    try {
      try {
        this.webContents.debugger.attach("1.3");
        attachedHere = true;
      } catch (attachError: any) {
        if (!/already attached/i.test(String(attachError?.message || attachError))) {
          throw attachError;
        }
      }

      const findScript = `
        (function() {
          ${getDomTraversalHelperScript()}
          let el = querySelectorDeep('${inputSelector}');
          if (!el) el = querySelectorDeep('input[type="file"]');
          return el;
        })()
      `;

      const evalRes: any = await this.webContents.debugger.sendCommand("Runtime.evaluate", {
        expression: findScript,
        returnByValue: false,
      });

      if (!evalRes?.result?.objectId) {
        return { success: false, error: "Elemen input file tidak ditemukan pada DOM Google Flow." };
      }

      const objectId = evalRes.result.objectId;

      await this.webContents.debugger.sendCommand("DOM.setFileInputFiles", {
        files,
        objectId,
      });

      // Dispatch change and input events
      await this.webContents.debugger.sendCommand("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: `function() {
          this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          this.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        }`,
      });

      try {
        await this.webContents.debugger.sendCommand("Runtime.releaseObject", { objectId });
      } catch {}

      flowLogger.info(`setFileInputFiles succeeded for ${files.length} file(s) on ${inputSelector}`);
      return { success: true };
    } catch (err: any) {
      flowLogger.warn(`setFileInputFiles failed: ${err?.message || err}`);
      return { success: false, error: err?.message || String(err) };
    } finally {
      if (attachedHere) {
        try { this.webContents.debugger.detach(); } catch {}
      }
    }
  }

  /**
   * Sets up CDP file chooser interception (Page.setInterceptFileChooserDialog), runs trigger
   * action (e.g. clicking upload button or file input), feeds files directly via Page.handleFileChooser,
   * and cleanly disables interception.
   */
  public async uploadViaFileChooser(
    files: string[],
    triggerAction: () => Promise<any>
  ): Promise<{ success: boolean; error?: string }> {
    if (!this.isAlive()) return { success: false, error: "WebContents is not alive" };
    const dbg = this.webContents.debugger;
    let attachedHere = false;
    let handled = false;

    const onMessage = async (_e: any, method: string, params: any) => {
      if (method === "Page.fileChooserOpened") {
        flowLogger.info(`[uploadViaFileChooser] Intercepted Page.fileChooserOpened (mode=${params?.mode})`);
        try {
          await dbg.sendCommand("Page.handleFileChooser", {
            action: "accept",
            files,
          });
          handled = true;
          flowLogger.info(`[uploadViaFileChooser] handleFileChooser supplied ${files.length} file(s) successfully`);
        } catch (e: any) {
          flowLogger.warn(`[uploadViaFileChooser] handleFileChooser failed: ${e?.message}`);
        }
      }
    };

    try {
      try {
        dbg.attach("1.3");
        attachedHere = true;
      } catch (attachErr: any) {
        if (!/already attached/i.test(String(attachErr?.message || attachErr))) {
          throw attachErr;
        }
      }
      dbg.on("message", onDbgEventWrapper);
      await dbg.sendCommand("Page.enable");
      await dbg.sendCommand("Page.setInterceptFileChooserDialog", { enabled: true });

      await triggerAction();

      // Wait up to 3 seconds for file chooser event
      for (let i = 0; i < 15 && !handled; i++) {
        await new Promise((r) => setTimeout(r, 200));
      }

      try {
        await dbg.sendCommand("Page.setInterceptFileChooserDialog", { enabled: false });
      } catch {}

      return { success: handled };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    } finally {
      dbg.removeListener("message", onDbgEventWrapper);
      if (attachedHere) {
        try { dbg.detach(); } catch {}
      }
    }
    function onDbgEventWrapper(evt: any, method: string, params: any) {
      void onMessage(evt, method, params);
    }
  }

  /**
   * Dispatches native OS-level drag and drop events (dragEnter, dragOver, drop)
   * directly to target coordinates using CDP Input.dispatchDragEvent.
   * Directly drops the file onto the prompt column without triggering any popovers.
   */
  public async dispatchNativeDrop(
    files: string[],
    x: number,
    y: number
  ): Promise<{ success: boolean; error?: string }> {
    if (!this.isAlive()) return { success: false, error: "WebContents is not alive" };
    const dbg = this.webContents.debugger;
    let attachedHere = false;
    try {
      try {
        dbg.attach("1.3");
        attachedHere = true;
      } catch (attachErr: any) {
        if (!/already attached/i.test(String(attachErr?.message || attachErr))) {
          throw attachErr;
        }
      }

      try { await dbg.sendCommand("Page.bringToFront"); } catch {}
      try { await dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }); } catch {}

      const items = files.map((filePath) => {
        const ext = path.extname(filePath).toLowerCase();
        let mimeType = "image/png";
        if (ext === ".jpg" || ext === ".jpeg") mimeType = "image/jpeg";
        else if (ext === ".webp") mimeType = "image/webp";
        else if (ext === ".gif") mimeType = "image/gif";
        return {
          mimeType,
          data: "",
        };
      });

      const data = {
        items,
        files,
        dragOperationsMask: 29, // Copy (1), Link (4), Move (16)
      };

      const targetX = Math.round(x);
      const targetY = Math.round(y);

      flowLogger.info(`[dispatchNativeDrop] Sending dragEnter at (${targetX}, ${targetY}) with ${files.length} file(s)`);
      await dbg.sendCommand("Input.dispatchDragEvent", {
        type: "dragEnter",
        x: targetX,
        y: targetY,
        data,
      });

      await new Promise((r) => setTimeout(r, 120));

      flowLogger.info(`[dispatchNativeDrop] Sending dragOver at (${targetX}, ${targetY})`);
      await dbg.sendCommand("Input.dispatchDragEvent", {
        type: "dragOver",
        x: targetX,
        y: targetY,
        data,
      });

      await new Promise((r) => setTimeout(r, 150));

      flowLogger.info(`[dispatchNativeDrop] Sending drop at (${targetX}, ${targetY})`);
      await dbg.sendCommand("Input.dispatchDragEvent", {
        type: "drop",
        x: targetX,
        y: targetY,
        data,
      });

      flowLogger.info(`[dispatchNativeDrop] Dropped file directly onto prompt target coordinates!`);
      return { success: true };
    } catch (err: any) {
      flowLogger.warn(`[dispatchNativeDrop] Failed: ${err?.message || err}`);
      return { success: false, error: err?.message || String(err) };
    } finally {
      if (attachedHere) {
        try { dbg.detach(); } catch {}
      }
    }
  }
}
