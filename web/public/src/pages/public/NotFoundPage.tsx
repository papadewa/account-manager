import { Link } from "../../app/router";
import { usePageMeta } from "../../hooks/usePageMeta";
import { usePublicLanguage } from "../../i18n/PublicLanguage";

export function NotFoundPage() {
  const { resources } = usePublicLanguage();
  const copy = resources.common.notFound;
  usePageMeta(copy.heading, copy.meta, true);
  return <section className="section not-found"><span>404</span><h1>{copy.heading}</h1><p>{copy.description}</p><Link to="/" className="button">{copy.cta}</Link></section>;
}
