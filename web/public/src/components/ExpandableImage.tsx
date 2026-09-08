import { useEffect, useRef, useState, type ReactNode } from "react";
import { X, ZoomIn } from "lucide-react";
import { usePublicLanguage } from "../i18n/PublicLanguage";

/** Native modal keeps focus inside the viewer and supports Escape to close. */
export function ExpandableImage({ src, alt, children }: { src: string; alt: string; children: ReactNode }) {
  const { language } = usePublicLanguage();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!open || !dialog.current) return;
    const viewer = dialog.current;
    const previousOverflow = document.body.style.overflow;
    viewer.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      viewer.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);
  const closeLabel = language === "id" ? "Tutup gambar" : "Close image";
  return <>
    <button type="button" className="image-expand-trigger" aria-label={`${language === "id" ? "Perbesar gambar" : "Enlarge image"}: ${alt}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {children}<span className="image-zoom-hint" aria-hidden="true"><ZoomIn size={18} /></span>
    </button>
    {open && <dialog ref={dialog} className="image-lightbox" aria-label={alt} onClose={() => setOpen(false)} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) event.currentTarget.close();
    }}>
      <div className="image-lightbox-toolbar"><p>{alt}</p><button type="button" autoFocus aria-label={closeLabel} onClick={() => dialog.current?.close()}><X size={22} aria-hidden="true" /></button></div>
      <img className="image-lightbox-full" src={src} alt={alt} />
    </dialog>}
  </>;
}
