import { useEffect, useRef } from "react";
import type { PortalDeviceDto } from "../../../../shared/api-types";

export function ReleaseDeviceDialog({ device, pending, error, onCancel, onConfirm, returnFocus }: {
  device: PortalDeviceDto;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  returnFocus: HTMLElement | null;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const pendingRef = useRef(pending);
  useEffect(() => { pendingRef.current = pending; }, [pending]);
  useEffect(() => {
    confirm.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pendingRef.current) onCancel();
      if (event.key !== "Tab" || !dialog.current) return;
      const focusable = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keydown);
    return () => { document.removeEventListener("keydown", keydown); returnFocus?.focus(); };
  }, [onCancel, returnFocus]);

  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !pending) onCancel(); }}><div className="dialog" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="release-title" aria-describedby="release-description"><span className="eyebrow">Release Device</span><h2 id="release-title">Release {device.displayName}?</h2><p id="release-description">Perangkat akan dihapus dari alokasi perangkat aktif. Akun dan lisensi Anda tidak akan dihapus.</p>{error && <div className="notice error" role="alert">{error}</div>}<div className="dialog-actions"><button className="button button-secondary" onClick={onCancel} disabled={pending}>Cancel</button><button ref={confirm} className="button button-danger" onClick={onConfirm} disabled={pending}>{pending ? "Releasing…" : "Release Device"}</button></div></div></div>;
}
