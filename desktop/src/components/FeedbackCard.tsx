import React, { useState } from "react";
import { Star, X, CheckCircle2, MessageSquare, Send, Heart } from "lucide-react";
import { isElectron } from "../lib/utils";

interface FeedbackCardProps {
  onClose: () => void;
  onSubmitted?: () => void;
  currentUser?: { display_name?: string; email?: string } | null;
}

const RATING_LABELS: Record<number, string> = {
  1: "Kurang Memuaskan 🙁",
  2: "Cukup 😐",
  3: "Lumayan 🙂",
  4: "Bagus & Bermanfaat! 😊",
  5: "Sangat Membantu & Luar Biasa! 🚀",
};

export function FeedbackCard({ onClose, onSubmitted, currentUser }: FeedbackCardProps) {
  const [rating, setRating] = useState<number>(0);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [comment, setComment] = useState("");
  const [displayName, setDisplayName] = useState(currentUser?.display_name || "");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const effectiveRating = hoverRating || rating;

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (rating === 0) {
      setErrorMessage("Silakan pilih rating bintang terlebih dahulu.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage("");

    try {
      if (isElectron() && (window as any).api?.feedbackSubmit) {
        await (window as any).api.feedbackSubmit({
          rating,
          comment: comment.trim(),
          display_name: displayName.trim() || currentUser?.display_name || "Pengguna Account Manager",
        });
      } else {
        // Fallback or browser simulation
        await fetch("/api/v1/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rating,
            comment: comment.trim(),
            display_name: displayName.trim() || currentUser?.display_name || "Pengguna Account Manager",
          }),
        });
      }

      setIsSuccess(true);
      if (onSubmitted) onSubmitted();

      setTimeout(() => {
        onClose();
      }, 2500);
    } catch (err: any) {
      let msg = err?.message || "";
      if (msg.includes("Error invoking remote method")) {
        msg = msg.replace(/^Error invoking remote method '[^']+':\s*/i, "");
      }
      if (msg.includes("ApiClientError:")) {
        msg = msg.replace(/^ApiClientError:\s*/i, "");
      }
      if (!msg || msg.includes("unexpected server error")) {
        msg = "Gagal mengirim masukan ke server. Silakan pastikan koneksi internet Anda aktif dan coba lagi.";
      }
      setErrorMessage(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <aside
      aria-label="Feedback & Testimoni"
      className="fixed bottom-6 right-6 z-50 pointer-events-auto select-text animate-slide-up"
    >
      <div className="w-[370px] max-w-[calc(100vw-2.5rem)] max-h-[calc(100vh-4rem)] overflow-y-auto rounded-2xl bg-surface/98 border border-accent/40 shadow-[0_20px_50px_rgba(0,0,0,0.85)] backdrop-blur-xl p-5 text-left transition-all duration-300 batik-corner">
      {/* Top Header */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-accent/15 border border-accent/30 flex items-center justify-center text-accent shadow-gold-glow">
            <Heart size={16} className="fill-accent/20" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-text-primary leading-tight">
              Suka dengan Account Manager?
            </h4>
            <p className="text-[11px] text-text-muted mt-0.5">
              Bantu kami menjadi lebih baik dengan ulasan Anda
            </p>
          </div>
        </div>
        <button
          onClick={onClose}
          className="text-text-muted hover:text-text-primary p-1 rounded-lg hover:bg-surface-2 transition-colors cursor-pointer"
          title="Tutup (Nanti Saja)"
        >
          <X size={15} />
        </button>
      </div>

      {isSuccess ? (
        <div className="py-6 text-center space-y-2.5 animate-fade-in">
          <div className="w-12 h-12 rounded-full bg-success/20 border border-success/40 mx-auto flex items-center justify-center text-success shadow-lg">
            <CheckCircle2 size={26} />
          </div>
          <div className="text-sm font-bold text-text-primary">Terima Kasih Banyak! 🙏</div>
          <p className="text-xs text-text-muted leading-relaxed px-2">
            Rating dan masukan Anda sangat berharga bagi pengembangan fitur Account Manager berikutnya.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Interactive Star Rating */}
          <div className="flex flex-col items-center py-2 bg-bg/60 rounded-xl border border-border/80">
            <div className="flex items-center gap-1.5" onMouseLeave={() => setHoverRating(0)}>
              {[1, 2, 3, 4, 5].map((star) => {
                const isFilled = star <= effectiveRating;
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => {
                      setRating(star);
                      setErrorMessage("");
                    }}
                    onMouseEnter={() => setHoverRating(star)}
                    className="p-1 transition-transform hover:scale-115 focus:outline-none cursor-pointer"
                    title={`${star} Bintang`}
                  >
                    <Star
                      size={26}
                      className={`transition-colors duration-150 ${
                        isFilled
                          ? "text-accent fill-accent drop-shadow-[0_0_8px_rgba(217,119,6,0.5)]"
                          : "text-text-muted/40 hover:text-accent/60"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
            <div className="text-[11px] font-medium text-accent mt-1.5 h-4">
              {effectiveRating > 0 ? RATING_LABELS[effectiveRating] : "Pilih 1 sampai 5 bintang"}
            </div>
          </div>

          {/* Comment Textarea */}
          <div className="space-y-1">
            <div className="flex justify-between items-center text-[10px] text-text-muted">
              <span className="flex items-center gap-1">
                <MessageSquare size={11} /> Ulasan atau Saran (opsional):
              </span>
              <span>{comment.length}/1000</span>
            </div>
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value.slice(0, 1000))}
              placeholder="Ceritakan apa yang paling Anda sukai atau saran fitur yang Anda perlukan..."
              rows={3}
              className="w-full text-xs rounded-xl bg-bg border border-border px-3 py-2 text-text-primary placeholder:text-text-muted/50 outline-none focus:border-accent resize-none transition-colors"
            />
          </div>

          {/* Display Name Input */}
          <div>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value.slice(0, 100))}
              placeholder="Nama Anda (opsional untuk testimoni)"
              className="w-full h-8 text-xs rounded-lg bg-bg border border-border px-3 text-text-primary placeholder:text-text-muted/50 outline-none focus:border-accent transition-colors"
            />
          </div>

          {/* Error message */}
          {errorMessage && (
            <div className="text-[11px] text-danger bg-danger/10 border border-danger/20 px-2.5 py-1.5 rounded-lg leading-tight">
              {errorMessage}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-9 rounded-input bg-surface-2 border border-border text-text-secondary hover:text-text-primary hover:border-accent/30 text-xs font-semibold transition-colors cursor-pointer"
            >
              Nanti Saja
            </button>
            <button
              type="submit"
              disabled={isSubmitting || rating === 0}
              className="flex-1 h-9 rounded-input gold-btn-gradient text-accent-ink text-xs font-bold shadow-gold-glow hover:brightness-110 flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Send size={12} />
              <span>{isSubmitting ? "Mengirim..." : "Kirim Masukan"}</span>
            </button>
          </div>
        </form>
      )}
      </div>
    </aside>
  );
}
