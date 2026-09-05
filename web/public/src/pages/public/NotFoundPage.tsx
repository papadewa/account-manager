import { Link } from "../../app/router";
import { usePageMeta } from "../../hooks/usePageMeta";

export function NotFoundPage() {
  usePageMeta("Page not found", "Halaman yang Anda cari tidak ditemukan.", true);
  return <section className="section not-found"><span>404</span><h1>Halaman tidak ditemukan.</h1><p>Alamat mungkin berubah atau halaman sudah tidak tersedia.</p><Link to="/" className="button">Kembali ke Home</Link></section>;
}
