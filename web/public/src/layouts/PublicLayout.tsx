import { Menu, Moon, Sun, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useAuth } from "../app/AuthContext";
import { Link, useRouter } from "../app/router";
import { Brand } from "../components/Brand";
import { GoldenConnection } from "../components/ObsidianVisual";
import { ScrollRevealController } from "../components/ScrollRevealController";
import { usePublicLanguage, type PublicLanguage } from "../i18n/PublicLanguage";

export function PublicLayout({ children }: { children: ReactNode }) {
  const { path, search } = useRouter();
  const { status } = useAuth();
  const { language, resources, selectLanguage } = usePublicLanguage();
  const copy = resources.common;

  const isEmbedded = useMemo(() => {
    try {
      if (typeof window === "undefined") return false;
      if (search.get("embedded") === "desktop" || window.location.search.includes("embedded=desktop")) {
        sessionStorage.setItem("am_embedded", "desktop");
        return true;
      }
      if (sessionStorage.getItem("am_embedded") === "desktop") return true;
      return window.parent !== window;
    } catch {
      return false;
    }
  }, [search]);

  const links = useMemo(() => {
    const base: [string, string][] = [
      ["/", copy.nav.home],
      ["/features", copy.nav.features],
      ["/pricing", copy.nav.pricing],
    ];
    if (!isEmbedded) {
      base.push(["/download", copy.nav.download]);
    }
    return base;
  }, [copy, isEmbedded]);

  const [open, setOpen] = useState(false);
  const marketingPage = ["/", "/features", "/pricing", "/download"].includes(path);
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try { return localStorage.getItem("account-manager.public-theme") === "light" ? "light" : "dark"; }
    catch { return "dark"; }
  });
  const toggleTheme = () => setTheme(current => {
    const next = current === "dark" ? "light" : "dark";
    try { localStorage.setItem("account-manager.public-theme", next); } catch { /* Theme still works when storage is unavailable. */ }
    return next;
  });
  const themeLabel = language === "id" ? "Mode terang" : "Light mode";
  useEffect(() => setOpen(false), [path]);

  return <div className={marketingPage ? "public-shell story-design" : "public-shell"} data-theme={marketingPage ? theme : undefined}>
    <ScrollRevealController routeKey={path} />
    <header className="public-header">
      <div className="nav-wrap">
        <Brand ariaLabel={copy.nav.brandHome} />
        <button className="mobile-menu" aria-label={open ? copy.nav.closeMenu : copy.nav.openMenu} aria-expanded={open} aria-controls="public-navigation" onClick={() => setOpen(value => !value)}>{open ? <X /> : <Menu />}</button>
        <nav id="public-navigation" aria-label={copy.nav.mainLabel} className={open ? "nav-links open" : "nav-links"}>
          {links.map(([to, label]) => <Link key={to} to={to} className={path === to ? "active" : undefined} ariaCurrent={path === to ? "page" : undefined}>{label}</Link>)}
          <div className="language-switch" role="group" aria-label="Language / Bahasa">{(["id", "en"] as PublicLanguage[]).map(option => <button key={option} type="button" className={language === option ? "active" : undefined} aria-pressed={language === option} aria-label={option === "id" ? "Bahasa Indonesia" : "English"} onClick={() => selectLanguage(option)}>{option.toUpperCase()}</button>)}</div>
          {status === "AUTHENTICATED" ? (
            <Link to="/account" className="button button-small">{copy.nav.account}</Link>
          ) : !isEmbedded ? (
            <Link to="/login" className="button button-small">{copy.nav.login}</Link>
          ) : null}
        </nav>
        {marketingPage && <button type="button" className="theme-toggle" aria-label={themeLabel} aria-pressed={theme === "light"} title={language === "id" ? `Beralih ke mode ${theme === "dark" ? "terang" : "gelap"}` : `Switch to ${theme === "dark" ? "light" : "dark"} mode`} onClick={toggleTheme}>{theme === "dark" ? <Sun size={19} aria-hidden="true" /> : <Moon size={19} aria-hidden="true" />}</button>}
      </div>
    </header>
    <main>{children}</main>
    <footer className="public-footer">
      <GoldenConnection className="footer-connection" />
      <div><Brand ariaLabel={copy.nav.brandHome} /><p>{copy.footer.description}</p></div>
      <nav aria-label={copy.nav.footerLabel}>{links.slice(1).map(([to, label]) => <Link key={to} to={to}>{label}</Link>)}</nav>
      <small>{copy.footer.copyright}</small>
    </footer>
  </div>;
}
