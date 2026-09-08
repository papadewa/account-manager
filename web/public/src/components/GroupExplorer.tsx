import { useState } from "react";
import { FolderOpen, UserRound, ArrowRight, Globe } from "lucide-react";
import { usePublicLanguage } from "../i18n/PublicLanguage";

/** Illustrative only: no accounts, cookies, or network requests are created. */
export function GroupExplorer() {
  const { language } = usePublicLanguage();
  const [selected, setSelected] = useState(0);
  const id = language === "id";
  const sites = ["Google", "Canva", "Facebook"];
  const accounts = id ? ["Akun pribadi", "Akun kerja", "Akun tambahan"] : ["Personal account", "Work account", "Additional account"];
  return <div className="group-explorer">
    <div className="group-explorer-heading"><FolderOpen aria-hidden="true" /><strong>GROUP</strong><span>{id ? "Contoh susunan • bukan akun sungguhan" : "Example layout • not real accounts"}</span></div>
    <div className="group-explorer-body">
      <div className="example-sites" role="group" aria-label={id ? "Pilih contoh website" : "Choose an example website"}>{sites.map((site, i) => <button type="button" key={site} aria-pressed={selected === i} onClick={() => setSelected(i)}><Globe size={18} aria-hidden="true" />{site}<ArrowRight size={16} aria-hidden="true" /></button>)}</div>
      <div className="example-accounts" aria-live="polite"><h3>{id ? `Beberapa akun ${sites[selected]}, dalam satu GROUP.` : `Several ${sites[selected]} accounts, in one GROUP.`}</h3><div>{accounts.map(account => <span key={account}><UserRound size={22} aria-hidden="true" /><strong>{account}</strong><small>{id ? "Ruang browser terpisah" : "Separate browser space"}</small></span>)}</div><p>{id ? "Pilih GROUP website, lalu buka akun yang dibutuhkan. Tab dalam akun yang sama memakai session akun tersebut." : "Choose the website GROUP, then open the account you need. Tabs in the same account share that account’s session."}</p></div>
    </div>
  </div>;
}
