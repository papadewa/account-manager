import { AlertCircle, Inbox, LoaderCircle, RefreshCw } from "lucide-react";

export function LoadingState({ label = "Memuat data…" }: { label?: string }) {
  return <div className="state-card" role="status"><LoaderCircle className="spin" /><p>{label}</p></div>;
}

export function EmptyState({ title, message }: { title: string; message: string }) {
  return <div className="state-card"><Inbox /><h3>{title}</h3><p>{message}</p></div>;
}

export function ErrorState({ message, retry, title = "Terjadi kendala", retryLabel = "Coba lagi" }: { message: string; retry?: () => void; title?: string; retryLabel?: string }) {
  return <div className="state-card state-error" role="alert"><AlertCircle /><h3>{title}</h3><p>{message}</p>{retry && <button className="button button-secondary" onClick={retry}><RefreshCw size={17} /> {retryLabel}</button>}</div>;
}
