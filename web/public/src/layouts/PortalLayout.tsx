import { Download, Gauge, Laptop, LogOut, ShieldCheck } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useAuth } from "../app/AuthContext";
import { Link, useRouter } from "../app/router";
import { Brand } from "../components/Brand";

const links = [
  ["/account", "Overview", Gauge],
  ["/account/license", "License", ShieldCheck],
  ["/account/devices", "Devices", Laptop],
  ["/account/downloads", "Downloads", Download],
] as const;

export function PortalLayout({ children }: { children: ReactNode }) {
  const { path, navigate } = useRouter();
  const { user, logout, error } = useAuth();
  const [pending, setPending] = useState(false);
  const signOut = async () => {
    setPending(true);
    try { await logout(); navigate("/", { replace: true }); } catch { /* Auth context displays safe error. */ }
    finally { setPending(false); }
  };

  return <div className="portal-shell">
    <aside className="portal-sidebar">
      <Brand />
      <div className="identity">
        {user?.avatarUrl ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <span aria-hidden="true">{user?.displayName?.slice(0, 1).toUpperCase()}</span>}
        <div><strong>{user?.displayName}</strong><small>{user?.email}</small></div>
      </div>
      <nav aria-label="Navigasi akun">{links.map(([to, label, Icon]) => <Link key={to} to={to} className={path === to ? "active" : undefined} ariaCurrent={path === to ? "page" : undefined}><Icon size={18} />{label}</Link>)}</nav>
      <button className="portal-logout" onClick={signOut} disabled={pending}><LogOut size={18} />{pending ? "Keluar…" : "Logout"}</button>
      {error && <p className="inline-error" role="alert">{error}</p>}
    </aside>
    <main className="portal-main">{children}</main>
  </div>;
}
