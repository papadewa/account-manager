import { Check, ArrowUpRight } from "lucide-react";
import { useCallback } from "react";
import { api } from "../../api/client";
import { LoadingState, ErrorState } from "../../components/States";
import { useApiData } from "../../hooks/useApiData";
import { usePageMeta } from "../../hooks/usePageMeta";
import { formatRupiah, safeExternalPurchaseUrl } from "../../utils/format";
import { pricingText } from "../../content/pricingContent";
import { usePublicLanguage } from "../../i18n/PublicLanguage";
import "../../commerce.css";

export function PricingPage() {
  const { resources } = usePublicLanguage();
  const copy = resources.pricing;
  usePageMeta(copy.page.eyebrow, copy.page.subtitle);
  const loader = useCallback(() => api.plans(), []);
  const { data, loading, error, retry } = useApiData(loader);
  const founder = data?.some(plan => plan.pricing_mode === "FOUNDER");
  return <section className="section page-hero commerce-pricing">
    <h1>{copy.page.headingFirstLine}<br />{copy.page.headingSecondLine}</h1>
    <p>{copy.page.subtitle}</p>
    {founder && <div className="founder-banner" data-reveal><strong>{copy.founder.title}</strong><span>{copy.founder.message}</span></div>}
    {loading ? <LoadingState label={copy.page.loading} /> : error ? <ErrorState message={resources.common.state.requestFailed} retry={retry} title={resources.common.state.errorTitle} retryLabel={resources.common.state.retry} /> : <div className="pricing-grid">{data?.map((plan, index) => {
      const content = copy.products[plan.product_code];
      if (!content) return null;
      const yearly = plan.product_code === "PRO_YEARLY";
      const isFounder = plan.pricing_mode === "FOUNDER";
      const url = plan.purchaseAvailability === "AVAILABLE" ? safeExternalPurchaseUrl(plan.external_purchase_url) : null;
      const period = plan.billing_cycle ?? (plan.code === "PRO" ? "LIFETIME" : "FREE");
      const featureValues = Object.fromEntries(Object.entries({ ...plan.limits, devices: plan.activation_limit }).map(([key, value]) => [key, value === null ? copy.labels.unlimited : value]));
      return <article className={`pricing-card${yearly ? " featured" : ""}`} data-product={plan.product_code} data-reveal data-reveal-delay={String(Math.min(index + 1, 4))} key={plan.product_code || plan.code}>
        <div>{content.badge && <span className="best-value">{content.badge}</span>}<h2>{content.title}</h2><p>{content.description}</p></div>
        <div className="price-block"><span>{isFounder ? copy.founder.priceLabel : copy.labels.standardPrice}</span><strong>{formatRupiah(plan.current_price)}</strong>
          <span>{copy.labels.periods[period]}</span>
          {isFounder && <small>{pricingText(copy.founder.standardReference, { price: formatRupiah(plan.standard_price) })}</small>}
          {yearly && plan.savings_percent !== null && <span className="savings">{pricingText(copy.labels.savings, { percent: plan.savings_percent })}</span>}
        </div>
        <ul>{content.features.map((template, index) => <li key={index}><Check />{pricingText(template, featureValues)}</li>)}</ul>
        <div className="price-notes">{content.footnotes.map((note, index) => <small key={index}>{pricingText(note, featureValues)}</small>)}</div>
        <div className="price-action">{plan.code === "FREE" ? <a className="button button-secondary" href="/download">{content.ctaLabel}</a> : url ? <a className="button" href={url} target="_blank" rel="noopener noreferrer">{content.ctaLabel} <ArrowUpRight size={16} /></a> : <button className="button" disabled>{copy.labels.unavailableCta}</button>}</div>
      </article>;
    })}</div>}
    <section className="purchase-guide" data-reveal><h2>{copy.postPurchase.heading}</h2><ol><li>{copy.postPurchase.receiveKey}</li><li>{copy.postPurchase.signIn}</li><li><a href="/account/license">{copy.postPurchase.claimKey}</a></li><li>{copy.postPurchase.desktopStart}</li></ol><p>{copy.postPurchase.footnote}</p></section>
  </section>;
}
