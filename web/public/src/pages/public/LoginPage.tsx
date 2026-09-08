import { Globe2, ShieldCheck } from "lucide-react";
import { useAuth } from "../../app/AuthContext";
import { Link, useRouter } from "../../app/router";
import { usePageMeta } from "../../hooks/usePageMeta";
import { usePublicLanguage } from "../../i18n/PublicLanguage";

export function LoginPage() {
  const { resources } = usePublicLanguage();
  const copy = resources.common.login;
  usePageMeta("Login", copy.meta, true);
  const { search } = useRouter();
  const { status } = useAuth();
  const code = search.get("auth_error")?.toLowerCase();
  const message = code ? copy.errors[code as keyof typeof copy.errors] || copy.errors.authentication_failed : null;
  if (status === "AUTHENTICATED") return <section className="login-wrap"><div className="login-card"><h1>{copy.already}</h1><Link to="/account" className="button">{copy.openAccount}</Link></div></section>;
  return <section className="login-wrap"><div className="login-card"><img src="/app_icon.png" alt="Account Manager" /><span className="eyebrow">{copy.portal}</span><h1>{copy.welcome}</h1><p>{copy.description}</p>{message && <div className="notice error" role="alert">{message}</div>}<a className="button google-button" href="/api/v1/web-auth/google/start?return_to=%2Faccount"><Globe2 size={20} /> {copy.continue}</a><div className="security-note"><ShieldCheck size={18} /><span>{copy.security}</span></div></div></section>;
}
