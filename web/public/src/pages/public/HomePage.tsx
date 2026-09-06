import { ArrowRight, Check, Download, Laptop, Server, ShieldCheck, Star } from "lucide-react";
import { useCallback, useState, useEffect } from "react";
import { Link } from "../../app/router";
import { api, type PublicTestimonialDto } from "../../api/client";
import { useApiData } from "../../hooks/useApiData";
import { usePageMeta } from "../../hooks/usePageMeta";
import { homeContent as copy } from "../../content/homeContent";
import { pricingContent, pricingText } from "../../content/pricingContent";
import { faqContent } from "../../content/faqContent";
import { featuresContent } from "../../content/featuresContent";
import { MarketingVisual, WorkflowImage } from "../../components/MarketingVisual";
import { formatRupiah } from "../../utils/format";
import "../../marketing.css";

export function HomePage() {
  usePageMeta("Home", copy.hero.description);
  const [testimonials, setTestimonials] = useState<PublicTestimonialDto[]>([]);

  useEffect(() => {
    let active = true;
    if (typeof api.testimonials === "function") {
      api.testimonials().then(res => {
        if (active && Array.isArray(res)) setTestimonials(res);
      }).catch(() => {});
    }
    return () => { active = false; };
  }, []);

  const loader = useCallback(() => api.plans(), []);
  const { data, loading, error, retry } = useApiData(loader);
  // Suppress stale values during retry/failure. Marketing never supplies fallback prices.
  const plans = !loading && !error ? data : null;
  const free = plans?.find(plan => plan.product_code === "FREE");
  const monthly = plans?.find(plan => plan.product_code === "PRO_MONTHLY");
  const freeValues = free ? Object.fromEntries(Object.entries({ ...free.limits, devices: free.activation_limit }).map(([key, value]) => [key, value === null ? copy.data.unlimited : value])) : {};
  const unavailable = <div className="marketing-data-state" role="status"><p>{loading ? copy.data.loading : copy.data.unavailable}</p>{!loading && <button className="button button-secondary button-small" onClick={() => void retry()}>{copy.data.retry}</button>}</div>;
  return <div className="marketing-home">
    <section className="marketing-hero section" data-section="hero">
      <div className="hero-copy">
        <span className="eyebrow">{copy.hero.eyebrow}</span>
        <h1>{copy.hero.heading}<br /><span>{copy.hero.emphasis}</span></h1>
        <p className="hero-description">{copy.hero.description}</p><p className="hero-support">{copy.hero.support}</p>
        <div className="hero-actions"><Link to="/download" className="button"><Download size={18} aria-hidden="true" />{copy.hero.primaryCta}</Link><a href="#cara-kerja" className="button button-secondary">{copy.hero.secondaryCta}<ArrowRight size={18} aria-hidden="true" /></a></div>
        <p className="hero-microcopy">{copy.hero.microcopy}</p>
      </div>
      <MarketingVisual id="PRODUCT_HERO" />
    </section>

    <section className="section narrative-section" data-section="problem">
      <header className="narrative-heading" data-reveal><span className="eyebrow">{copy.problem.eyebrow}</span><h2>{copy.problem.heading}</h2><p>{copy.problem.description}</p></header>
      <div className="problem-grid">{copy.problem.items.map((item, i) => <article key={item.title} data-reveal data-reveal-delay={String(Math.min(i + 1, 4))}><span className="step-number" aria-hidden="true">0{i + 1}</span><h3>{item.title}</h3><p>{item.text}</p></article>)}</div>
    </section>

    <section className="section narrative-section reframe-section" data-section="reframe" data-reveal><span className="eyebrow">{copy.reframe.eyebrow}</span><h2>{copy.reframe.heading}</h2><p>{copy.reframe.description}</p></section>

    <section className="section narrative-section" data-section="transformation" data-reveal>
      <header className="narrative-heading"><span className="eyebrow">{copy.transformation.eyebrow}</span><h2>{copy.transformation.heading}</h2></header>
      <MarketingVisual id="WORKFLOW_BEFORE_AFTER"><div className="transformation-grid"><article className="before-panel"><h3>{copy.transformation.beforeLabel}</h3><WorkflowImage side="before" /><ul>{copy.transformation.before.map(text => <li key={text}><span aria-hidden="true">—</span>{text}</li>)}</ul></article><article className="after-panel"><h3>{copy.transformation.afterLabel}</h3><WorkflowImage side="after" /><ul>{copy.transformation.after.map(text => <li key={text}><Check size={18} aria-hidden="true" />{text}</li>)}</ul></article></div></MarketingVisual>
    </section>

    <section id="cara-kerja" className="section narrative-section" data-section="overview" data-reveal tabIndex={-1}>
      <header className="narrative-heading"><span className="eyebrow">{copy.overview.eyebrow}</span><h2>{copy.overview.heading}</h2><p>{copy.overview.description}</p></header>
      <MarketingVisual id="MAIN_PRODUCT_OVERVIEW" />
    </section>

    <section className="section narrative-section" data-section="capabilities">
      <header className="narrative-heading" data-reveal><span className="eyebrow">{copy.capabilities.eyebrow}</span><h2>{copy.capabilities.heading}</h2></header>
      <div className="capability-grid">{featuresContent.items.map((item, i) => <article key={item.id} data-reveal data-reveal-delay={String((i % 2) + 1)}><span className="step-number" aria-hidden="true">0{i + 1}</span><h3>{item.title}</h3><p>{item.detail}</p>{item.id === "presets" && <MarketingVisual id="PRESET_DEMO" />}{item.id === "extensions" && <MarketingVisual id="EXTENSION_DEMO" />}</article>)}</div>
    </section>

    <section className="section narrative-section free-section" data-section="free">
      <div data-reveal><span className="eyebrow">{copy.free.eyebrow}</span><h2>{copy.free.heading}</h2><p>{copy.free.description}</p><Link to="/download" className="button"><Download size={18} aria-hidden="true" />{copy.free.cta}</Link><p className="small-note">{copy.free.note}</p></div>
      <div className="free-offer" data-reveal data-reveal-delay="1"><h3>{copy.free.label}</h3>{free ? <><strong className="free-price">{formatRupiah(free.current_price)}</strong><ul>{copy.free.features.map(template => <li key={template}><Check size={18} aria-hidden="true" />{pricingText(template, freeValues)}</li>)}</ul></> : unavailable}</div>
    </section>

    <section className="section narrative-section" data-section="growth">
      <header className="narrative-heading" data-reveal><span className="eyebrow">{copy.growth.eyebrow}</span><h2>{copy.growth.heading}</h2><p>{copy.growth.description}</p></header>
      <ol className="growth-path" data-reveal data-reveal-delay="1">{copy.growth.steps.map((text, i) => <li key={text}><span aria-hidden="true">0{i + 1}</span><strong>{text}</strong></li>)}</ol>
      <Link to="/pricing" className="text-cta" data-reveal data-reveal-delay="2">{copy.growth.cta}<ArrowRight size={18} aria-hidden="true" /></Link>
    </section>

    <section className="section narrative-section coffee-section" data-section="coffee">
      <div data-reveal><span className="eyebrow">{copy.coffee.eyebrow}</span><h2>{copy.coffee.heading}</h2><p>{copy.coffee.mainCopy}</p><p>{copy.coffee.supportingCopy}</p><p className="coffee-microcopy">{copy.coffee.microcopy}</p><Link to="/pricing" className="text-cta">{copy.coffee.ctaLabel}<ArrowRight size={18} aria-hidden="true" /></Link></div>
      <div data-reveal data-reveal-delay="1"><MarketingVisual id={copy.coffee.illustrationId} /></div>
    </section>

    <section className="section narrative-section price-preview" data-section="pricing">
      <div data-reveal><span className="eyebrow">{copy.pricing.eyebrow}</span><h2>{copy.pricing.heading}</h2><p>{copy.pricing.note}</p></div>
      <div data-reveal data-reveal-delay="1">{monthly ? <><span>{copy.pricing.from}</span><p className="preview-price"><strong>{formatRupiah(monthly.current_price)}</strong> {pricingContent.labels.periods[monthly.billing_cycle ?? "LIFETIME"]}</p>{monthly.pricing_mode === "FOUNDER" && <p className="preview-founder">{pricingContent.founder.title}</p>}</> : unavailable}<Link to="/pricing" className="button button-secondary">{copy.pricing.cta}<ArrowRight size={18} aria-hidden="true" /></Link></div>
    </section>

    <section className="section narrative-section" data-section="privacy">
      <header className="narrative-heading" data-reveal><span className="eyebrow">{copy.privacy.eyebrow}</span><h2>{copy.privacy.heading}</h2></header>
      <div className="privacy-diagram" data-reveal data-reveal-delay="1"><article><Laptop aria-hidden="true" /><h3>{copy.privacy.localTitle}</h3><ul>{copy.privacy.local.map(text => <li key={text}>{text}</li>)}</ul></article><article><Server aria-hidden="true" /><h3>{copy.privacy.serverTitle}</h3><ul>{copy.privacy.server.map(text => <li key={text}>{text}</li>)}</ul></article></div>
      <p className="privacy-note" data-reveal data-reveal-delay="2"><ShieldCheck size={22} aria-hidden="true" />{copy.privacy.note}</p><p className="privacy-support" data-reveal data-reveal-delay="2">{copy.privacy.support}</p>
    </section>

    <section className="section narrative-section proof-section" data-section="proof">
      <header className="narrative-heading" data-reveal><span className="eyebrow">{copy.proof.eyebrow}</span><h2>{copy.proof.heading}</h2><p>{copy.proof.description}</p></header>
      <ul className="product-proof-list" data-reveal data-reveal-delay="1">{copy.proof.items.map(text => <li key={text}><Check size={16} aria-hidden="true" />{text}</li>)}</ul>
    </section>

    {/* Inactive when no testimonials. Genuine, consented proof is displayed when featured reviews exist. */}
    <section className="section narrative-section" data-section="social" data-reveal hidden={testimonials.length === 0}>
      <header className="narrative-heading">
        <h2>{copy.social.heading}</h2>
        <p>{copy.social.description}</p>
      </header>
      {testimonials.length > 0 && (
        <div className="testimonials-grid">
          {testimonials.map(item => (
            <div key={item.id} className="testimonial-card">
              <div className="testimonial-stars">
                {Array.from({ length: item.rating }).map((_, i) => (
                  <Star key={i} size={16} fill="#f59e0b" />
                ))}
              </div>
              <p>"{item.comment}"</p>
              <div className="testimonial-author">— {item.display_name}</div>
            </div>
          ))}
        </div>
      )}
      <MarketingVisual id="SOCIAL_PROOF" />
    </section>

    <section className="section narrative-section faq-section" data-section="faq">
      <header className="narrative-heading" data-reveal><span className="eyebrow">{copy.faq.eyebrow}</span><h2>{copy.faq.heading}</h2></header>
      <div data-reveal data-reveal-delay="1">{faqContent.map(item => <details key={item.question}><summary>{item.question}</summary><p>{!monthly && item.unavailableAnswer ? item.unavailableAnswer : pricingText(item.answer, { proDevices: monthly?.activation_limit ?? copy.data.unknown })}</p></details>)}</div>
    </section>

    <section className="section narrative-section closing-section" data-section="final" data-reveal><span className="eyebrow">{copy.final.eyebrow}</span><h2>{copy.final.heading}</h2><p>{copy.final.description}</p><div className="hero-actions"><Link to="/download" className="button">{copy.final.primaryCta}</Link><Link to="/pricing" className="button button-secondary">{copy.final.secondaryCta}</Link></div></section>
  </div>;
}
