import React, { useState, useEffect } from "react";
import {
  Puzzle,
  X,
  Plus,
  Trash2,
  RefreshCw,
  Info,
  AlertTriangle,
  CheckCircle,
  Shield,
  Layers,
  Globe,
  UploadCloud,
  FileText,
} from "lucide-react";
import { ExtensionRecord, ExtensionInspection } from "../../types/index.js";

interface ManageExtensionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onExtensionsChanged?: () => void;
  isPro?: boolean;
}

export const ManageExtensionsModal: React.FC<ManageExtensionsModalProps> = ({
  isOpen,
  onClose,
  onExtensionsChanged,
  isPro = true,
}) => {
  const [extensions, setExtensions] = useState<ExtensionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Install workflow states
  const [isInstalling, setIsInstalling] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<ExtensionInspection | null>(null);
  const [globalConfirmed, setGlobalConfirmed] = useState(false);

  // Details view state
  const [selectedDetails, setSelectedDetails] = useState<ExtensionRecord | null>(null);

  // Manual update state
  const [updateTarget, setUpdateTarget] = useState<ExtensionRecord | null>(null);
  const [allowDowngrade, setAllowDowngrade] = useState(false);

  useEffect(() => {
    if (isOpen) {
      loadExtensions();
    }
  }, [isOpen]);

  const loadExtensions = async () => {
    if (!window.api?.extensionsList) return;
    setLoading(true);
    setError(null);
    try {
      const list = await window.api.extensionsList();
      setExtensions(list);
      onExtensionsChanged?.();
    } catch (err: any) {
      setError(err?.message || "Failed to load extensions");
    } finally {
      setLoading(false);
    }
  };

  const handleToggleEnable = async (ext: ExtensionRecord) => {
    if (!isPro) {
      setError("Manajemen Ekstensi Browser adalah fitur PRO. Silakan upgrade lisensi Anda.");
      return;
    }
    if (!window.api?.extensionsToggleEnable) return;
    try {
      await window.api.extensionsToggleEnable(ext.installId, !ext.enabled);
      await loadExtensions();
    } catch (err: any) {
      setError(`Failed to toggle extension: ${err?.message}`);
    }
  };

  const handleRemove = async (ext: ExtensionRecord) => {
    if (!isPro) {
      setError("Manajemen Ekstensi Browser adalah fitur PRO. Silakan upgrade lisensi Anda.");
      return;
    }
    if (!window.api?.extensionsRemove) return;
    const confirmMsg = `Remove extension "${ext.name}"?\n\nThis will remove the extension globally for all Accounts. Individual Account session data (cookies and storage) will be preserved by default.`;
    if (!window.confirm(confirmMsg)) return;

    try {
      await window.api.extensionsRemove(ext.installId);
      if (selectedDetails?.installId === ext.installId) {
        setSelectedDetails(null);
      }
      await loadExtensions();
    } catch (err: any) {
      setError(`Failed to remove extension: ${err?.message}`);
    }
  };

  const handleSelectFolderForInstall = async () => {
    if (!isPro) {
      setError("Manajemen Ekstensi Browser adalah fitur PRO. Silakan upgrade lisensi Anda untuk memasang ekstensi.");
      return;
    }
    if (!window.api?.extensionsSelectFolder || !window.api?.extensionsInspectFolder) return;
    setError(null);
    setInspecting(true);
    try {
      const res = await window.api.extensionsSelectFolder();
      if (res.canceled || !res.folderPath) {
        setInspecting(false);
        return;
      }

      const result = await window.api.extensionsInspectFolder(res.folderPath);
      setInspection(result);
      setGlobalConfirmed(false);
      setIsInstalling(true);
    } catch (err: any) {
      setError(`Inspection failed: ${err?.message}`);
    } finally {
      setInspecting(false);
    }
  };

  const handleConfirmInstall = async () => {
    if (!inspection || !window.api?.extensionsConfirmInstall) return;
    if (!globalConfirmed) {
      setError("Please acknowledge the GLOBAL scope impact before installing.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      await window.api.extensionsConfirmInstall(inspection.stagingId, true);
      setIsInstalling(false);
      setInspection(null);
      await loadExtensions();
    } catch (err: any) {
      setError(`Installation failed: ${err?.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectFolderForUpdate = async (target: ExtensionRecord) => {
    if (!window.api?.extensionsSelectFolder || !window.api?.extensionsUpdateManual) return;
    setError(null);
    try {
      const res = await window.api.extensionsSelectFolder();
      if (res.canceled || !res.folderPath) return;

      setLoading(true);
      await window.api.extensionsUpdateManual(target.installId, res.folderPath, allowDowngrade);
      setUpdateTarget(null);
      setAllowDowngrade(false);
      await loadExtensions();
    } catch (err: any) {
      if (err?.message?.includes("DOWNGRADE_CONFIRMATION_REQUIRED")) {
        setUpdateTarget(target);
        setError("The selected package is an older version. Check 'Confirm downgrade' below to proceed.");
      } else {
        setError(`Manual update failed: ${err?.message}`);
      }
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface border border-border rounded-xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden text-text-primary">
        {/* Header */}
        <div className="px-6 py-4 border-b border-border flex items-center justify-between bg-surface-2/40">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-accent/15 border border-accent/30 flex items-center justify-center text-accent">
              <Puzzle size={20} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-text-primary flex items-center gap-2">
                Manage Extensions
                <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded-full bg-accent/20 text-accent font-medium">
                  Global
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent/20 text-accent border border-accent/40">
                  PRO
                </span>
              </h2>
              <p className="text-xs text-text-muted mt-0.5">
                Supports selected Chrome-compatible extensions. Compatibility depends on manifest version and APIs used.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-surface-2 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Action bar & error banner */}
        <div className="p-4 border-b border-border bg-bg/50 flex items-center justify-between">
          <div className="text-xs text-text-muted">
            Installed Extensions ({extensions.length})
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleSelectFolderForInstall}
              disabled={inspecting || loading}
              className={`h-8 px-3 rounded-lg font-semibold text-xs flex items-center gap-1.5 transition-colors shadow-sm ${
                !isPro
                  ? "bg-surface-2 text-text-muted hover:text-text-primary border border-border"
                  : "bg-accent hover:bg-accent-hover text-accent-ink"
              }`}
            >
              <Plus size={14} />
              <span>{inspecting ? "Inspecting..." : "Install Unpacked Extension"}</span>
              {!isPro && <span className="text-[9px] px-1.5 py-0.2 rounded bg-accent/20 text-accent font-bold">PRO</span>}
            </button>
          </div>
        </div>

        {!isPro && (
          <div className="mx-4 mt-3 p-3.5 rounded-xl bg-accent/10 border border-accent/30 text-xs flex items-center gap-3">
            <Shield size={18} className="text-accent shrink-0" />
            <div className="flex-1 text-text-secondary">
              <strong className="text-accent font-semibold">Fitur Eksklusif PRO Plan:</strong> Pemasangan dan pengelolaan ekstensi browser hanya dapat dilakukan dengan lisensi PRO aktif. Upgrade lisensi Anda untuk mengelola ekstensi Chrome.
            </div>
          </div>
        )}

        {error && (
          <div className="mx-4 mt-3 p-3 rounded-lg bg-danger/10 border border-danger/30 text-danger text-xs flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} className="text-danger hover:underline text-[11px]">
              Dismiss
            </button>
          </div>
        )}

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading && extensions.length === 0 ? (
            <div className="py-12 text-center text-text-muted text-xs flex items-center justify-center gap-2">
              <RefreshCw size={14} className="animate-spin text-accent" />
              <span>Loading extensions...</span>
            </div>
          ) : extensions.length === 0 ? (
            <div className="py-16 text-center text-text-muted">
              <Puzzle size={40} className="mx-auto text-text-muted/40 mb-3" />
              <div className="text-sm font-medium text-text-secondary">No Extensions Installed</div>
              <div className="text-xs text-text-muted max-w-sm mx-auto mt-1 leading-relaxed">
                Click "Install Unpacked Extension" to select a folder containing a supported extension.
                Installed extensions become available across all Accounts.
              </div>
            </div>
          ) : (
            extensions.map((ext) => (
              <div
                key={ext.installId}
                className={`p-4 rounded-xl border transition-all ${
                  ext.enabled
                    ? "bg-surface-2/30 border-border hover:border-accent/30"
                    : "bg-surface-2/10 border-border/50 opacity-70"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center text-accent shrink-0 mt-0.5">
                      <Puzzle size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm text-text-primary truncate">{ext.name}</span>
                        <span className="text-[11px] font-mono text-text-muted">v{ext.version}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-surface border border-border text-text-muted">
                          MV{ext.manifestVersion}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                            ext.compatibilityStatus === "COMPATIBLE"
                              ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                              : ext.compatibilityStatus === "PARTIAL"
                              ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                              : "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                          }`}
                        >
                          {ext.compatibilityStatus}
                        </span>
                        {ext.idStabilityRisk && (
                          <span
                            title="No manifest key: extension ID is based on install path"
                            className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-400 flex items-center gap-0.5"
                          >
                            <AlertTriangle size={10} /> ID Stability Risk
                          </span>
                        )}
                        {ext.tamperState === "TAMPERED" && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-400 font-bold flex items-center gap-0.5">
                            <AlertTriangle size={10} /> TAMPERED
                          </span>
                        )}
                      </div>

                      {ext.description && (
                        <p className="text-xs text-text-muted mt-1 line-clamp-2">{ext.description}</p>
                      )}

                      {ext.lastLoadError && (
                        <div className="text-[11px] text-danger mt-1 flex items-center gap-1">
                          <AlertTriangle size={12} />
                          <span>Last error: {ext.lastLoadError}</span>
                        </div>
                      )}

                      {/* Permissions preview */}
                      <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] text-text-muted">Permissions:</span>
                        {ext.permissions.length === 0 && ext.hostPermissions.length === 0 ? (
                          <span className="text-[10px] text-text-muted italic">None requested</span>
                        ) : (
                          <>
                            {ext.permissions.slice(0, 4).map((p) => (
                              <span
                                key={p}
                                className="text-[10px] px-1.5 py-0.5 rounded bg-bg border border-border text-text-secondary"
                              >
                                {p}
                              </span>
                            ))}
                            {ext.hostPermissions.slice(0, 2).map((h) => (
                              <span
                                key={h}
                                className={`text-[10px] px-1.5 py-0.5 rounded ${
                                  h === "<all_urls>"
                                    ? "bg-amber-500/15 text-amber-400 font-medium border border-amber-500/30"
                                    : "bg-bg border border-border text-text-secondary"
                                }`}
                              >
                                {h}
                              </span>
                            ))}
                            {ext.permissions.length + ext.hostPermissions.length > 6 && (
                              <span className="text-[10px] text-text-muted">
                                +{ext.permissions.length + ext.hostPermissions.length - 6} more
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => setSelectedDetails(ext)}
                      title="View Details"
                      className="w-8 h-8 rounded-lg bg-surface border border-border flex items-center justify-center text-text-muted hover:text-text-primary hover:border-accent/40 transition-colors"
                    >
                      <Info size={14} />
                    </button>
                    <button
                      onClick={() => handleSelectFolderForUpdate(ext)}
                      title="Update Manually"
                      className="w-8 h-8 rounded-lg bg-surface border border-border flex items-center justify-center text-text-muted hover:text-text-primary hover:border-accent/40 transition-colors"
                    >
                      <UploadCloud size={14} />
                    </button>
                    <button
                      onClick={() => handleRemove(ext)}
                      title="Remove Extension"
                      className="w-8 h-8 rounded-lg bg-surface border border-border flex items-center justify-center text-text-muted hover:text-danger hover:border-danger/40 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                    <button
                      onClick={() => handleToggleEnable(ext)}
                      className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 ${
                        ext.enabled
                          ? "bg-accent/20 text-accent hover:bg-accent/30 border border-accent/40"
                          : "bg-surface-2 text-text-muted hover:text-text-primary border border-border"
                      }`}
                    >
                      {ext.enabled ? "Enabled" : "Disabled"}
                    </button>
                  </div>
                </div>

                {updateTarget?.installId === ext.installId && (
                  <div className="mt-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer text-amber-300">
                      <input
                        type="checkbox"
                        checked={allowDowngrade}
                        onChange={(e) => setAllowDowngrade(e.target.checked)}
                        className="rounded bg-bg border-border text-accent focus:ring-accent"
                      />
                      <span>Confirm intentional version downgrade</span>
                    </label>
                    <button
                      onClick={() => handleSelectFolderForUpdate(ext)}
                      disabled={!allowDowngrade}
                      className="px-3 py-1 rounded bg-amber-500 text-sidebar font-semibold text-xs disabled:opacity-50"
                    >
                      Retry Update
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Footer info */}
        <div className="px-6 py-3 border-t border-border bg-surface-2/30 flex items-center justify-between text-xs text-text-muted">
          <div className="flex items-center gap-2">
            <Shield size={13} className="text-accent" />
            <span>Isolated per Account session • Extensions shared globally</span>
          </div>
          <button
            onClick={onClose}
            className="h-8 px-4 rounded-lg bg-surface border border-border hover:bg-surface-2 text-xs font-medium text-text-primary transition-colors"
          >
            Close
          </button>
        </div>
      </div>

      {/* Permission Review & Confirmation Modal */}
      {isInstalling && inspection && (
        <div className="fixed inset-0 z-60 bg-black/80 flex items-center justify-center p-4">
          <div className="bg-surface border border-border rounded-xl shadow-2xl w-full max-w-lg overflow-hidden text-text-primary">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between bg-surface-2/50">
              <div className="flex items-center gap-2">
                <Puzzle size={18} className="text-accent" />
                <h3 className="text-sm font-semibold">Confirm Extension Installation</h3>
              </div>
              <button
                onClick={() => {
                  setIsInstalling(false);
                  setInspection(null);
                }}
                className="text-text-muted hover:text-text-primary"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-base font-semibold text-text-primary">{inspection.manifest.name}</div>
                  <div className="text-text-muted mt-0.5">
                    Version {inspection.manifest.version} • Manifest V{inspection.manifest.manifestVersion}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded font-medium ${
                    inspection.manifest.compatibilityStatus === "COMPATIBLE"
                      ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                      : "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                  }`}
                >
                  {inspection.manifest.compatibilityStatus}
                </span>
              </div>

              {/* GLOBAL Scope Warning */}
              <div className="p-3 rounded-lg bg-accent/10 border border-accent/30 text-accent leading-relaxed">
                <div className="font-semibold flex items-center gap-1.5 mb-1">
                  <Globe size={14} />
                  <span>Global Scope Notice</span>
                </div>
                This extension will be available to all current and future Accounts.
                Each Account maintains its own isolated session and storage.
              </div>

              {/* High Risk / All URLs Alert */}
              {inspection.manifest.highRiskPermissions.includes("<all_urls>") && (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400 leading-relaxed">
                  <div className="font-semibold flex items-center gap-1.5 mb-1">
                    <AlertTriangle size={14} />
                    <span>Broad Site Access (&lt;all_urls&gt;)</span>
                  </div>
                  This extension requests permission to read and modify data on all websites.
                </div>
              )}

              {/* Permissions List */}
              <div>
                <div className="font-medium text-text-secondary mb-1">Requested Permissions:</div>
                {inspection.manifest.permissions.length === 0 && inspection.manifest.hostPermissions.length === 0 ? (
                  <div className="text-text-muted italic">No special permissions requested.</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {inspection.manifest.permissions.map((p) => (
                      <span key={p} className="px-2 py-0.5 rounded bg-bg border border-border text-text-secondary">
                        {p}
                      </span>
                    ))}
                    {inspection.manifest.hostPermissions.map((h) => (
                      <span key={h} className="px-2 py-0.5 rounded bg-bg border border-border text-text-secondary font-mono">
                        {h}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Warnings */}
              {inspection.manifest.compatibilityWarnings.length > 0 && (
                <div className="space-y-1">
                  <div className="font-medium text-amber-400">Compatibility Notes:</div>
                  {inspection.manifest.compatibilityWarnings.map((w, idx) => (
                    <div key={idx} className="text-text-muted flex items-start gap-1.5">
                      <span className="text-amber-400">•</span>
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Acknowledgement */}
              <div className="pt-2 border-t border-border">
                <label className="flex items-start gap-2.5 cursor-pointer text-text-secondary">
                  <input
                    type="checkbox"
                    checked={globalConfirmed}
                    onChange={(e) => setGlobalConfirmed(e.target.checked)}
                    className="mt-0.5 rounded bg-bg border-border text-accent focus:ring-accent"
                  />
                  <span>
                    I understand this extension will be installed globally and loaded into all eligible Account sessions.
                  </span>
                </label>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-border bg-surface-2/50 flex items-center justify-end gap-2">
              <button
                onClick={() => {
                  setIsInstalling(false);
                  setInspection(null);
                }}
                className="h-8 px-3 rounded-lg bg-surface border border-border text-text-secondary hover:text-text-primary text-xs"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmInstall}
                disabled={!globalConfirmed || loading}
                className="h-8 px-4 rounded-lg bg-accent hover:bg-accent-hover text-accent-ink font-semibold text-xs disabled:opacity-50 transition-colors shadow-sm"
              >
                {loading ? "Installing..." : "Install Extension"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Details Modal */}
      {selectedDetails && (
        <div className="fixed inset-0 z-60 bg-black/80 flex items-center justify-center p-4">
          <div className="bg-surface border border-border rounded-xl shadow-2xl w-full max-w-lg overflow-hidden text-text-primary">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between bg-surface-2/50">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Info size={16} className="text-accent" />
                Extension Details: {selectedDetails.name}
              </h3>
              <button onClick={() => setSelectedDetails(null)} className="text-text-muted hover:text-text-primary">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3 max-h-[70vh] overflow-y-auto text-xs font-mono">
              <div>
                <span className="text-text-muted">Internal Install ID: </span>
                <span className="text-text-primary">{selectedDetails.installId}</span>
              </div>
              <div>
                <span className="text-text-muted">Electron Extension ID: </span>
                <span className="text-text-primary">{selectedDetails.extensionId || "(Pending first load)"}</span>
              </div>
              <div>
                <span className="text-text-muted">Version: </span>
                <span className="text-text-primary">
                  {selectedDetails.version} (Manifest V{selectedDetails.manifestVersion})
                </span>
              </div>
              <div>
                <span className="text-text-muted">Status: </span>
                <span className="text-text-primary">
                  {selectedDetails.enabled ? "Enabled" : "Disabled"} • {selectedDetails.compatibilityStatus}
                </span>
              </div>
              <div>
                <span className="text-text-muted">Action Popup: </span>
                <span className="text-text-primary">
                  {selectedDetails.action?.defaultPopup || "None"}
                </span>
              </div>
              <div>
                <span className="text-text-muted">Stable Manifest Key: </span>
                <span className="text-text-primary">{selectedDetails.hasStableKey ? "Yes" : "No (Path-derived)"}</span>
              </div>
              <div>
                <span className="text-text-muted">Package Tree Hash: </span>
                <div className="text-[10px] text-text-secondary break-all bg-bg p-2 rounded border border-border mt-1">
                  {selectedDetails.treeHash}
                </div>
              </div>
              <div>
                <span className="text-text-muted">Permissions: </span>
                <div className="text-text-secondary mt-1">
                  {selectedDetails.permissions.join(", ") || "None"}
                </div>
              </div>
              <div>
                <span className="text-text-muted">Host Permissions: </span>
                <div className="text-text-secondary mt-1">
                  {selectedDetails.hostPermissions.join(", ") || "None"}
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-border bg-surface-2/50 flex justify-end">
              <button
                onClick={() => setSelectedDetails(null)}
                className="h-8 px-4 rounded-lg bg-surface border border-border text-text-primary text-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
