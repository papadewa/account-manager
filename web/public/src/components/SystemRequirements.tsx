import { Monitor, Sparkles } from "lucide-react";
import { systemRequirements } from "../content/systemRequirements";

export function SystemRequirements() {
  return <section className="system-requirements" aria-labelledby="system-requirements-title">
    <div className="section-heading compact-heading" data-reveal><span className="eyebrow">Persiapan perangkat</span><h2 id="system-requirements-title">Spesifikasi komputer</h2><p>Account Manager dirancang untuk berjalan ringan di Windows. Gunakan spesifikasi optimal untuk pengalaman multi-profil yang lebih lancar.</p></div>
    <div className="requirements-grid">
      <article className="requirement-card" data-reveal data-reveal-delay="1"><Monitor aria-hidden="true" /><h3>{systemRequirements.minimum.title}</h3><ul>{systemRequirements.minimum.items.map(item => <li key={item}>{item}</li>)}</ul></article>
      <article className="requirement-card recommended" data-reveal data-reveal-delay="2"><Sparkles aria-hidden="true" /><h3>{systemRequirements.recommended.title}</h3><ul>{systemRequirements.recommended.items.map(item => <li key={item}>{item}</li>)}</ul></article>
    </div>
  </section>;
}
