import { Blocks, Download, FolderTree, Layers3, Laptop, MonitorSmartphone, Puzzle, RotateCw, ShieldCheck } from "lucide-react";

export function GoldenConnection({ className = "" }: { className?: string }) {
  return <span className={`golden-connection ${className}`} aria-hidden="true"><i /><i /><i /><i /></span>;
}

const icons = { organization: FolderTree, sessions: ShieldCheck, tabs: Layers3, presets: Layers3, extensions: Puzzle, devices: MonitorSmartphone, controls: RotateCw, updates: Download } as const;

export function FeatureGlyph({ id, index }: { id: string; index: number }) {
  const Icon = icons[id as keyof typeof icons] ?? Blocks;
  return <div className="feature-glyph" aria-hidden="true"><span className="feature-index">{String(index + 1).padStart(2, "0")}</span><div className="glyph-map"><i /><i /><i /><span><Icon /></span></div></div>;
}

export function DownloadVisual() {
  return <div className="download-visual" aria-hidden="true"><div className="download-orbit"><span /><span /><span /></div><div className="download-device"><div className="device-bar"><i /><i /><i /></div><Laptop /><span>AM</span></div><div className="download-path"><i /><i /><i /></div></div>;
}
