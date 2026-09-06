import { useEffect } from "react";

const REVEAL_SELECTOR = "[data-reveal]";

/** Progressive enhancement for calm, reveal-once viewport choreography. */
export function ScrollRevealController({ routeKey }: { routeKey: string }) {
  useEffect(() => {
    const root = document.documentElement;
    const shell = document.querySelector(".public-shell");
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (!shell || reduceMotion || typeof IntersectionObserver === "undefined") return;

    const observed = new WeakSet<Element>();
    const pending = new Set<HTMLElement>();
    const completionTimers = new Set<number>();
    const reveal = (element: HTMLElement) => {
      if (!pending.has(element)) return;
      pending.delete(element);
      element.classList.add("is-revealed");
      observer.unobserve(element);
      const delayStep = Number(element.dataset.revealDelay || 0);
      const timer = window.setTimeout(() => {
        element.classList.add("reveal-complete");
        element.classList.remove("is-revealed");
        completionTimers.delete(timer);
      }, 520 + Math.min(Math.max(delayStep, 0), 4) * 65);
      completionTimers.add(timer);
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const passedAboveViewport = entry.boundingClientRect.top < 0;
        if (!entry.isIntersecting && !passedAboveViewport) continue;
        reveal(entry.target as HTMLElement);
      }
    }, { threshold: 0.18, rootMargin: "0px 0px -8% 0px" });

    const register = (scope: ParentNode) => {
      scope.querySelectorAll(REVEAL_SELECTOR).forEach(element => {
        if (observed.has(element) || element.classList.contains("reveal-complete")) return;
        observed.add(element);
        pending.add(element as HTMLElement);
        observer.observe(element);
      });
    };

    register(shell);
    root.classList.add("reveal-enhanced");
    const mutations = new MutationObserver(records => {
      for (const record of records) {
        record.addedNodes.forEach(node => {
          if (!(node instanceof Element)) return;
          if (node.matches(REVEAL_SELECTOR) && !observed.has(node)) {
            observed.add(node);
            pending.add(node as HTMLElement);
            observer.observe(node);
          }
          register(node);
        });
      }
    });
    mutations.observe(shell, { childList: true, subtree: true });

    let scrollTimer: number | undefined;
    const revealSkippedContent = () => {
      scrollTimer = undefined;
      pending.forEach(element => {
        if (element.getBoundingClientRect().top < 0) reveal(element);
      });
    };
    const handleScroll = () => {
      if (scrollTimer !== undefined) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(revealSkippedContent, 80);
    };
    window.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      mutations.disconnect();
      observer.disconnect();
      window.removeEventListener("scroll", handleScroll);
      if (scrollTimer !== undefined) window.clearTimeout(scrollTimer);
      completionTimers.forEach(timer => window.clearTimeout(timer));
      root.classList.remove("reveal-enhanced");
    };
  }, [routeKey]);

  return null;
}
