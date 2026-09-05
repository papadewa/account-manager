import { useEffect } from "react";
import { canonicalUrl, PUBLIC_SEO } from "../../../../shared/public-seo";

function setMeta(selector: string, attributes: Record<string, string>, content: string) {
  let node = document.querySelector<HTMLMetaElement>(selector);
  if (!node) {
    node = document.createElement("meta");
    Object.entries(attributes).forEach(([key, value]) => node!.setAttribute(key, value));
    document.head.append(node);
  }
  node.content = content;
}

export function usePageMeta(title: string, description: string, noindex = false) {
  useEffect(() => {
    const route = window.location.pathname === "/" ? "/" : window.location.pathname.replace(/\/+$/, "");
    const configured = PUBLIC_SEO[route];
    const finalTitle = configured?.title || `${title} — Account Manager`;
    const finalDescription = configured?.description || description;
    const shouldNoindex = noindex || configured?.indexable === false;
    const canonical = canonicalUrl(window.location.origin, route);
    document.title = finalTitle;
    setMeta('meta[name="description"]', { name: "description" }, finalDescription);
    setMeta('meta[name="robots"]', { name: "robots" }, shouldNoindex ? "noindex, follow" : "index, follow");
    let canonicalNode = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonicalNode) { canonicalNode = document.createElement("link"); canonicalNode.rel = "canonical"; document.head.append(canonicalNode); }
    canonicalNode.href = canonical;
    setMeta('meta[property="og:title"]', { property: "og:title" }, finalTitle);
    setMeta('meta[property="og:description"]', { property: "og:description" }, finalDescription);
    setMeta('meta[property="og:type"]', { property: "og:type" }, "website");
    setMeta('meta[property="og:url"]', { property: "og:url" }, canonical);
    setMeta('meta[property="og:image"]', { property: "og:image" }, `${window.location.origin}/og.png`);
    setMeta('meta[name="twitter:card"]', { name: "twitter:card" }, "summary_large_image");
    setMeta('meta[name="twitter:title"]', { name: "twitter:title" }, finalTitle);
    setMeta('meta[name="twitter:description"]', { name: "twitter:description" }, finalDescription);
    setMeta('meta[name="twitter:image"]', { name: "twitter:image" }, `${window.location.origin}/og.png`);
  }, [description, noindex, title]);
}
