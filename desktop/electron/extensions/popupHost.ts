import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { BrowserWindow, screen } from "electron";
import { partitionFor } from "../browser/profileManager.js";
import { validateProfileId } from "../security/validation.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getExtensionPopupPreloadPath(): string | undefined {
  const candidates = [
    path.join(__dirname, "..", "extensionPopupPreload.cjs"),
    path.join(__dirname, "extensionPopupPreload.cjs"),
    path.join(process.cwd(), "desktop", "electron", "extensionPopupPreload.cjs"),
    path.join(process.cwd(), "dist-electron", "desktop", "electron", "extensionPopupPreload.cjs"),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

export interface ExtensionPopupOptions {
  extensionId: string;
  popupPath: string;
  activeProfileId: string;
  anchorBounds?: { x: number; y: number; width: number; height: number };
  parentWindow?: BrowserWindow;
}

export class ExtensionPopupHost {
  private currentPopup: BrowserWindow | null = null;
  private currentExtensionId: string | null = null;
  private currentProfileId: string | null = null;

  /**
   * Opens an extension action popup for the active account.
   */
  public openPopup(options: ExtensionPopupOptions): BrowserWindow {
    // Close any currently open popup first
    this.closePopup();

    const { extensionId, popupPath, activeProfileId, anchorBounds, parentWindow } = options;
    validateProfileId(activeProfileId);

    const partition = partitionFor(activeProfileId);
    const cleanPopupPath = popupPath.replace(/^\/+/, "");
    const extensionOrigin = `chrome-extension://${extensionId}`;
    const targetUrl = `${extensionOrigin}/${cleanPopupPath}`;

    // Resolved parent window (Account Manager main window)
    const resolvedParent = parentWindow || BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w !== this.currentPopup);
    const preloadPath = getExtensionPopupPreloadPath();

    // Base dimensions (generous room for modern Chrome extensions)
    const baseWidth = 430;
    const baseHeight = 520;
    const margin = 16;
    const topOffset = 76; // Positioned neatly below tab bar and navigation toolbar

    let x: number | undefined;
    let y: number | undefined;

    if (resolvedParent && !resolvedParent.isDestroyed()) {
      const winBounds = resolvedParent.getContentBounds();
      // Pinned directly to the top-right corner of the active Account Manager window
      x = Math.round(winBounds.x + winBounds.width - baseWidth - margin);
      y = Math.round(winBounds.y + topOffset);
    } else if (anchorBounds) {
      x = Math.round(anchorBounds.x + anchorBounds.width - baseWidth);
      y = Math.round(anchorBounds.y + anchorBounds.height + 6);
    } else {
      const cursor = screen.getCursorScreenPoint();
      x = cursor.x - Math.round(baseWidth / 2);
      y = cursor.y + 10;
    }

    // Ensure within primary display bounds
    const display = screen.getDisplayNearestPoint({ x: x ?? 100, y: y ?? 100 });
    const workArea = display.workArea;
    if (x !== undefined) {
      x = Math.max(workArea.x + 10, Math.min(x, workArea.x + workArea.width - baseWidth - 10));
    }
    if (y !== undefined) {
      y = Math.max(workArea.y + 10, Math.min(y, workArea.y + workArea.height - baseHeight - 10));
    }

    const popup = new BrowserWindow({
      parent: resolvedParent,
      width: baseWidth,
      height: baseHeight,
      x,
      y,
      frame: false,
      hasShadow: true,
      roundedCorners: true,
      resizable: true, // Allows smooth dynamic auto-sizing to fit extension content
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      backgroundColor: "#18181B", // Matches Account Manager surface color
      show: false,
      webPreferences: {
        partition, // Strict isolation: exactly the active Account partition
        preload: preloadPath,
      },
    });

    this.currentPopup = popup;
    this.currentExtensionId = extensionId;
    this.currentProfileId = activeProfileId;

    // Obsidian Gold Theme CSS for Extension Popup Card
    const popupThemeCSS = `
      html {
        box-sizing: border-box !important;
        background-color: #18181B !important;
      }
      *, *:before, *:after {
        box-sizing: inherit !important;
      }
      body {
        margin: 0 !important;
        border: 1px solid rgba(245, 158, 11, 0.3) !important;
        border-radius: 12px !important;
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 16px 36px rgba(0, 0, 0, 0.75) !important;
        overflow-x: hidden !important;
        overflow-y: auto !important;
        box-sizing: border-box !important;
      }
      /* Sleek Obsidian Gold Custom Scrollbar */
      ::-webkit-scrollbar {
        width: 6px !important;
        height: 6px !important;
      }
      ::-webkit-scrollbar-track {
        background: transparent !important;
      }
      ::-webkit-scrollbar-thumb {
        background: #3F3F46 !important;
        border-radius: 9999px !important;
      }
      ::-webkit-scrollbar-thumb:hover {
        background: #F59E0B !important;
      }
    `;

    // Dynamic auto-resizing based on extension popup content size
    const adjustPopupSize = async () => {
      if (!popup || popup.isDestroyed()) return;
      try {
        const dims = await popup.webContents.executeJavaScript(`
          (function() {
            var b = document.body;
            var h = document.documentElement;
            if (!b) return null;
            var w = Math.max(h.scrollWidth, b.scrollWidth, h.offsetWidth, b.offsetWidth);
            var ht = Math.max(h.scrollHeight, b.scrollHeight, h.offsetHeight, b.offsetHeight);
            return { width: w, height: ht };
          })()
        `);
        if (dims && dims.width && dims.height && !popup.isDestroyed()) {
          // Clamp between comfortable min and max limits
          const targetWidth = Math.min(Math.max(dims.width + 4, 400), 560);
          const targetHeight = Math.min(Math.max(dims.height + 4, 480), 640);

          if (resolvedParent && !resolvedParent.isDestroyed()) {
            const currentWinBounds = resolvedParent.getContentBounds();
            const newX = Math.round(currentWinBounds.x + currentWinBounds.width - targetWidth - margin);
            const newY = Math.round(currentWinBounds.y + topOffset);
            popup.setBounds({ x: newX, y: newY, width: targetWidth, height: targetHeight });
          } else {
            popup.setContentSize(targetWidth, targetHeight);
          }
        }
      } catch (err) {
        // Silently tolerate if content measurement is not accessible
      }
    };

    popup.webContents.on("dom-ready", async () => {
      try {
        await popup.webContents.insertCSS(popupThemeCSS);
        await adjustPopupSize();
      } catch {}
    });

    popup.webContents.on("did-finish-load", async () => {
      try {
        await popup.webContents.insertCSS(popupThemeCSS);
        await adjustPopupSize();
      } catch {}
    });

    // Navigation lock: only allow navigating within extension origin
    popup.webContents.on("will-navigate", (event, navUrl) => {
      if (!navUrl.startsWith(extensionOrigin)) {
        event.preventDefault();
        console.warn(`[ExtensionPopupHost] Blocked external navigation from popup to: ${navUrl}`);
      }
    });

    // Window open handler: deny or open external links
    popup.webContents.setWindowOpenHandler((details) => {
      return { action: "deny" };
    });

    // Auto-close on blur (only after popup is visible and user clicks away)
    popup.on("blur", () => {
      try {
        if (!popup.isVisible()) return;
      } catch {}
      setTimeout(() => {
        if (this.currentPopup === popup && !popup.isDestroyed()) {
          this.closePopup();
        }
      }, 150);
    });

    popup.on("closed", () => {
      if (this.currentPopup === popup) {
        this.currentPopup = null;
        this.currentExtensionId = null;
        this.currentProfileId = null;
      }
    });

    popup.loadURL(targetUrl).then(() => {
      if (!popup.isDestroyed()) {
        try { popup.setAlwaysOnTop(true, "screen-saver"); } catch {}
        popup.show();
        popup.focus();
      }
    }).catch((err) => {
      console.error(`[ExtensionPopupHost] Failed to load popup URL "${targetUrl}":`, err?.message);
      if (!popup.isDestroyed()) {
        popup.destroy();
      }
    });

    return popup;
  }

  /**
   * Closes the active popup if open.
   */
  public closePopup(): void {
    if (this.currentPopup && !this.currentPopup.isDestroyed()) {
      try {
        this.currentPopup.close();
      } catch {
        try {
          this.currentPopup.destroy();
        } catch {}
      }
    }
    this.currentPopup = null;
    this.currentExtensionId = null;
    this.currentProfileId = null;
  }

  /**
   * Closes the popup if the specified extension is disabled or removed.
   */
  public onExtensionDisabledOrRemoved(extensionId: string): void {
    if (this.currentExtensionId === extensionId) {
      this.closePopup();
    }
  }

  /**
   * Closes the popup if the active Account profile changes.
   */
  public onActiveAccountChanged(newProfileId: string): void {
    if (this.currentProfileId && this.currentProfileId !== newProfileId) {
      this.closePopup();
    }
  }

  public isOpen(): boolean {
    return !!this.currentPopup && !this.currentPopup.isDestroyed();
  }
}

export const extensionPopupHost = new ExtensionPopupHost();
