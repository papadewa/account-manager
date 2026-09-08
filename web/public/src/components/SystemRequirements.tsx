import { Monitor, Sparkles } from "lucide-react";
import { usePublicLanguage } from "../i18n/PublicLanguage";

export function SystemRequirements() {
  const { resources } = usePublicLanguage();
  const systemRequirements = resources.requirements;
  const copy = resources.download.page;
  return <section className="system-requirements" aria-labelledby="system-requirements-title">
    <div className="section-heading compact-heading" data-reveal><span className="eyebrow">{copy.preparation}</span><h2 id="system-requirements-title">{copy.requirementsHeading}</h2><p>{copy.requirementsDescription}</p></div>
    <div className="requirements-grid">
      <article className="requirement-card" data-reveal data-reveal-delay="1"><Monitor aria-hidden="true" /><h3>{systemRequirements.minimum.title}</h3><ul>{systemRequirements.minimum.items.map(item => <li key={item}>{item}</li>)}</ul></article>
      <article className="requirement-card recommended" data-reveal data-reveal-delay="2"><Sparkles aria-hidden="true" /><h3>{systemRequirements.recommended.title}</h3><ul>{systemRequirements.recommended.items.map(item => <li key={item}>{item}</li>)}</ul></article>
    </div>
  </section>;
}
