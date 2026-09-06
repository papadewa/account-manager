import { Link } from "../../app/router";
import { usePageMeta } from "../../hooks/usePageMeta";
import { featuresContent as copy } from "../../content/featuresContent";
import { FeatureGlyph, GoldenConnection } from "../../components/ObsidianVisual";
import { MarketingImage } from "../../components/MarketingImage";
import marketingAssets from "../../content/marketingAssets.generated.json";
import { visualContent } from "../../content/visualContent";

export function FeaturesPage() {
  usePageMeta(copy.page.eyebrow, copy.page.description);
  return <section className="section page-hero features-page"><GoldenConnection className="page-connection" /><span className="eyebrow">{copy.page.eyebrow}</span><h1>{copy.page.heading}</h1><p>{copy.page.description}</p><div className="feature-grid expanded">{[...copy.items, ...copy.extra].map((item, index) => <article className="feature-card" data-feature={item.id} data-reveal data-reveal-delay={String((index % 2) + 1)} key={item.id}>{index === 0 ? <div className="feature-product-proof"><MarketingImage asset={marketingAssets.overview} alt={visualContent.real.MAIN_PRODUCT_OVERVIEW.alt} sizes="(max-width: 768px) calc(100vw - 58px), 650px" /></div> : <FeatureGlyph id={item.id} index={index} />}<div className="feature-copy"><h2>{item.title}</h2><p>{item.detail}</p></div></article>)}</div><div className="page-cta" data-reveal><h2>{copy.page.ctaHeading}</h2><Link className="button" to="/download">{copy.page.cta}</Link></div></section>;
}
