import React from "react";
import { AlertTriangle, ArrowLeft, RefreshCw } from "lucide-react";

interface StudioErrorBoundaryProps {
  children: React.ReactNode;
  onBackToCanvas?: () => void;
}

interface StudioErrorBoundaryState {
  error: Error | null;
}

/**
 * Keeps a renderer/state failure inside the Studio surface instead of leaving
 * the whole application with an empty body. The fallback is recoverable and
 * preserves the rest of the shell.
 */
export class StudioErrorBoundary extends React.Component<
  StudioErrorBoundaryProps,
  StudioErrorBoundaryState
> {
  state: StudioErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): StudioErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[CreativeStudio] Editor crashed:", error, info.componentStack);
  }

  private reset = () => {
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center bg-[#0B0D11]">
        <div className="w-14 h-14 rounded-2xl bg-danger/10 border border-danger/30 text-danger flex items-center justify-center">
          <AlertTriangle size={26} />
        </div>
        <div>
          <h2 className="text-base font-bold text-text-primary">
            Studio Editor berhenti karena kesalahan state
          </h2>
          <p className="text-xs text-text-muted mt-1 max-w-md">
            Project tetap tersimpan. Kembali ke Canvas untuk memuat ulang editor,
            lalu periksa log diagnostik.
          </p>
          <pre className="mt-3 max-w-xl text-left text-[10px] text-danger/90 bg-black/40 border border-[#252B38] rounded-lg p-3 overflow-auto whitespace-pre-wrap">
            {this.state.error.message}
          </pre>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              this.reset();
              this.props.onBackToCanvas?.();
            }}
            className="px-4 py-2 rounded-xl bg-[#D4AF37] text-sidebar text-xs font-bold flex items-center gap-1.5"
          >
            <ArrowLeft size={14} /> Kembali ke Canvas
          </button>
          <button
            onClick={this.reset}
            className="px-4 py-2 rounded-xl bg-surface border border-border text-text-primary text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw size={14} /> Coba Muat Ulang
          </button>
        </div>
      </div>
    );
  }
}
