import { Link } from "../../app/router";
import { usePageMeta } from "../../hooks/usePageMeta";
import { featuresContent as copy } from "../../content/featuresContent";

export function FeaturesPage() {
  usePageMeta(copy.page.eyebrow, copy.page.description);
  return <section className="section page-hero"><span className="eyebrow">{copy.page.eyebrow}</span><h1>{copy.page.heading}</h1><p>{copy.page.description}</p><div className="feature-grid expanded">{[...copy.items, ...copy.extra].map(item => <article className="feature-card" key={item.id}><h2>{item.title}</h2><p>{item.detail}</p></article>)}</div><div className="page-cta"><h2>{copy.page.ctaHeading}</h2><Link className="button" to="/download">{copy.page.cta}</Link></div></section>;
}
