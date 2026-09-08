// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { ExpandableImage } from "../web/public/src/components/ExpandableImage";
import { PublicLanguageProvider } from "../web/public/src/i18n/PublicLanguage";

describe("public image popup", () => {
  it.each(["id", "en"] as const)("opens on demand, closes, and restores scrolling in %s", async language => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div"); document.body.append(host);
    const root = createRoot(host);
    const priorOverflow = document.body.style.overflow;
    // jsdom has no native dialog methods; browser focus and backdrop behavior are checked in the preview.
    const prototype = HTMLDialogElement.prototype;
    const originalShow = Object.getOwnPropertyDescriptor(prototype, "showModal");
    const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
    const show = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
    const close = vi.fn(function (this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false; this.dispatchEvent(new Event("close"));
    });
    Object.defineProperty(prototype, "showModal", { configurable:true, value:show });
    Object.defineProperty(prototype, "close", { configurable:true, value:close });
    try {
      document.body.style.overflow = "auto";
      await act(async () => root.render(<PublicLanguageProvider initialLanguage={language}><ExpandableImage src="/full.webp" alt="Screenshot"><img src="/thumb.webp" alt="Screenshot" /></ExpandableImage></PublicLanguageProvider>));
      expect(host.querySelector("dialog")).toBeNull();
      await act(async () => host.querySelector<HTMLButtonElement>(".image-expand-trigger")!.click());
      expect(show).toHaveBeenCalledOnce();
      expect(host.querySelector("dialog img")?.getAttribute("src")).toBe("/full.webp");
      expect(document.body.style.overflow).toBe("hidden");
      await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${language === "id" ? "Tutup gambar" : "Close image"}"]`)!.click());
      expect(host.querySelector("dialog")).toBeNull();
      expect(document.body.style.overflow).toBe("auto");
      await act(async () => host.querySelector<HTMLButtonElement>(".image-expand-trigger")!.click());
      await act(async () => root.unmount());
      expect(document.body.style.overflow).toBe("auto");
    } finally {
      await act(async () => root.unmount()); host.remove(); document.body.style.overflow = priorOverflow;
      if (originalShow) Object.defineProperty(prototype, "showModal", originalShow); else Reflect.deleteProperty(prototype, "showModal");
      if (originalClose) Object.defineProperty(prototype, "close", originalClose); else Reflect.deleteProperty(prototype, "close");
    }
  });
});
