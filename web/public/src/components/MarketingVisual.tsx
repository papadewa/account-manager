import type { ReactNode } from "react";
import { Blocks, Coffee, Cookie, FolderTree, Laptop, Layers3, LayoutTemplate, Moon, ShieldCheck, UserRound } from "lucide-react";
import { marketingVisuals, workflowAssets } from "../content/marketingVisuals";
import { MarketingImage, type ImageAsset } from "./MarketingImage";
import { ExpandableImage } from "./ExpandableImage";
import { usePublicLanguage } from "../i18n/PublicLanguage";

export type MarketingVisualId = "PRODUCT_HERO" | "WORKFLOW_BEFORE_AFTER" | "MAIN_PRODUCT_OVERVIEW" | "DEVELOPER_COFFEE_NIGHT" | "PRESET_DEMO" | "EXTENSION_DEMO" | "SOCIAL_PROOF";

/** Approved real assets replace matching slots; pending fallbacks remain reusable. */
export function MarketingVisual({ id, children }: { id: MarketingVisualId; children?: ReactNode }) {
  const { resources } = usePublicLanguage();
  const copy = resources.visual;
  if (id === "SOCIAL_PROOF") return <div data-visual-id={id} hidden />;
  if (children) return <div className="marketing-visual-slot" data-visual-id={id}>{children}</div>;
  const mapped: { asset: ImageAsset; mobileAsset?: ImageAsset } | null = id in marketingVisuals ? marketingVisuals[id as keyof typeof marketingVisuals] : null;
  if (mapped) {
    const content = copy.real[id as keyof typeof copy.real];
    const small = id === "PRESET_DEMO" || id === "EXTENSION_DEMO";
    const coffee = id === "DEVELOPER_COFFEE_NIGHT";
    const sizes = small ? "(max-width: 640px) calc(100vw - 28px), (max-width: 980px) calc((100vw - 78px) / 2), 362px" : coffee ? "(max-width: 640px) calc(100vw - 72px), (max-width: 980px) 320px, 410px" : undefined;
    return <figure className={`real-visual ${coffee ? "coffee-visual" : "workspace-proof"} ${small ? "detail-visual" : ""}`} data-visual-id={id}>
      <ExpandableImage src={mapped.asset.webp[mapped.asset.webp.length - 1].src} alt={content.alt}><MarketingImage asset={mapped.asset} mobileAsset={mapped.mobileAsset} alt={content.alt} sizes={sizes} critical={id === "PRODUCT_HERO"} /></ExpandableImage>
      <figcaption>{content.caption}</figcaption>
      {id === "MAIN_PRODUCT_OVERVIEW" && <ol className="visual-annotations">{copy.annotations.map(label => <li key={label}>{label}</li>)}</ol>}
    </figure>;
  }
  if (id === "DEVELOPER_COFFEE_NIGHT") return <figure className="coffee-visual" data-visual-id={id}>
    <div className="coffee-symbols" role="img" aria-label={copy.coffee.alt}>
      <div className="coffee-night"><span>{copy.coffee.label}</span><Moon size={24} aria-hidden="true" /></div>
      <div className="coffee-desk" aria-hidden="true"><UserRound size={32} /><Laptop size={64} /><Coffee size={42} /><Cookie size={26} /></div>
    </div>
    <figcaption>{copy.coffee.caption}</figcaption>
  </figure>;
  if (id === "PRESET_DEMO" || id === "EXTENSION_DEMO") return <div className="mini-visual" data-visual-id={id} aria-hidden="true">
    {id === "PRESET_DEMO" ? <LayoutTemplate /> : <Blocks />}<span>{id === "PRESET_DEMO" ? copy.preset : copy.extension}</span>
  </div>;
  return <figure className="workspace-proof" data-visual-id={id}>
    <div className="workspace-mock" role="img" aria-label={id === "PRODUCT_HERO" ? copy.heroAlt : copy.overviewAlt}>
      <div className="mock-toolbar"><span className="mock-mark" /><strong>{copy.workspace}</strong><span className="mock-preset"><LayoutTemplate size={16} /> {copy.presetLabel}</span></div>
      <div className="mock-layout">
        <div className="mock-groups"><small><FolderTree size={15} /> {copy.groupLabel}</small>{copy.groups.map((group, i) => <span key={group} className={i === 0 ? "selected" : undefined}>{group}</span>)}<small><Blocks size={15} /> {copy.extensionLabel}</small></div>
        <div className="mock-accounts"><small>{copy.accountLabel}</small>{copy.accounts.map((account, i) => <span key={account} className={i === 0 ? "selected" : undefined}><i>{account.slice(0, 1)}</i>{account}</span>)}</div>
        <div className="mock-browser"><small><Layers3 size={15} /> {copy.tabLabel}</small><div className="mock-tabs">{copy.tabs.map(tab => <span key={tab}>{tab}</span>)}</div><div className="mock-canvas"><ShieldCheck /><strong>{copy.activeAccount}</strong><p>{copy.context}</p><span>{copy.session}</span><div className="mock-lines"><i /><i /><i /></div></div></div>
      </div>
    </div>
    <figcaption>{copy.caption}</figcaption>
    {id === "MAIN_PRODUCT_OVERVIEW" && <ol className="visual-annotations">{copy.annotations.map(label => <li key={label}>{label}</li>)}</ol>}
  </figure>;
}

export function WorkflowImage({ side }: { side: "before" | "after" }) {
  const { resources } = usePublicLanguage();
  const copy = resources.visual;
  const asset = workflowAssets[side];
  const alt = side === "before" ? copy.beforeAlt : copy.afterAlt;
  return <ExpandableImage src={asset.webp[asset.webp.length - 1].src} alt={alt}><MarketingImage asset={asset} alt={alt} sizes="(max-width: 640px) calc(100vw - 84px), (max-width: 1200px) calc((100vw - 170px) / 2), 530px" /></ExpandableImage>;
}
