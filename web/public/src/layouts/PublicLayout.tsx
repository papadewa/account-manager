import { Menu, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useAuth } from "../app/AuthContext";
import { Link, useRouter } from "../app/router";
import { Brand } from "../components/Brand";
import { GoldenConnection } from "../components/ObsidianVisual";
import { ScrollRevealController } from "../components/ScrollRevealController";

const links = [["/", "Home"], ["/features", "Features"], ["/pricing", "Pricing"], ["/download", "Download"]] as const;

export function PublicLayout({ children }: { children: ReactNode }) {
  const { path } = useRouter();
  const { status } = useAuth();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);

  return <div className="public-shell">
    <ScrollRevealController routeKey={path} />
    <header className="public-header">
      <div className="nav-wrap">
        <Brand />
        <button className="mobile-menu" aria-label={open ? "Tutup menu" : "Buka menu"} aria-expanded={open} aria-controls="public-navigation" onClick={() => setOpen(value => !value)}>{open ? <X /> : <Menu />}</button>
        <nav id="public-navigation" aria-label="Navigasi utama" className={open ? "nav-links open" : "nav-links"}>
          {links.map(([to, label]) => <Link key={to} to={to} className={path === to ? "active" : undefined} ariaCurrent={path === to ? "page" : undefined}>{label}</Link>)}
          <Link to={status === "AUTHENTICATED" ? "/account" : "/login"} className="button button-small">{status === "AUTHENTICATED" ? "My Account" : "Login"}</Link>
        </nav>
      </div>
    </header>
    <main>{children}</main>
    <footer className="public-footer">
      <GoldenConnection className="footer-connection" />
      <div><Brand /><p>Kelola banyak akun dengan ruang kerja desktop yang tetap rapi dan terisolasi.</p></div>
      <nav aria-label="Navigasi footer">{links.slice(1).map(([to, label]) => <Link key={to} to={to}>{label}</Link>)}</nav>
      <small>© 2026 Account Manager. Data workspace tetap berada di perangkat Anda.</small>
    </footer>
  </div>;
}
