import React, { useState, useEffect } from "react";
import {
  Clock,
  RefreshCw,
  Play,
  XCircle,
  AlertTriangle,
  CheckCircle,
  ShieldAlert,
  Search,
  X,
  Database,
  Info,
} from "lucide-react";

interface JobItem {
  id: string;
  projectId: string;
  accountProfileId: string;
  jobType: string;
  status: string;
  currentStage: string;
  progress: number;
  prompt?: string;
  aspectRatio?: string;
  durationSeconds?: number;
  recoveryPolicy: string;
  lastError?: string;
  retryCount: number;
  maxRetries: number;
  createdAt: number;
  updatedAt: number;
  flowVideoUrl?: string;
}

interface CorruptionReport {
  occurred: boolean;
  timestamp?: number;
  corruptBackupPath?: string | null;
  walBackupPath?: string | null;
  reason?: string;
}

interface JobRecoveryPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectProject?: (projectId: string) => void;
}

type FilterTab = "all" | "resume" | "verify" | "retry" | "action";

export const JobRecoveryPanel: React.FC<JobRecoveryPanelProps> = ({
  isOpen,
  onClose,
  onSelectProject,
}) => {
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<FilterTab>("all");
  const [corruptionReport, setCorruptionReport] = useState<CorruptionReport | null>(null);
  const [actionError, setActionError] = useState<{ [jobId: string]: string }>({});

  const loadJobs = async () => {
    setIsLoading(true);
    setActionError({});
    try {
      const api = (window as any).api || (window as any).electronAPI;
      if (api?.invoke) {
        const res = await api.invoke("studio:jobs:listRecovery");
        if (res) {
          const list: JobItem[] = [
            ...(res.safeToResume || []),
            ...(res.verifyWithProvider || []),
            ...(res.safeToRetry || []),
            ...(res.needsUserAction || []),
            ...(res.unrecoverable || []),
          ];
          setJobs(list);
          if (res.corruptionReport?.occurred) {
            setCorruptionReport(res.corruptionReport);
          }
        }
      }
    } catch (e) {
      console.warn("Gagal memuat daftar pekerjaan pemulihan:", e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadJobs();
    }
  }, [isOpen]);

  const handleResume = async (jobId: string) => {
    setActionInProgress(jobId);
    setActionError((prev) => ({ ...prev, [jobId]: "" }));
    try {
      const api = (window as any).api || (window as any).electronAPI;
      if (api?.invoke) {
        const res = await api.invoke("studio:jobs:resume", jobId);
        if (res && res.success === false) {
          setActionError((prev) => ({ ...prev, [jobId]: res.error || "Gagal melanjutkan pekerjaan." }));
        } else {
          await loadJobs();
        }
      }
    } catch (e: any) {
      setActionError((prev) => ({ ...prev, [jobId]: e.message || "Terjadi kesalahan sistem saat melanjutkan." }));
    } finally {
      setActionInProgress(null);
    }
  };

  const handleRetry = async (jobId: string) => {
    setActionInProgress(jobId);
    setActionError((prev) => ({ ...prev, [jobId]: "" }));
    try {
      const api = (window as any).api || (window as any).electronAPI;
      if (api?.invoke) {
        const res = await api.invoke("studio:jobs:retry", jobId);
        if (res && res.success === false) {
          setActionError((prev) => ({ ...prev, [jobId]: res.error || "Gagal mengulang pekerjaan." }));
        } else {
          await loadJobs();
        }
      }
    } catch (e: any) {
      setActionError((prev) => ({ ...prev, [jobId]: e.message || "Terjadi kesalahan sistem saat mengulang." }));
    } finally {
      setActionInProgress(null);
    }
  };

  const handleVerify = async (jobId: string) => {
    setActionInProgress(jobId);
    setActionError((prev) => ({ ...prev, [jobId]: "" }));
    try {
      const api = (window as any).api || (window as any).electronAPI;
      if (api?.invoke) {
        const res = await api.invoke("studio:jobs:verify", jobId);
        if (res && res.success === false) {
          setActionError((prev) => ({
            ...prev,
            [jobId]: res.error || "Hasil generasi belum ditemukan di Google Flow.",
          }));
        }
        await loadJobs();
      }
    } catch (e: any) {
      setActionError((prev) => ({ ...prev, [jobId]: e.message || "Gagal menghubungi Google Flow." }));
    } finally {
      setActionInProgress(null);
    }
  };

  const handleCancel = async (jobId: string) => {
    setActionInProgress(jobId);
    setActionError((prev) => ({ ...prev, [jobId]: "" }));
    try {
      const api = (window as any).api || (window as any).electronAPI;
      if (api?.invoke) {
        await api.invoke("studio:jobs:cancel", jobId);
        await loadJobs();
      }
    } catch (e: any) {
      setActionError((prev) => ({ ...prev, [jobId]: e.message || "Gagal membatalkan pekerjaan." }));
    } finally {
      setActionInProgress(null);
    }
  };

  const handleDismiss = async (jobId: string) => {
    setActionInProgress(jobId);
    try {
      const api = (window as any).api || (window as any).electronAPI;
      if (api?.invoke) {
        await api.invoke("studio:jobs:dismiss", jobId);
        await loadJobs();
      }
    } catch (e: any) {
      console.warn("Gagal mengabaikan pekerjaan:", e);
    } finally {
      setActionInProgress(null);
    }
  };

  if (!isOpen) return null;

  const filteredJobs = jobs.filter((job) => {
    if (activeTab === "resume") return job.recoveryPolicy === "SAFE_TO_RESUME";
    if (activeTab === "verify") return job.recoveryPolicy === "VERIFY_WITH_PROVIDER";
    if (activeTab === "retry") return job.recoveryPolicy === "SAFE_TO_RETRY";
    if (activeTab === "action") return job.recoveryPolicy === "NEEDS_USER_ACTION" || job.status === "NEEDS_USER_ACTION";
    return true;
  });

  const getStatusBadge = (job: JobItem) => {
    switch (job.status) {
      case "COMPLETED":
        return <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-950/80 text-emerald-400 border border-emerald-800/60">Selesai</span>;
      case "RUNNING":
      case "PREPARING":
        return <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-950/80 text-blue-400 border border-blue-800/60">Sedang Berjalan</span>;
      case "WAITING_EXTERNAL":
        return <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-950/80 text-amber-400 border border-amber-800/60">Menunggu Provider</span>;
      case "RECOVERY_PENDING":
        return <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-purple-950/80 text-purple-400 border border-purple-800/60">Dapat Dipulihkan</span>;
      case "RETRYING":
        return <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-cyan-950/80 text-cyan-400 border border-cyan-800/60">Sedang Mengulang</span>;
      case "NEEDS_USER_ACTION":
        return <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-orange-950/80 text-orange-400 border border-orange-800/60">Perlu Tindakan</span>;
      case "FAILED":
        return <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-950/80 text-rose-400 border border-rose-800/60">Gagal</span>;
      case "CANCELLED":
        return <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-900 text-slate-400 border border-slate-700">Dibatalkan</span>;
      default:
        return <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-800 text-slate-300">{job.status}</span>;
    }
  };

  const getPolicyBadge = (policy: string) => {
    switch (policy) {
      case "SAFE_TO_RESUME":
        return <span className="text-[11px] text-emerald-400 font-medium">Aman Dilanjutkan (Hasil Video Tersedia)</span>;
      case "VERIFY_WITH_PROVIDER":
        return <span className="text-[11px] text-amber-400 font-medium">Verifikasi Google Flow Terlebih Dahulu (Anti Duplikasi)</span>;
      case "SAFE_TO_RETRY":
        return <span className="text-[11px] text-blue-400 font-medium">Aman Diulang (Belum Mengonsumsi Kuota Eksternal)</span>;
      case "NEEDS_USER_ACTION":
        return <span className="text-[11px] text-orange-400 font-medium">Memerlukan Konfirmasi Akun / Tindakan Pengguna</span>;
      case "UNRECOVERABLE":
      default:
        return <span className="text-[11px] text-rose-400 font-medium">Tidak Dapat Dipulihkan Otomatis</span>;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl rounded-xl bg-[#14161C] border border-[#2B303B] shadow-2xl flex flex-col max-h-[85vh] overflow-hidden text-text-primary">
        {/* Header */}
        <div className="p-4 bg-[#10131A] border-b border-[#2B303B] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Clock className="text-[#D4AF37]" size={20} />
            <div>
              <h3 className="font-bold text-sm text-text-primary">Manajemen & Pemulihan Pekerjaan Produksi</h3>
              <p className="text-xs text-text-muted">Pekerjaan tersimpan durabel di SQLite lokal dan dipulihkan secara aman tanpa pemborosan kuota.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={loadJobs}
              disabled={isLoading}
              className="p-1.5 rounded hover:bg-[#1E232E] text-text-muted hover:text-text-primary transition-colors"
              title="Segarkan daftar"
            >
              <RefreshCw size={16} className={isLoading ? "animate-spin" : ""} />
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded hover:bg-[#1E232E] text-text-muted hover:text-text-primary transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Corruption Notice Banner */}
        {corruptionReport && (
          <div className="bg-amber-950/60 border-b border-amber-800/60 p-3 px-4 flex items-start gap-2.5 text-xs text-amber-200">
            <ShieldAlert size={16} className="text-amber-400 shrink-0 mt-0.5" />
            <div className="flex-1">
              <span className="font-bold text-amber-300">Pemberitahuan Integritas Basis Data:</span> Database sebelumnya terdeteksi mengalami anomali dan telah diamankan ke:
              <div className="font-mono text-[11px] bg-black/40 px-2 py-0.5 rounded mt-1 text-amber-100 select-all">
                {corruptionReport.corruptBackupPath || "Arsip database korup tersimpan."}
              </div>
            </div>
          </div>
        )}

        {/* Filter Tabs */}
        <div className="flex items-center gap-1.5 px-4 pt-3 pb-1 border-b border-[#262B37] bg-[#12151D] text-xs">
          <button
            onClick={() => setActiveTab("all")}
            className={`px-3 py-1.5 rounded-t font-medium transition-colors ${
              activeTab === "all" ? "bg-[#181C26] text-text-primary border-t-2 border-[#D4AF37]" : "text-text-muted hover:text-text-primary"
            }`}
          >
            Semua ({jobs.length})
          </button>
          <button
            onClick={() => setActiveTab("resume")}
            className={`px-3 py-1.5 rounded-t font-medium transition-colors ${
              activeTab === "resume" ? "bg-[#181C26] text-emerald-400 border-t-2 border-emerald-500" : "text-text-muted hover:text-emerald-400"
            }`}
          >
            Bisa Dilanjutkan ({jobs.filter((j) => j.recoveryPolicy === "SAFE_TO_RESUME").length})
          </button>
          <button
            onClick={() => setActiveTab("verify")}
            className={`px-3 py-1.5 rounded-t font-medium transition-colors ${
              activeTab === "verify" ? "bg-[#181C26] text-amber-400 border-t-2 border-amber-500" : "text-text-muted hover:text-amber-400"
            }`}
          >
            Perlu Verifikasi ({jobs.filter((j) => j.recoveryPolicy === "VERIFY_WITH_PROVIDER").length})
          </button>
          <button
            onClick={() => setActiveTab("retry")}
            className={`px-3 py-1.5 rounded-t font-medium transition-colors ${
              activeTab === "retry" ? "bg-[#181C26] text-blue-400 border-t-2 border-blue-500" : "text-text-muted hover:text-blue-400"
            }`}
          >
            Bisa Diulang ({jobs.filter((j) => j.recoveryPolicy === "SAFE_TO_RETRY").length})
          </button>
          <button
            onClick={() => setActiveTab("action")}
            className={`px-3 py-1.5 rounded-t font-medium transition-colors ${
              activeTab === "action" ? "bg-[#181C26] text-orange-400 border-t-2 border-orange-500" : "text-text-muted hover:text-orange-400"
            }`}
          >
            Perlu Tindakan ({jobs.filter((j) => j.recoveryPolicy === "NEEDS_USER_ACTION" || j.status === "NEEDS_USER_ACTION").length})
          </button>
        </div>

        {/* Content list */}
        <div className="p-4 flex-1 overflow-y-auto space-y-3">
          {filteredJobs.length === 0 ? (
            <div className="text-center py-12 text-text-muted text-xs">
              <CheckCircle size={32} className="mx-auto mb-2 text-emerald-500/60" />
              Tidak ada pekerjaan pada kategori ini.
            </div>
          ) : (
            filteredJobs.map((job) => (
              <div
                key={job.id}
                className="p-3.5 rounded-lg bg-[#181C26] border border-[#262B37] hover:border-[#384052] transition-colors flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {getStatusBadge(job)}
                    <span className="text-xs font-semibold text-text-primary truncate max-w-[280px]">
                      {job.prompt ? `"${job.prompt.slice(0, 52)}..."` : `Job: ${job.id}`}
                    </span>
                  </div>
                  <span className="text-[11px] text-text-muted">
                    Percobaan: <strong className="text-text-primary">{job.retryCount}</strong> / {job.maxRetries}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs text-text-muted bg-[#12141D] p-2 rounded border border-[#1E222D]">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-text-muted uppercase tracking-wider">Kebijakan Pemulihan</span>
                    {getPolicyBadge(job.recoveryPolicy)}
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-text-muted">Tahap Checkpoint Terakhir</span>
                    <div className="text-[11px] text-text-primary font-mono">{job.currentStage}</div>
                  </div>
                </div>

                {job.lastError && (
                  <div className="text-[11px] text-rose-300 bg-rose-950/40 p-2 rounded border border-rose-900/40 flex items-start gap-1.5">
                    <AlertTriangle size={14} className="text-rose-400 shrink-0 mt-0.5" />
                    <span>{job.lastError}</span>
                  </div>
                )}

                {actionError[job.id] && (
                  <div className="text-[11px] text-amber-300 bg-amber-950/40 p-2 rounded border border-amber-900/40 flex items-start gap-1.5">
                    <Info size={14} className="text-amber-400 shrink-0 mt-0.5" />
                    <span>{actionError[job.id]}</span>
                  </div>
                )}

                {/* Actions */}
                <div className="flex items-center justify-end gap-2 pt-1 border-t border-[#262B37]">
                  {/* SAFE_TO_RESUME Action */}
                  {job.recoveryPolicy === "SAFE_TO_RESUME" && (
                    <button
                      onClick={() => handleResume(job.id)}
                      disabled={actionInProgress === job.id}
                      className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      <Play size={12} />
                      {actionInProgress === job.id ? "Melanjutkan..." : "Lanjutkan (Unduh / Terapkan)"}
                    </button>
                  )}

                  {/* VERIFY_WITH_PROVIDER Action */}
                  {job.recoveryPolicy === "VERIFY_WITH_PROVIDER" && (
                    <button
                      onClick={() => handleVerify(job.id)}
                      disabled={actionInProgress === job.id}
                      className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      title="Periksa apakah Google Flow telah selesai me-render video tanpa membuat generasi baru"
                    >
                      <Search size={12} />
                      {actionInProgress === job.id ? "Memeriksa..." : "Verifikasi Provider"}
                    </button>
                  )}

                  {/* SAFE_TO_RETRY Action */}
                  {job.recoveryPolicy === "SAFE_TO_RETRY" && (
                    <button
                      onClick={() => handleRetry(job.id)}
                      disabled={actionInProgress === job.id || job.retryCount >= job.maxRetries}
                      className="px-3 py-1 rounded bg-[#D4AF37] hover:bg-[#E5C158] text-black text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-40"
                    >
                      <RefreshCw size={12} className={actionInProgress === job.id ? "animate-spin" : ""} />
                      {actionInProgress === job.id ? "Mengulang..." : "Ulangi Persiapan"}
                    </button>
                  )}

                  {/* Cancel Button */}
                  {job.status !== "COMPLETED" && job.status !== "CANCELLED" && (
                    <button
                      onClick={() => handleCancel(job.id)}
                      disabled={actionInProgress === job.id}
                      className="px-2.5 py-1 rounded bg-rose-950/60 hover:bg-rose-900/80 text-rose-300 text-xs flex items-center gap-1 transition-colors border border-rose-800/50 disabled:opacity-50"
                    >
                      <XCircle size={12} />
                      Batalkan
                    </button>
                  )}

                  {/* Dismiss Button */}
                  <button
                    onClick={() => handleDismiss(job.id)}
                    disabled={actionInProgress === job.id}
                    className="px-2.5 py-1 rounded bg-[#202532] hover:bg-[#2A3142] text-text-muted hover:text-text-primary text-xs transition-colors"
                  >
                    Tutup / Abaikan
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
