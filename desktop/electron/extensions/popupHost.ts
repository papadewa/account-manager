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

    // Dimensions
    const width = 380;
    const height = 480;

    let x: number | undefined;
    let y: number | undefined;

    if (anchorBounds) {
      // Position right below the anchor button
      x = Math.round(anchorBounds.x + anchorBounds.width - width);
      y = Math.round(anchorBounds.y + anchorBounds.height + 6);
    } else {
      const cursor = screen.getCursorScreenPoint();
      x = cursor.x - Math.round(width / 2);
      y = cursor.y + 10;
    }

    // Ensure within primary display bounds
    const display = screen.getDisplayNearestPoint({ x: x ?? 100, y: y ?? 100 });
    const workArea = display.workArea;
    if (x !== undefined) {
      x = Math.max(workArea.x + 10, Math.min(x, workArea.x + workArea.width - width - 10));
    }
    if (y !== undefined) {
      y = Math.max(workArea.y + 10, Math.min(y, workArea.y + workArea.height - height - 10));
    }

    const resolvedParent = parentWindow || BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w !== this.currentPopup);
    const preloadPath = getExtensionPopupPreloadPath();

    const popup = new BrowserWindow({
      parent: resolvedParent,
      width,
      height,
      x,
      y,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      backgroundColor: "#1C1917", // Matches Account Manager surface color
      show: false,
      webPreferences: {
        partition, // Strict isolation: exactly the active Account partition
        preload: preloadPath,
      },
    });

    this.currentPopup = popup;
    this.currentExtensionId = extensionId;
    this.currentProfileId = activeProfileId;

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
