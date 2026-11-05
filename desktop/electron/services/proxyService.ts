import net from "net";
import http from "http";
import fs from "fs";
import path from "path";
import { getCacheDir } from "../portable.js";

export interface CountryOption {
  code: string;
  name: string;
  flag: string;
}

export interface AccountProxyConfig {
  enabled: boolean;
  countryCode: string; // "DIRECT" | "US" | "SG" | "JP" | "DE" | "GB" | "FR" | "CA" | "ID" | "CUSTOM"
  countryName?: string;
  type?: "http" | "https" | "socks5" | "direct";
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  lastTestedIp?: string;
  lastTestedAt?: number;
}

export interface WorkingProxy {
  host: string;
  port: number;
  countryCode: string;
  ip: string;
  verifiedAt: number;
  latency?: number;
}

export const SUPPORTED_COUNTRIES: CountryOption[] = [
  { code: "DIRECT", name: "Direct (IP Asli)", flag: "🌐" },
  { code: "US", name: "United States", flag: "🇺🇸" },
  { code: "SG", name: "Singapore", flag: "🇸🇬" },
  { code: "JP", name: "Japan", flag: "🇯🇵" },
  { code: "DE", name: "Germany", flag: "🇩🇪" },
  { code: "GB", name: "United Kingdom", flag: "🇬🇧" },
  { code: "FR", name: "France", flag: "🇫🇷" },
  { code: "CA", name: "Canada", flag: "🇨🇦" },
  { code: "ID", name: "Indonesia", flag: "🇮🇩" },
  { code: "CUSTOM", name: "Custom Proxy", flag: "⚙️" },
];

export class ProxyService {
  private cache: Map<string, WorkingProxy> = new Map();
  private inFlightChecks: Map<string, Promise<WorkingProxy | null>> = new Map();
  private customCredentialsBySession: Map<string, { username: string; password: string }> = new Map();
  private cacheFilePath: string;

  constructor() {
    this.cacheFilePath = path.join(getCacheDir(), "proxy_cache.json");
    this.loadDiskCache();
  }

  private loadDiskCache() {
    try {
      if (fs.existsSync(this.cacheFilePath)) {
        const raw = fs.readFileSync(this.cacheFilePath, "utf8");
        const data = JSON.parse(raw);
        if (data && typeof data === "object") {
          const now = Date.now();
          // Only keep cache entries newer than 20 minutes
          for (const [code, item] of Object.entries(data)) {
            const entry = item as WorkingProxy;
            if (entry && entry.host && entry.port && now - entry.verifiedAt < 20 * 60 * 1000) {
              this.cache.set(code, entry);
            }
          }
        }
      }
    } catch {}
  }

  private saveDiskCache() {
    try {
      const obj: Record<string, WorkingProxy> = {};
      for (const [code, item] of this.cache.entries()) {
        obj[code] = item;
      }
      const dir = path.dirname(this.cacheFilePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.cacheFilePath, JSON.stringify(obj, null, 2), "utf8");
    } catch {}
  }

  public getCountries(): CountryOption[] {
    return SUPPORTED_COUNTRIES;
  }

  /**
   * Fast TCP connect check with short timeout.
   */
  private checkTcp(host: string, port: number, timeoutMs = 1800): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(timeoutMs);
      socket.on("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.on("timeout", () => {
        socket.destroy();
        resolve(false);
      });
      socket.on("error", () => {
        socket.destroy();
        resolve(false);
      });
      socket.connect(port, host);
    });
  }

  /**
   * Verifies proxy by sending a fast HTTP request through it.
   */
  private verifyHttpProxy(host: string, port: number, timeoutMs = 2500): Promise<{ ok: boolean; ip?: string; latency: number }> {
    const start = Date.now();
    return new Promise((resolve) => {
      const req = http.request(
        {
          host,
          port,
          path: "http://api.ipify.org?format=json",
          timeout: timeoutMs,
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
          },
        },
        (res) => {
          let body = "";
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => {
            const latency = Date.now() - start;
            try {
              const parsed = JSON.parse(body);
              if (parsed?.ip) {
                resolve({ ok: true, ip: String(parsed.ip), latency });
                return;
              }
            } catch {}
            // If body contains standard IP format
            const ipMatch = body.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
            if (ipMatch) {
              resolve({ ok: true, ip: ipMatch[0], latency });
            } else {
              resolve({ ok: false, latency });
            }
          });
        }
      );
      req.on("error", () => resolve({ ok: false, latency: Date.now() - start }));
      req.on("timeout", () => {
        req.destroy();
        resolve({ ok: false, latency: Date.now() - start });
      });
      req.end();
    });
  }

  /**
   * Fetches fresh proxy list from public providers for a given country.
   */
  private async fetchProxyList(countryCode: string): Promise<string[]> {
    const proxies: string[] = [];
    const code = countryCode.toUpperCase();

    // Source 1: ProxyScrape API v2
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const url = `https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=2500&country=${code}&ssl=all&anonymity=all`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        const text = await res.text();
        const lines = text
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
        proxies.push(...lines);
      }
    } catch {}

    // Source 2: Geonode fallback if needed
    if (proxies.length < 5) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const url = `https://proxylist.geonode.com/api/proxy-list?country=${code}&protocols=http&limit=30&page=1&sort_by=lastChecked&sort_type=desc`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          const json: any = await res.json();
          if (Array.isArray(json?.data)) {
            for (const item of json.data) {
              if (item.ip && item.port) {
                proxies.push(`${item.ip}:${item.port}`);
              }
            }
          }
        }
      } catch {}
    }

    // Deduplicate
    return Array.from(new Set(proxies));
  }

  /**
   * Finds or verifies an active proxy for a specific country code.
   */
  public async getWorkingProxy(countryCode: string, forceFresh = false): Promise<WorkingProxy | null> {
    const code = countryCode.toUpperCase();
    if (code === "DIRECT") return null;

    // Check memory cache first
    const cached = this.cache.get(code);
    const now = Date.now();
    if (!forceFresh && cached && now - cached.verifiedAt < 15 * 60 * 1000) {
      return cached;
    }

    // Deduplicate concurrent checks for the same country
    if (this.inFlightChecks.has(code)) {
      return this.inFlightChecks.get(code)!;
    }

    const checkPromise = (async (): Promise<WorkingProxy | null> => {
      try {
        const list = await this.fetchProxyList(code);
        if (list.length === 0) {
          console.warn(`[ProxyService] No candidate proxies found for country ${code}`);
          return cached || null;
        }

        // Test top 20 candidates with fast TCP connect first
        const candidates = list.slice(0, 20);
        const tcpChecked = await Promise.all(
          candidates.map(async (candidate) => {
            const [host, portStr] = candidate.split(":");
            const port = Number(portStr);
            if (!host || !port) return null;
            const ok = await this.checkTcp(host, port, 1600);
            return ok ? { host, port } : null;
          })
        );

        const openPorts = tcpChecked.filter((c): c is { host: string; port: number } => Boolean(c));
        if (openPorts.length === 0) {
          console.warn(`[ProxyService] No open proxy ports found for country ${code}`);
          return cached || null;
        }

        // Now test HTTP capability on the open ports, take the fastest responder
        for (const candidate of openPorts.slice(0, 5)) {
          const verified = await this.verifyHttpProxy(candidate.host, candidate.port, 2500);
          if (verified.ok) {
            const working: WorkingProxy = {
              host: candidate.host,
              port: candidate.port,
              countryCode: code,
              ip: verified.ip || candidate.host,
              verifiedAt: Date.now(),
              latency: verified.latency,
            };
            this.cache.set(code, working);
            this.saveDiskCache();
            return working;
          }
        }

        // If HTTP verify didn't succeed, fallback to the first open TCP port
        if (openPorts[0]) {
          const fallback: WorkingProxy = {
            host: openPorts[0].host,
            port: openPorts[0].port,
            countryCode: code,
            ip: openPorts[0].host,
            verifiedAt: Date.now(),
            latency: 100,
          };
          this.cache.set(code, fallback);
          this.saveDiskCache();
          return fallback;
        }

        return cached || null;
      } catch (err: any) {
        console.error(`[ProxyService] Error finding proxy for ${code}:`, err?.message);
        return cached || null;
      }
    })();

    this.inFlightChecks.set(code, checkPromise);
    try {
      return await checkPromise;
    } finally {
      this.inFlightChecks.delete(code);
    }
  }

  /**
   * Applies the requested proxy configuration to an Electron Session.
   */
  public async applyProxyToSession(
    ses: Electron.Session,
    config?: AccountProxyConfig,
    partitionId?: string
  ): Promise<{ success: boolean; ip?: string; direct: boolean; error?: string }> {
    if (!config || !config.enabled || !config.countryCode || config.countryCode === "DIRECT") {
      try {
        await ses.setProxy({ mode: "direct" });
        if (partitionId) {
          this.customCredentialsBySession.delete(partitionId);
        }
        return { success: true, direct: true };
      } catch (e: any) {
        return { success: false, direct: true, error: e?.message };
      }
    }

    // Custom Proxy Mode
    if (config.countryCode === "CUSTOM") {
      if (!config.host || !config.port) {
        await ses.setProxy({ mode: "direct" });
        return { success: false, direct: true, error: "Custom proxy host/port missing" };
      }

      const protocol = config.type || "http";
      const proxyRules = `${protocol}://${config.host}:${config.port}`;
      try {
        await ses.setProxy({ proxyRules, proxyBypassRules: "<local>" });
        if (partitionId && config.username && config.password) {
          this.customCredentialsBySession.set(partitionId, {
            username: config.username,
            password: config.password,
          });
        }
        return { success: true, ip: config.host, direct: false };
      } catch (err: any) {
        return { success: false, direct: true, error: err?.message };
      }
    }

    // Dynamic Country Auto-Fetch Mode
    try {
      const working = await this.getWorkingProxy(config.countryCode);
      if (working) {
        const proxyRules = `http://${working.host}:${working.port}`;
        await ses.setProxy({ proxyRules, proxyBypassRules: "<local>" });
        return { success: true, ip: working.ip, direct: false };
      } else {
        console.warn(`[ProxyService] Could not resolve active proxy for ${config.countryCode}. Using direct.`);
        await ses.setProxy({ mode: "direct" });
        return { success: false, direct: true, error: "No working proxy found for this country" };
      }
    } catch (err: any) {
      await ses.setProxy({ mode: "direct" });
      return { success: false, direct: true, error: err?.message };
    }
  }

  /**
   * Helper to look up proxy credentials when Electron triggers app.on("login").
   */
  public getCredentialsForPartition(partitionId: string): { username: string; password: string } | undefined {
    return this.customCredentialsBySession.get(partitionId);
  }
}

export const proxyService = new ProxyService();
