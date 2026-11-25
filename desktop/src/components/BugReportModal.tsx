import React, { useEffect, useState } from "react";
import { AlertTriangle, Bug, CheckCircle2, ChevronDown, Send, X } from "lucide-react";
import { isElectron } from "../lib/utils";

export type BugCategory = "BUG" | "CRASH" | "AUTH" | "PERFORMANCE" | "OTHER";
export type AnonymousReason = "LOGIN_FAILURE" | "OAUTH_FAILURE" | "STARTUP_FAILURE" | "CRASH_BEFORE_AUTH";

const CATEGORY_LABELS: { value: BugCategory; label: string }[] = [
  { value: "BUG", label: "Bug" },
  { value: "CRASH", label: "Crash" },
  { value: "AUTH", label: "Akun / Login" },
  { value: "PERFORMANCE", label: "Performa" },
  { value: "OTHER", label: "Lainnya" },
];

const ANON_REASON_LABELS: { value: AnonymousReason; label: string; categories: BugCategory[] }[] = [
  { value: "LOGIN_FAILURE", label: "Gagal login", categories: ["AUTH"] },
  { value: "OAUTH_FAILURE", label: "Gagal login Google / OAuth", categories: ["AUTH"] },
  { value: "STARTUP_FAILURE", label: "Gagal saat startup aplikasi", categories: ["BUG", "CRASH"] },
  { value: "CRASH_BEFORE_AUTH", label: "Crash sebelum login", categories: ["CRASH"] },
];

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 3000;
const EMAIL_MAX = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface BugReportModalProps {
  onClose: () => void;
  onSubmitted?: (reportId?: string) => void;
  currentUser?: { email?: string } | null;
  initialCategory?: BugCategory;
  /** Set when opened from a known unauthenticated failure context. */
  defaultAnonymousReason?: AnonymousReason | null;
}

type SubmitState = "IDLE" | "SUBMITTING" | "SUCCESS" | "ERROR";

/** Pure server/network error → user message mapping (unit-tested). No raw backend text shown. */
export function mapBugSubmitError(code: string | undefined, status: number | null): string {
  if (status === 400 || code === "INVALID_BUG_REPORT" || code === "INVALID_BUG_BODY") {
    return "Laporan belum valid. Periksa kembali judul, deskripsi, dan email kontak.";
  }
  if (status === 401 || code === "UNAUTHORIZED" || code === "INVALID_TOKEN" || code === "TOKEN_EXPIRED") {
    return "Sesi login bermasalah. Silakan login ulang, atau kirim tanpa login bila tersedia.";
  }
  if (status === 413 || code === "DIAGNOSTICS_TOO_LARGE") {
    return "Data laporan terlalu besar. Coba persingkat deskripsi atau matikan data diagnostik.";
  }
  if (status === 429 || code === "RATE_LIMIT_EXCEEDED") {
    return "Terlalu banyak laporan dalam waktu singkat. Tunggu beberapa saat lalu coba lagi.";
  }
  if (status !== null && status >= 500) {
    return "Server sedang bermasalah. Coba lagi nanti.";
  }
  return "Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.";
}

export function BugReportModal({
  onClose,
  onSubmitted,
  currentUser,
  initialCategory,
  defaultAnonymousReason,
}: BugReportModalProps) {
  const isAuthenticated = Boolean(currentUser);
  const [category, setCategory] = useState<BugCategory>(initialCategory || "BUG");
  const [anonReason, setAnonReason] = useState<AnonymousReason | "">(
    !currentUser ? (defaultAnonymousReason || "") : ""
  );
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [contactEmail, setContactEmail] = useState(currentUser?.email || "");
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [showPreview, setShowPreview] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [state, setState] = useState<SubmitState>("IDLE");
  const [errorMessage, setErrorMessage] = useState("");
  const [successId, setSuccessId] = useState("");
  const [offerAnonRetry, setOfferAnonRetry] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (isElectron() && (window as any).api?.bugGetDiagnostics) {
          const data = await (window as any).api.bugGetDiagnostics();
          if (!cancelled) setPreview(data);
        } else if (!cancelled) {
          setPreviewFailed(true);
        }
      } catch {
        if (!cancelled) setPreviewFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const allowedCategories: BugCategory[] = !isAuthenticated && anonReason
    ? (ANON_REASON_LABELS.find(r => r.value === anonReason)?.categories || [])
    : CATEGORY_LABELS.map(c => c.value);

  useEffect(() => {
    if (!isAuthenticated && anonReason && !allowedCategories.includes(category)) {
      const first = ANON_REASON_LABELS.find(r => r.value === anonReason)?.categories[0];
      if (first) setCategory(first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anonReason]);

  // Internal anonymous context (no visible "Konteks laporan" section — the reason
  // is derived from the category so the form stays focused on user-facing input).
  function effectiveAnonReason(cat: BugCategory): AnonymousReason | "" {
    if (anonReason) return anonReason;
    if (cat === "AUTH") return "LOGIN_FAILURE";
    if (cat === "CRASH") return "CRASH_BEFORE_AUTH";
    if (cat === "BUG") return "STARTUP_FAILURE";
    return "";
  }

  function validate(): string | null {
    if (!title.trim()) return "Judul laporan wajib diisi.";
    if (title.trim().length > TITLE_MAX) return `Judul maksimal ${TITLE_MAX} karakter.`;
    if (!description.trim()) return "Deskripsi laporan wajib diisi.";
    if (description.trim().length > DESCRIPTION_MAX) return `Deskripsi maksimal ${DESCRIPTION_MAX} karakter.`;
    if (contactEmail.trim() && (contactEmail.trim().length > EMAIL_MAX || !EMAIL_RE.test(contactEmail.trim()))) {
      return "Email kontak tidak valid.";
    }
    if (!isAuthenticated && !effectiveAnonReason(category)) {
      return "Kategori ini memerlukan login. Silakan login terlebih dahulu atau pilih Bug, Crash, atau Akun / Login.";
    }
    return null;
  }

  async function doSubmit(opts?: { anonymousRetry?: boolean }) {
    const problem = validate();
    if (problem) {
      setErrorMessage(problem);
      setState("ERROR");
      return;
    }
    setState("SUBMITTING");
    setErrorMessage("");
    setOfferAnonRetry(false);
    try {
      const fields: any = {
        category,
        title: title.trim(),
        description: description.trim(),
        includeDiagnostics,
      };
      if (contactEmail.trim()) fields.contact_email = contactEmail.trim();
      const useAnonymous = !isAuthenticated || opts?.anonymousRetry === true;
      if (useAnonymous) {
        const reason = effectiveAnonReason(category);
        if (category === "AUTH") fields.anonymous_reason = reason || "LOGIN_FAILURE";
        else if (category === "CRASH") fields.anonymous_reason = reason || "CRASH_BEFORE_AUTH";
        else if (category === "BUG") fields.anonymous_reason = reason || "STARTUP_FAILURE";
        else return Promise.reject(Object.assign(new Error("Anonymous unavailable for this category"), { status: null as number | null, code: "ANON_RETRY_UNAVAILABLE" }));
      }
      let result: any;
      if (isElectron() && (window as any).api?.bugSubmitReport) {
        result = await (window as any).api.bugSubmitReport(fields);
      } else {
        const res = await fetch("/api/v1/bugs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(useAnonymous ? fields : { ...fields, anonymous_reason: undefined }),
        });
        if (!res.ok) {
          const err: any = new Error("submit failed");
          err.status = res.status;
          try { err.code = (await res.json()).error?.code; } catch {}
          throw err;
        }
        result = await res.json().then(j => j.data);
      }
      setSuccessId(result?.id ? String(result.id).slice(0, 12) + "…" : "");
      setState("SUCCESS");
      setTitle("");
      setDescription("");
      if (onSubmitted) onSubmitted(result?.id);
    } catch (e: any) {
      const status = typeof e?.status === "number" ? e.status : null;
      // Explicit restricted anonymous retry: only AUTH/CRASH with matching reason, user-initiated.
      if (status === 401 && isAuthenticated && (category === "AUTH" || category === "CRASH") && !opts?.anonymousRetry) {
        setOfferAnonRetry(true);
      }
      setErrorMessage(mapBugSubmitError(e?.code, status));
      setState("ERROR");
    }
  }

  const previewRows: [string, string][] = preview
    ? [
        ["Versi aplikasi", String(preview.app_version ?? "-")],
        ["Sistem operasi", String(preview.os_info ?? "-")],
        ["Arsitektur", String(preview.architecture ?? "-")],
        ["RAM (ringkas)", `${preview.memoryTotalGB ?? "-"} / ${preview.memoryFreeGB ?? "-"} GB`],
        ["Group / Akun / Preset / Tab", `${preview.groupCount ?? "-"} / ${preview.accountCount ?? "-"} / ${preview.presetCount ?? "-"} / ${preview.tabCount ?? "-"}`],
        ["Kode error terakhir", String(preview.lastErrorCode ?? "-")],
        ["Stack tersanitasi", preview.sanitizedStack ? "tersedia (40 frame / 4 KB maks)" : "tidak ada"],
      ]
    : [];

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="w-full max-w-lg rounded-dialog bg-surface border border-border shadow-card p-6 batik-corner animate-slide-up max-h-[90vh] overflow-y-auto">
        <div className="font-semibold text-text-primary text-base flex items-center gap-2 pb-3 border-b border-border">
          <Bug size={18} className="text-accent" />
          <span>Lapor Bug</span>
          <button onClick={onClose} className="ml-auto text-text-muted hover:text-text-primary" aria-label="Tutup">
            <X size={16} />
          </button>
        </div>

        {state === "SUCCESS" ? (
          <div className="mt-4 text-center py-6">
            <CheckCircle2 size={40} className="mx-auto text-success" />
            <div className="font-semibold text-text-primary mt-3">Laporan terkirim. Terima kasih!</div>
            {successId && <div className="text-xs text-text-muted mt-1 font-mono">ID: {successId}</div>}
            <button onClick={onClose} className="mt-5 h-9 px-5 rounded-input bg-accent text-accent-ink font-semibold text-sm shadow-gold-glow hover:brightness-110">
              Tutup
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div>
              <label className="text-xs font-medium text-text-secondary">Kategori *</label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value as BugCategory)}
                className="mt-1 w-full h-9 px-3 rounded-input bg-bg border border-border text-sm text-text-primary focus:outline-none focus:border-accent"
              >
                {CATEGORY_LABELS.filter(c => allowedCategories.includes(c.value)).map(c => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-text-secondary">Judul * ({title.trim().length}/{TITLE_MAX})</label>
              <input
                value={title}
                onChange={e => setTitle(e.target.value)}
                maxLength={TITLE_MAX + 20}
                placeholder="Ringkasan singkat masalah"
                className="mt-1 w-full h-9 px-3 rounded-input bg-bg border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-text-secondary">Deskripsi * ({description.trim().length}/{DESCRIPTION_MAX})</label>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                maxLength={DESCRIPTION_MAX + 100}
                rows={4}
                placeholder="Langkah terjadi masalah, apa yang diharapkan, apa yang terjadi…"
                className="mt-1 w-full px-3 py-2 rounded-input bg-bg border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-text-secondary">Email kontak (opsional)</label>
              <input
                value={contactEmail}
                onChange={e => setContactEmail(e.target.value)}
                maxLength={EMAIL_MAX + 10}
                placeholder="Untuk tindak lanjut (tidak wajib)"
                className="mt-1 w-full h-9 px-3 rounded-input bg-bg border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent"
              />
            </div>

            <div className="rounded-card bg-bg border border-border p-3">
              <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                <input type="checkbox" checked={includeDiagnostics} onChange={e => setIncludeDiagnostics(e.target.checked)} />
                <span className="text-text-primary font-medium">Sertakan data diagnostik</span>
              </label>
              <div className="text-[11px] text-text-muted mt-1.5 leading-relaxed">
                Data yang akan disertakan: versi aplikasi, sistem operasi, arsitektur, info RAM ringkas,
                jumlah Group/Akun/Preset/Tab, kode error terakhir, dan stack error yang telah disanitasi.
              </div>
              <button
                type="button"
                onClick={() => setShowPreview(v => !v)}
                className="mt-2 text-xs text-accent flex items-center gap-1 hover:underline"
              >
                <ChevronDown size={13} className={showPreview ? "rotate-180 transition-transform" : "transition-transform"} />
                {showPreview ? "Sembunyikan pratinjau" : "Lihat pratinjau diagnostik"}
              </button>
              {showPreview && (
                <div className="mt-2 rounded-input bg-surface border border-border p-2.5 text-[11px] font-mono text-text-secondary whitespace-pre-wrap break-words">
                  {previewFailed || !preview ? (
                    <span>Diagnostik tidak tersedia saat ini.</span>
                  ) : (
                    previewRows.map(([k, v]) => <div key={k}>{k}: {v}</div>)
                  )}
                </div>
              )}
            </div>

            <div className="rounded-card bg-warning/10 border border-warning/30 p-3 text-[11px] text-text-muted leading-relaxed flex gap-2">
              <AlertTriangle size={14} className="text-warning shrink-0 mt-0.5" />
              <span>
                Data diagnostik membantu memperbaiki masalah dan <strong className="text-text-primary">tidak</strong> berisi
                password, token login, cookie, atau License Key. Jangan tulis password, token, atau data sensitif
                di deskripsi.
              </span>
            </div>

            {state === "ERROR" && errorMessage && (
              <div className="text-xs text-danger bg-danger/10 border border-danger/30 rounded-input px-3 py-2">
                {errorMessage}
              </div>
            )}

            {offerAnonRetry && (
              <button
                onClick={() => doSubmit({ anonymousRetry: true })}
                className="w-full h-9 rounded-input bg-surface border border-border text-xs text-text-primary hover:border-accent/40"
              >
                Sesi login bermasalah — kirim tanpa login sebagai laporan {category === "AUTH" ? "gagal login" : "crash"}
              </button>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button onClick={onClose} className="h-9 px-4 rounded-input bg-bg border border-border text-sm text-text-secondary hover:border-accent/30">
                Batal
              </button>
              <button
                onClick={() => doSubmit()}
                disabled={state === "SUBMITTING"}
                className="h-9 px-5 rounded-input bg-gradient-to-br from-accent to-accent-2 text-accent-ink font-semibold text-sm shadow-gold-glow hover:brightness-110 disabled:opacity-50 flex items-center gap-1.5"
              >
                <Send size={14} />
                <span>{state === "SUBMITTING" ? "Mengirim…" : "Kirim Laporan"}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
