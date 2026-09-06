// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScrollRevealController } from "../web/public/src/components/ScrollRevealController";

let host: HTMLDivElement;
let root: Root;

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  callback: IntersectionObserverCallback;
  observed = new Set<Element>();
  unobserve = vi.fn((element: Element) => this.observed.delete(element));
  disconnect = vi.fn(() => this.observed.clear());
  observe = vi.fn((element: Element) => this.observed.add(element));
  takeRecords = () => [];
  root = null;
  rootMargin = "0px 0px -8% 0px";
  thresholds = [0.18];

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    MockIntersectionObserver.instances.push(this);
  }

  reveal(element: Element, isIntersecting = true, top = 20) {
    this.callback([{ target: element, isIntersecting, boundingClientRect: { top } } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  MockIntersectionObserver.instances = [];
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn(() => ({ matches: false })) });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.documentElement.classList.remove("reveal-enhanced");
  host.remove();
  vi.restoreAllMocks();
});

describe("public scroll reveal", () => {
  it("progressively enhances content and reveals each element once", async () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    await act(async () => root.render(<div className="public-shell"><ScrollRevealController routeKey="/" /><section data-reveal>Content</section></div>));
    const element = host.querySelector("[data-reveal]")!;
    const observer = MockIntersectionObserver.instances[0];
    expect(document.documentElement.classList.contains("reveal-enhanced")).toBe(true);
    expect(observer.observed.has(element)).toBe(true);
    await act(async () => observer.reveal(element));
    expect(element.classList.contains("is-revealed")).toBe(true);
    expect(observer.unobserve).toHaveBeenCalledOnce();
    await act(async () => observer.reveal(element));
    expect(observer.unobserve).toHaveBeenCalledOnce();
  });

  it("keeps content immediately visible when reduced motion is requested", async () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn(() => ({ matches: true })) });
    await act(async () => root.render(<div className="public-shell"><ScrollRevealController routeKey="/features" /><section data-reveal>Content</section></div>));
    expect(document.documentElement.classList.contains("reveal-enhanced")).toBe(false);
    expect(MockIntersectionObserver.instances).toHaveLength(0);
  });

  it("reveals content skipped by a fast scroll or restored scroll position", async () => {
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    await act(async () => root.render(<div className="public-shell"><ScrollRevealController routeKey="/pricing" /><section data-reveal>Skipped content</section></div>));
    const element = host.querySelector("[data-reveal]")!;
    const observer = MockIntersectionObserver.instances[0];
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ top: -1 } as DOMRect);
    await act(async () => {
      window.dispatchEvent(new Event("scroll"));
      await new Promise(resolve => setTimeout(resolve, 100));
    });
    expect(element.classList.contains("is-revealed")).toBe(true);
    expect(observer.unobserve).toHaveBeenCalledWith(element);
  });

  it("keeps content visible when IntersectionObserver is unavailable", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    await act(async () => root.render(<div className="public-shell"><ScrollRevealController routeKey="/download" /><section data-reveal>Content</section></div>));
    expect(document.documentElement.classList.contains("reveal-enhanced")).toBe(false);
  });
});
