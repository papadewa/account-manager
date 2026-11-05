import React, { useState, useRef, useEffect } from "react";
import { Globe, Check, Loader2, Sparkles, Settings2, X, ShieldCheck } from "lucide-react";
import type { Account, AccountProxyConfig } from "../types";

interface Props {
  account: Account;
  onUpdate: (updatedConfig: AccountProxyConfig) => Promise<void> | void;
}

interface CountryOption {
  code: string;
  name: string;
  flag: string;
}

const COUNTRIES: CountryOption[] = [
  { code: "DIRECT", name: "Direct (IP Asli)", flag: "🌐" },
  { code: "US", name: "United States", flag: "🇺🇸" },
  { code: "SG", name: "Singapore", flag: "🇸🇬" },
  { code: "JP", name: "Japan", flag: "🇯🇵" },
  { code: "DE", name: "Germany", flag: "🇩🇪" },
  { code: "GB", name: "United Kingdom", flag: "🇬🇧" },
  { code: "FR", name: "France", flag: "🇫🇷" },
  { code: "CA", name: "Canada", flag: "🇨🇦" },
  { code: "ID", name: "Indonesia", flag: "🇮🇩" },
  { code: "CUSTOM", name: "Custom Proxy...", flag: "⚙️" },
];

export const AccountProxySelector: React.FC<Props> = ({ account, onUpdate }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; text: string } | null>(null);

  // Custom proxy form states
  const [customType, setCustomType] = useState<"http" | "https" | "socks5">("http");
  const [customHost, setCustomHost] = useState("");
  const [customPort, setCustomPort] = useState("8080");
  const [customUser, setCustomUser] = useState("");
  const [customPass, setCustomPass] = useState("");

  const popoverRef = useRef<HTMLDivElement>(null);

  const [selectedConfig, setSelectedConfig] = useState<AccountProxyConfig | undefined>(account.proxyConfig);

  useEffect(() => {
    setSelectedConfig(account.proxyConfig);
  }, [account.proxyConfig]);

  const currentConfig = selectedConfig || account.proxyConfig;
  const currentCode = (currentConfig?.enabled && currentConfig?.countryCode) ? currentConfig.countryCode : "DIRECT";
  const activeCountry = COUNTRIES.find((c) => c.code === currentCode) || COUNTRIES[0];

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setTestResult(null);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const handleSelectCountry = async (c: CountryOption) => {
    if (c.code === "CUSTOM") {
      setCustomHost(currentConfig?.host || "");
      setCustomPort(currentConfig?.port ? String(currentConfig.port) : "8080");
      setCustomType((currentConfig?.type as any) || "http");
      setCustomUser(currentConfig?.username || "");
      setCustomPass(currentConfig?.password || "");
      setShowCustomModal(true);
      setIsOpen(false);
      return;
    }

    const newConfig: AccountProxyConfig = {
      enabled: c.code !== "DIRECT",
      countryCode: c.code,
      countryName: c.name,
      type: "http",
    };

    setSelectedConfig(newConfig);
    setIsOpen(false);
    setTestResult(null);
    try {
      await onUpdate(newConfig);
    } catch (err: any) {
      console.error("Gagal menyimpan pilihan proxy:", err);
      setSelectedConfig(account.proxyConfig);
    }
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customHost.trim() || !customPort.trim()) return;

    const newConfig: AccountProxyConfig = {
      enabled: true,
      countryCode: "CUSTOM",
      countryName: `Custom (${customHost.trim()}:${customPort.trim()})`,
      type: customType,
      host: customHost.trim(),
      port: Number(customPort.trim()),
      username: customUser.trim() || undefined,
      password: customPass.trim() || undefined,
    };

    setSelectedConfig(newConfig);
    setShowCustomModal(false);
    try {
      await onUpdate(newConfig);
    } catch (err: any) {
      console.error("Gagal menyimpan custom proxy:", err);
      setSelectedConfig(account.proxyConfig);
    }
  };

  const handleQuickTest = async (code: string) => {
    if (code === "DIRECT") {
      setTestResult({ success: true, text: "Koneksi Langsung (Direct)" });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await (window as any).electronAPI?.proxyTestCountry?.(code);
      if (res?.success) {
        setTestResult({
          success: true,
          text: `🟢 Aktif: ${res.ip || "OK"} (${res.latency || 80}ms)`,
        });
      } else {
        setTestResult({
          success: false,
          text: `🔴 ${res?.error || "Gagal menguji proxy"}`,
        });
      }
    } catch (err: any) {
      setTestResult({
        success: false,
        text: `🔴 ${err?.message || "Error"}`,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className={`relative inline-block ${isOpen ? "z-50" : ""}`} ref={popoverRef} onClick={(e) => e.stopPropagation()}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => {
          setIsOpen(!isOpen);
          setTestResult(null);
        }}
        className={`h-6 px-2 rounded-full border text-[11px] font-medium flex items-center gap-1.5 transition-all shadow-sm ${
          currentCode !== "DIRECT"
            ? "bg-accent/15 border-accent/40 text-accent hover:bg-accent/25"
            : "bg-surface border-border text-text-muted hover:text-text-primary hover:border-accent/40"
        }`}
        title={`Lokasi Proxy/IP: ${activeCountry.name}`}
      >
        <span>{activeCountry.flag}</span>
        <span className="truncate max-w-[120px]">{activeCountry.name}</span>
        <span className="text-[9px] opacity-70">▾</span>
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute right-0 mt-1.5 w-64 rounded-xl bg-surface/95 backdrop-blur-md border border-accent/40 shadow-2xl z-50 p-2 text-left animate-in fade-in zoom-in-95 duration-100">
          <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-accent uppercase flex items-center justify-between border-b border-border/40 pb-1.5 mb-1">
            <span className="flex items-center gap-1">
              <Globe size={11} /> Lokasi Server IP ({COUNTRIES.length} Pilihan)
            </span>
            <span className="text-[9px] font-normal text-text-muted">Auto-Rotate</span>
          </div>

          <div className="max-h-72 overflow-y-auto space-y-0.5 py-1 pr-1">
            {COUNTRIES.map((c) => {
              const isSelected = c.code === currentCode;
              return (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => handleSelectCountry(c)}
                  className={`w-full h-7 px-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
                    isSelected
                      ? "bg-accent/20 text-accent font-semibold"
                      : "text-text-primary hover:bg-accent/10 hover:text-accent"
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <span>{c.flag}</span>
                    <span className="truncate">{c.name}</span>
                  </span>
                  {isSelected && <Check size={12} className="text-accent shrink-0 ml-1" />}
                </button>
              );
            })}
          </div>

          {/* Test connection footer */}
          <div className="mt-1 pt-1.5 border-t border-border/40 flex flex-col gap-1 px-1">
            <button
              type="button"
              disabled={testing}
              onClick={() => handleQuickTest(currentCode)}
              className="w-full h-6 rounded-md bg-bg border border-border hover:border-accent/30 text-[10px] text-text-muted hover:text-text-primary flex items-center justify-center gap-1 transition-all"
            >
              {testing ? (
                <>
                  <Loader2 size={10} className="animate-spin text-accent" />
                  <span>Menguji server...</span>
                </>
              ) : (
                <>
                  <Sparkles size={10} className="text-accent" />
                  <span>Tes Koneksi ({activeCountry.name})</span>
                </>
              )}
            </button>
            {testResult && (
              <div
                className={`text-[10px] px-2 py-1 rounded border leading-tight ${
                  testResult.success
                    ? "bg-success/10 border-success/30 text-success"
                    : "bg-danger/10 border-danger/30 text-danger"
                }`}
              >
                {testResult.text}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Custom Proxy Modal Dialog */}
      {showCustomModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
          <div
            className="w-full max-w-sm rounded-2xl bg-surface border border-accent/40 shadow-2xl p-5 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2 font-semibold text-text-primary text-sm">
                <Settings2 size={16} className="text-accent" />
                <span>Pengaturan Custom Proxy</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomModal(false)}
                className="text-text-muted hover:text-text-primary p-1 rounded-md"
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleSaveCustom} className="mt-4 space-y-3">
              <div>
                <label className="block text-[11px] text-text-muted mb-1">Tipe Protokol</label>
                <div className="grid grid-cols-3 gap-2">
                  {(["http", "https", "socks5"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setCustomType(t)}
                      className={`h-7 rounded-lg text-xs font-semibold uppercase border transition-all ${
                        customType === t
                          ? "bg-accent/20 border-accent text-accent"
                          : "bg-bg border-border text-text-muted hover:border-accent/30"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-[11px] text-text-muted mb-1">Host / IP</label>
                  <input
                    type="text"
                    required
                    placeholder="misal: 104.28.19.4"
                    value={customHost}
                    onChange={(e) => setCustomHost(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-input bg-bg border border-border text-xs text-text-primary focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-text-muted mb-1">Port</label>
                  <input
                    type="number"
                    required
                    placeholder="8080"
                    value={customPort}
                    onChange={(e) => setCustomPort(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-input bg-bg border border-border text-xs text-text-primary focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-text-muted mb-1">Username (Opsional)</label>
                  <input
                    type="text"
                    placeholder="user"
                    value={customUser}
                    onChange={(e) => setCustomUser(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-input bg-bg border border-border text-xs text-text-primary focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-text-muted mb-1">Password (Opsional)</label>
                  <input
                    type="password"
                    placeholder="pass"
                    value={customPass}
                    onChange={(e) => setCustomPass(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-input bg-bg border border-border text-xs text-text-primary focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCustomModal(false)}
                  className="h-8 px-3 rounded-input bg-bg border border-border text-xs text-text-muted hover:text-text-primary"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="h-8 px-4 rounded-input gold-btn-gradient text-sidebar font-semibold text-xs shadow-gold-glow"
                >
                  Simpan Proxy
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
