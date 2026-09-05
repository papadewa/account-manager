import { LogOut, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../../app/AuthContext";
import { useRouter } from "../../app/router";
import { usePageMeta } from "../../hooks/usePageMeta";

export function SuspendedPage() {
  usePageMeta("Account Suspended", "Status akun Account Manager.", true);
  const { logout, error } = useAuth();
  const { navigate } = useRouter();
  const [pending, setPending] = useState(false);
  const signOut = async () => { setPending(true); try { await logout(); navigate("/", { replace: true }); } catch { /* Safe error rendered below. */ } finally { setPending(false); } };
  return <main className="suspended-page"><div className="suspended-card"><ShieldAlert /><span className="eyebrow">Account status</span><h1>Account suspended</h1><p>Akun ini sementara tidak dapat mengakses portal. Hubungi dukungan Account Manager jika Anda memerlukan bantuan.</p>{error && <div className="notice error" role="alert">{error}</div>}<button className="button button-secondary" onClick={signOut} disabled={pending}><LogOut size={18} />{pending ? "Keluar…" : "Logout"}</button></div></main>;
}
