import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { CANONICAL_DESKTOP_ORIGIN, getDesktopEndpoints, isPackagedApp } from "../config/desktopEndpoints.js";

export type UpdateStatus = "IDLE" | "CHECKING" | "NO_UPDATE" | "AVAILABLE" | "DOWNLOADING" | "VERIFYING" | "READY" | "APPLYING" | "FAILED";

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion: string;
  mandatory: boolean;
  updateAvailable: boolean;
  progress: number;
  releaseNotes: string[];
  error: string | null;
  downloadUrl: string;
  packageHash: string;
  verified: boolean;
  lastCheckedAt: number | null;
}

export function createInitialUpdateState(currentVersion: string = "0.0.0"): UpdateState {
  return {
    status: "IDLE",
    currentVersion,
    latestVersion: currentVersion,
    mandatory: false,
    updateAvailable: false,
    progress: 0,
    releaseNotes: [],
    error: null,
    downloadUrl: "",
    packageHash: "",
    verified: false,
    lastCheckedAt: null,
  };
}

export function transitionUpdateState(current: UpdateState, patch: Partial<UpdateState>): UpdateState {
  return {
    ...current,
    ...patch,
    updateAvailable: patch.updateAvailable ?? current.updateAvailable,
  };
}

export function compareSemver(vA: string, vB: string): number {
  const normalize = (value: string): number[] => {
    const match = String(value || "0").replace(/^v/i, "").match(/\d+/g) || [];
    return match.length ? match.map((n) => parseInt(n, 10) || 0) : [0];
  };

  const a = normalize(vA);
  const b = normalize(vB);
  const max = Math.max(a.length, b.length);

  for (let i = 0; i < max; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    if (ai > bi) return 1;
    if (ai < bi) return -1;
  }

  return 0;
}

export function isNewerVersion(installedVersion: string, candidateVersion: string): boolean {
  if (!installedVersion || !candidateVersion) return false;
  return compareSemver(candidateVersion, installedVersion) > 0;
}

export async function computeSha256(input: Buffer | string): Promise<string> {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function verifyUpdateSignature(data: Buffer | string, signature: Buffer | string, publicKeyPem: string): boolean {
  try {
    if (!publicKeyPem || !signature) return false;
    const key = crypto.createPublicKey(publicKeyPem);
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const sig = Buffer.isBuffer(signature) ? signature : Buffer.from(signature, "base64");
    return crypto.verify(null, payload, key, sig);
  } catch {
    return false;
  }
}

export function isValidManifestForPlatform(
  manifest: any,
  installedVersion: string,
  platform: string,
  architecture: string,
  options?: { enforceProductionOrigin?: boolean }
): boolean {
  if (!manifest || typeof manifest !== "object") return false;
  if (!manifest.latest_version || !manifest.download_url || !manifest.package_hash) return false;
  if (typeof manifest.download_url !== "string" || !manifest.download_url.startsWith("https://")) return false;

  try {
    const parsed = new URL(manifest.download_url);
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname.endsWith(".r2.dev") || parsed.hostname === "r2.dev") return false;
    if (options?.enforceProductionOrigin) {
      const approvedHost = new URL(CANONICAL_DESKTOP_ORIGIN.RELEASE).hostname;
      if (parsed.hostname !== approvedHost) return false;
    }
  } catch {
    return false;
  }
  if (manifest.platform && String(manifest.platform).toLowerCase() !== String(platform).toLowerCase()) return false;
  if (manifest.architecture && String(manifest.architecture).toLowerCase() !== String(architecture).toLowerCase()) return false;
  if (!/^https?:\/\//.test(manifest.download_url)) return false;
  if (manifest.package_hash.length !== 64 || !/^[a-f0-9]+$/i.test(manifest.package_hash)) return false;
  if (manifest.signature) {
    if (!manifest.signing_key_id || !manifest.signature_algorithm) return false;
    if (!/^(ed25519|ECDSA|RSA)$/i.test(String(manifest.signature_algorithm))) return false;
  }
  const latestVersion = String(manifest.latest_version || "");
  if (!latestVersion || compareSemver(latestVersion, installedVersion) <= 0) return false;
  const currentVersion = String(manifest.current_version || installedVersion || "");
  if (currentVersion && compareSemver(currentVersion, installedVersion) > 0) return false;
  return true;
}

export function validateArchiveEntryPath(entry: string): boolean {
  if (!entry || typeof entry !== "string") return false;
  const normalized = entry.replace(/\\/g, "/").trim();
  if (!normalized || normalized === "/" || normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)) return false;
  if (normalized.includes("..")) return false;
  if (normalized.includes("\\")) return false;
  if (normalized.startsWith("./") || normalized.startsWith("../")) return false;
  return true;
}

export function isSafeTargetPath(applicationRoot: string, dataRoot: string, candidate: string): boolean {
  const safeRoot = path.resolve(applicationRoot);
  const userDataRoot = path.resolve(dataRoot);
  const resolved = path.resolve(candidate);

  if (resolved === safeRoot || resolved.startsWith(safeRoot + path.sep)) {
    return !resolved.startsWith(userDataRoot + path.sep) && resolved !== userDataRoot;
  }

  return false;
}

export interface UpdateCheckResult {
  update_available: boolean;
  current_version: string;
  latest_version: string;
  mandatory: boolean;
  download_url: string;
  package_hash: string;
  release_notes: string[];
  published_at: number;
  signature?: string;
  signing_key_id?: string;
  signature_algorithm?: string;
  platform?: string;
  architecture?: string;
  channel?: string;
}

export const PENDING_UPDATE_DIRNAME = ".update";
export const PENDING_UPDATE_FILENAME = "pending.json";
export const UPDATE_HELPER_LOG = "account-manager-update.log";

export interface PendingUpdateState {
  expectedVersion: string;
  stagedPath: string;
  stageDir: string;
  packageHash: string;
  downloadUrl: string;
  signature: string;
  signingKeyId: string;
  signatureAlgorithm: string;
  createdAt: number;
}

export function getPendingUpdatePath(portableRoot: string): string {
  return path.join(path.resolve(portableRoot), PENDING_UPDATE_DIRNAME, PENDING_UPDATE_FILENAME);
}

function isValidPendingUpdateState(value: unknown): value is PendingUpdateState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  for (const key of ["expectedVersion", "stagedPath", "stageDir", "packageHash", "downloadUrl"]) {
    if (typeof v[key] !== "string" || (v[key] as string).length === 0 || (v[key] as string).length > 4096) return false;
  }
  for (const key of ["signature", "signingKeyId", "signatureAlgorithm"]) {
    if (v[key] !== undefined && (typeof v[key] !== "string" || (v[key] as string).length > 8192)) return false;
  }
  if (typeof v.createdAt !== "number" || !Number.isFinite(v.createdAt) || v.createdAt <= 0) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v.expectedVersion as string)) return false;
  if (!/^[a-f0-9]{64}$/i.test(v.packageHash as string)) return false;
  return true;
}

export function writePendingUpdateState(portableRoot: string, state: PendingUpdateState): void {
  if (!isValidPendingUpdateState(state)) throw new Error("Refusing to persist invalid pending update state.");
  const file = getPendingUpdatePath(portableRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state), "utf-8");
  fs.renameSync(tmp, file);
}

export function readPendingUpdateState(portableRoot: string): PendingUpdateState | null {
  try {
    const file = getPendingUpdatePath(portableRoot);
    if (!fs.existsSync(file)) return null;
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf-8"));
    return isValidPendingUpdateState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function clearPendingUpdateState(portableRoot: string): void {
  try {
    fs.rmSync(getPendingUpdatePath(portableRoot), { force: true });
  } catch {}
}

export type PendingUpdateOutcome =
  | { kind: "NONE" }
  | { kind: "COMPLETED"; expectedVersion: string }
  | { kind: "READY_RESUME"; expectedVersion: string }
  | { kind: "FAILED"; reason: string; expectedVersion?: string };

/**
 * Pure boot-reconcile decision. No filesystem access here; the caller
 * supplies precomputed facts. COMPLETED is granted only on exact version
 * match — never on "download completed" alone.
 */
export function decidePendingUpdateOutcome(args: {
  runningVersion: string;
  pending: PendingUpdateState | null;
  artifactIntact: boolean;
  helperLog: "SUCCESS" | "FAILED" | null;
}): PendingUpdateOutcome {
  const { runningVersion, pending, artifactIntact, helperLog } = args;
  if (!pending) return { kind: "NONE" };
  if (String(runningVersion || "").trim() === pending.expectedVersion) {
    return { kind: "COMPLETED", expectedVersion: pending.expectedVersion };
  }
  if (helperLog === "FAILED") {
    return { kind: "FAILED", reason: "HELPER_REPORTED_FAILURE", expectedVersion: pending.expectedVersion };
  }
  if (artifactIntact) {
    return { kind: "READY_RESUME", expectedVersion: pending.expectedVersion };
  }
  return { kind: "FAILED", reason: "STAGED_ARTIFACT_MISSING", expectedVersion: pending.expectedVersion };
}

/** Read helper outcome from a stage dir log without exposing its contents. */
export function readHelperLogOutcome(stageDir: string): "SUCCESS" | "FAILED" | null {
  try {
    const first = (fs.readFileSync(path.join(path.resolve(stageDir), UPDATE_HELPER_LOG), "utf-8").split("\n")[0] || "").trim().toUpperCase();
    if (first === "SUCCESS") return "SUCCESS";
    if (first === "FAILED") return "FAILED";
    return null;
  } catch {
    return null;
  }
}

const STAGE_DIR_PATTERN = /^[0-9]+-[a-z0-9]+$/;
const STAGE_KEEP_NAMES = new Set(["update-package.zip", "update-package.exe", UPDATE_HELPER_LOG]);

/**
 * Bounded stale cleanup: only direct children of the tmp staging root whose
 * names match the downloader-generated pattern, and only payload/log files
 * inside them. Never touches anything else.
 */
export function purgeAbandonedStageDirs(stageRoot: string, keepStageDir?: string): { removed: number } {
  let removed = 0;
  try {
    const root = path.resolve(stageRoot);
    if (!fs.existsSync(root)) return { removed };
    const keep = keepStageDir ? path.resolve(keepStageDir) : "";
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !STAGE_DIR_PATTERN.test(entry.name)) continue;
      const full = path.join(root, entry.name);
      if (full === keep) continue;
      try {
        for (const inner of fs.readdirSync(full)) {
          if (!STAGE_KEEP_NAMES.has(inner)) throw new Error("Unexpected staged content; leaving directory alone.");
        }
        fs.rmSync(full, { recursive: true, force: true });
        removed++;
      } catch {}
    }
  } catch {}
  return { removed };
}

/**
 * Single source for the portable application root used by update paths
 * (same precedence as the original inline logic: explicit dir, exe file
 * directory, then the app path).
 */
export function resolveUpdateAppRoot(app: { getAppPath(): string }): string {
  return path.resolve(
    process.env.PORTABLE_EXECUTABLE_DIR ||
      (process.env.PORTABLE_EXECUTABLE_FILE ? path.dirname(process.env.PORTABLE_EXECUTABLE_FILE) : app.getAppPath()),
  );
}

export class PortableUpdateManager {
  private state: UpdateState;
  private activeCheck: Promise<UpdateCheckResult> | null = null;
  private activeDownload: Promise<void> | null = null;
  private lastManifest: UpdateCheckResult | null = null;
  private verifiedPackagePath: string | null = null;
  private readonly stageRoot: string;
  private readonly publicKeyPathCandidates: string[];
  private stateListeners: ((state: UpdateState) => void)[] = [];

  constructor(private readonly app: { getVersion(): string; getAppPath(): string; quit(): void; relaunch(): void; }, private readonly platform: string = process.platform, private readonly architecture: string = process.arch) {
    this.state = createInitialUpdateState(this.app.getVersion());
    this.stageRoot = path.join(os.tmpdir(), "account-manager-updates");
    this.publicKeyPathCandidates = [
      path.join(process.resourcesPath || "", "build", "update-public-key.pem"),
      path.join(process.resourcesPath || "", "update-public-key.pem"),
      path.join(process.resourcesPath || "", "resources", "update-public-key.pem"),
      path.join(this.app.getAppPath(), "desktop", "resources", "update-public-key.pem"),
      path.join(this.app.getAppPath(), "desktop", "build", "update-public-key.pem"),
      path.join(this.app.getAppPath(), "desktop", "electron", "update-public-key.pem"),
      path.join(this.app.getAppPath(), "dist-electron", "desktop", "resources", "update-public-key.pem"),
      path.join(this.app.getAppPath(), "build", "update-public-key.pem"),
      path.join(this.app.getAppPath(), "resources", "update-public-key.pem"),
      path.join(this.app.getAppPath(), "update-public-key.pem"),
      path.join(process.cwd(), "desktop", "resources", "update-public-key.pem"),
      path.join(process.cwd(), "desktop", "build", "update-public-key.pem"),
      path.join(process.cwd(), "resources", "update-public-key.pem"),
      path.join(process.cwd(), "update-public-key.pem"),
    ];
  }

  onStateChange(listener: (state: UpdateState) => void): () => void {
    this.stateListeners.push(listener);
    return () => {
      this.stateListeners = this.stateListeners.filter(l => l !== listener);
    };
  }

  private setState(patch: Partial<UpdateState>) {
    this.state = transitionUpdateState(this.state, patch);
    for (const listener of this.stateListeners) {
      try { listener({ ...this.state }); } catch {}
    }
  }

  getState(): UpdateState {
    return { ...this.state };
  }

  getPublicKey(): string {
    for (const candidate of this.publicKeyPathCandidates) {
      try {
        if (candidate && fs.existsSync(candidate)) {
          return fs.readFileSync(candidate, "utf-8");
        }
      } catch {
        // continue to next candidate
      }
    }

    return "";
  }

  private sanitizeResult(manifest: any, installedVersion: string): UpdateCheckResult {
    const notes = Array.isArray(manifest?.release_notes)
      ? manifest.release_notes.map((item: any) => String(item || "")).filter(Boolean)
      : typeof manifest?.release_notes === "string"
        ? manifest.release_notes.split(/\n+/).map((line: string) => line.trim()).filter(Boolean)
        : [];

    return {
      update_available: Boolean(manifest?.update_available) && isNewerVersion(installedVersion, String(manifest?.latest_version || installedVersion)),
      current_version: String(manifest?.current_version || installedVersion),
      latest_version: String(manifest?.latest_version || installedVersion),
      mandatory: Boolean(manifest?.mandatory),
      download_url: String(manifest?.download_url || ""),
      package_hash: String(manifest?.package_hash || ""),
      release_notes: notes,
      published_at: Number(manifest?.published_at || Date.now()),
      signature: manifest?.signature || "",
      signing_key_id: manifest?.signing_key_id || "embedded-public-key",
      signature_algorithm: manifest?.signature_algorithm || "ed25519",
      platform: String(manifest?.platform || this.platform),
      architecture: String(manifest?.architecture || this.architecture),
      channel: String(manifest?.channel || "STABLE"),
    };
  }

  async checkForUpdates(currentVersionOverride?: string, options: { silent?: boolean } = {}): Promise<UpdateCheckResult> {
    if (this.activeCheck) return this.activeCheck;
    this.activeCheck = this.performUpdateCheck(currentVersionOverride, options);
    try {
      return await this.activeCheck;
    } finally {
      this.activeCheck = null;
    }
  }

  private async performUpdateCheck(currentVersionOverride?: string, options: { silent?: boolean } = {}): Promise<UpdateCheckResult> {
    const installedVersion = (currentVersionOverride || this.app.getVersion() || "0.0.0").trim() || "0.0.0";
    this.setState({
      status: "CHECKING",
      currentVersion: installedVersion,
      latestVersion: installedVersion,
      updateAvailable: false,
      error: null,
      progress: 0,
    });

    try {
      const apiUrl = getDesktopEndpoints().API;
      const url = `${apiUrl}/updates/check?version=${encodeURIComponent(installedVersion)}&platform=${encodeURIComponent(this.platform)}&architecture=${encodeURIComponent(this.architecture)}&channel=STABLE`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);
      let response: Response;
      try {
        response = await fetch(url, { method: "GET", headers: { "Content-Type": "application/json" }, signal: controller.signal });
      } finally {
        clearTimeout(timeoutId);
      }
      if (!response.ok) {
        throw new Error(`Update check failed: ${response.status}`);
      }

      const payload: any = await response.json();
      const manifest = this.sanitizeResult(payload?.data || payload || {}, installedVersion);
      const isValid = isValidManifestForPlatform(manifest, installedVersion, this.platform, this.architecture, { enforceProductionOrigin: isPackagedApp() });
      const updateAvailable = Boolean(manifest.update_available) && isValid && isNewerVersion(installedVersion, manifest.latest_version);

      this.lastManifest = manifest;
      this.setState({
        status: updateAvailable ? "AVAILABLE" : "NO_UPDATE",
        currentVersion: installedVersion,
        latestVersion: manifest.latest_version || installedVersion,
        mandatory: Boolean(manifest.mandatory),
        updateAvailable,
        releaseNotes: manifest.release_notes || [],
        error: null,
        downloadUrl: manifest.download_url || "",
        packageHash: manifest.package_hash || "",
        lastCheckedAt: Date.now(),
      });

      return manifest;
    } catch (error: any) {
      const message = error?.message || "Unable to check for updates.";
      this.setState({
        status: "FAILED",
        currentVersion: installedVersion,
        latestVersion: installedVersion,
        updateAvailable: false,
        error: options.silent ? null : message,
      });
      return {
        update_available: false,
        current_version: installedVersion,
        latest_version: installedVersion,
        mandatory: false,
        download_url: "",
        package_hash: "",
        release_notes: [],
        published_at: Date.now(),
      };
    }
  }

  async downloadUpdate(): Promise<{ ok: boolean; filePath?: string; error?: string }> {
    if (this.activeDownload) {
      return { ok: false, error: "A download is already in progress." };
    }

    const manifest: UpdateCheckResult = this.lastManifest || {
      update_available: this.state.updateAvailable,
      current_version: this.state.currentVersion,
      latest_version: this.state.latestVersion,
      mandatory: this.state.mandatory,
      download_url: this.state.downloadUrl,
      package_hash: this.state.packageHash,
      release_notes: this.state.releaseNotes,
      published_at: Date.now(),
      signature: "",
      signing_key_id: "embedded-public-key",
      signature_algorithm: "ed25519",
    };
    if (!manifest.download_url || !manifest.package_hash) {
      return { ok: false, error: "No update package available." };
    }

    const installedVersion = this.state.currentVersion || this.app.getVersion();
    if (!isNewerVersion(installedVersion, manifest.latest_version || installedVersion)) {
      return { ok: false, error: "Update version is not newer than the installed app." };
    }

    const safeId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const stageDir = path.join(this.stageRoot, safeId);
    const isZip = manifest.download_url.toLowerCase().includes(".zip");
    const filename = isZip ? "update-package.zip" : "update-package.exe";
    const filePath = path.join(stageDir, filename);
    fs.mkdirSync(stageDir, { recursive: true });

    this.activeDownload = (async () => {
      try {
        this.setState({
          status: "DOWNLOADING",
          progress: 0,
          error: null,
          downloadUrl: manifest.download_url,
          packageHash: manifest.package_hash,
        });
        this.verifiedPackagePath = filePath;

        const response = await fetch(manifest.download_url, { method: "GET" });
        if (!response.ok || !response.body) {
          throw new Error(`Download request failed with status: ${response.status}`);
        }

        const length = Number(response.headers.get("content-length") || "0");
        const writer = fs.createWriteStream(filePath);
        let downloaded = 0;
        let lastReportedPercent = -1;

        try {
          for await (const chunk of response.body as any) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            downloaded += buf.length;
            writer.write(buf);
            const percent = length > 0 ? Math.min(100, Math.round((downloaded / length) * 100)) : 0;
            if (percent !== lastReportedPercent) {
              lastReportedPercent = percent;
              this.setState({ progress: percent });
            }
          }
          await new Promise<void>((resolve, reject) => {
            writer.end(() => resolve());
            writer.on("error", reject);
          });
        } catch (streamErr: any) {
          try { writer.destroy(); } catch {}
          throw streamErr;
        }

        this.setState({ status: "VERIFYING", progress: 100 });
        try {
          await this.verifyStagedPackageFile(filePath, manifest);
        } catch (verifyError: any) {
          fs.rmSync(filePath, { force: true });
          fs.rmSync(stageDir, { recursive: true, force: true });
          throw verifyError;
        }

        this.setState({
          status: "READY",
          verified: true,
          progress: 100,
          error: null,
          latestVersion: manifest.latest_version || this.state.latestVersion,
        });

        return;
      } catch (error: any) {
        this.setState({
          status: "FAILED",
          error: error?.message || "Download failed.",
          progress: 0,
        });
        return;
      } finally {
        this.activeDownload = null;
      }
    })();

    await this.activeDownload;
    return { ok: this.state.status === "READY", filePath: this.state.status === "READY" ? filePath : undefined, error: this.state.status === "READY" ? undefined : this.state.error || undefined };
  }

  /**
   * Re-verify a staged artifact (full SHA-256 + optional signature) before
   * any installation use, including resume-after-restart adoption. Throws
   * sanitized errors; never installs partial or mismatched payloads.
   */
  async verifyStagedPackageFile(
    filePath: string,
    manifest: { package_hash: string; signature?: string },
  ): Promise<void> {
    const resolved = path.resolve(filePath);
    const resolvedStageRoot = path.resolve(this.stageRoot);
    if (!resolved.startsWith(resolvedStageRoot + path.sep)) {
      throw new Error("Staged update package is outside the updater staging root.");
    }
    const stat = fs.statSync(resolved, { throwIfNoEntry: false } as any);
    if (!stat || !stat.isFile() || stat.size <= 0) {
      throw new Error("Staged update package is missing or empty.");
    }
    const actualHash = await computeSha256(fs.readFileSync(resolved));
    const expectedHash = String(manifest.package_hash || "").trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(expectedHash) || actualHash !== expectedHash) {
      throw new Error("Update package verification failed: SHA-256 mismatch.");
    }
    const signature = manifest.signature || "";
    if (signature) {
      const publicKey = this.getPublicKey();
      if (!publicKey) {
        throw new Error("Update package verification failed: public key is unavailable.");
      }
      if (!verifyUpdateSignature(fs.readFileSync(resolved), signature, publicKey)) {
        throw new Error("Update package verification failed: signature mismatch.");
      }
    }
  }

  /**
   * Adopt a previously staged package (e.g. after a manual restart) back
   * into READY without re-downloading, only after full re-verification.
   */
  async adoptStagedPackage(
    stagedPath: string,
    manifest: { package_hash: string; signature?: string; latest_version?: string },
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.verifyStagedPackageFile(stagedPath, manifest);
    } catch (error: any) {
      this.setState({ status: "FAILED", error: error?.message || "Adoption failed.", progress: 0 });
      return { ok: false, error: error?.message || "Adoption failed." };
    }
    this.verifiedPackagePath = path.resolve(stagedPath);
    this.lastManifest = {
      update_available: true,
      current_version: this.state.currentVersion,
      latest_version: String(manifest.latest_version || this.state.latestVersion),
      mandatory: this.state.mandatory,
      download_url: this.state.downloadUrl,
      package_hash: String(manifest.package_hash || ""),
      release_notes: this.state.releaseNotes,
      published_at: Date.now(),
      signature: manifest.signature || "",
      signing_key_id: "embedded-public-key",
      signature_algorithm: "ed25519",
      platform: this.platform,
      architecture: this.architecture,
      channel: "STABLE",
    };
    this.setState({
      status: "READY",
      verified: true,
      progress: 100,
      error: null,
      latestVersion: String(manifest.latest_version || this.state.latestVersion),
    });
    return { ok: true };
  }

  /** Mark a version-confirmed update complete; clears pending + stale stage. */
  markUpdateCompleted(expectedVersion: string): void {
    this.setState({
      status: "NO_UPDATE",
      updateAvailable: false,
      currentVersion: expectedVersion,
      latestVersion: expectedVersion,
      error: null,
      progress: 0,
      verified: false,
    });
    this.verifiedPackagePath = null;
  }

  purgeStaleStageDirs(keepStageDir?: string): { removed: number } {
    return purgeAbandonedStageDirs(this.stageRoot, keepStageDir);
  }

  /**
   * Boot-reconcile FAILED path: offer an instant re-download without a fresh
   * check, with honest Indonesian messaging. Never claims success.
   */
  setUpdateRetryable(pending: PendingUpdateState, reason: string): void {
    this.setState({
      status: "AVAILABLE",
      updateAvailable: true,
      currentVersion: this.app.getVersion(),
      latestVersion: pending.expectedVersion,
      error: reason,
      progress: 0,
      verified: false,
      downloadUrl: pending.downloadUrl,
      packageHash: pending.packageHash,
      lastCheckedAt: Date.now(),
    });
    this.lastManifest = {
      update_available: true,
      current_version: this.app.getVersion(),
      latest_version: pending.expectedVersion,
      mandatory: false,
      download_url: pending.downloadUrl,
      package_hash: pending.packageHash,
      release_notes: [],
      published_at: pending.createdAt,
      signature: pending.signature,
      signing_key_id: pending.signingKeyId || "embedded-public-key",
      signature_algorithm: pending.signatureAlgorithm || "ed25519",
      platform: this.platform,
      architecture: this.architecture,
      channel: "STABLE",
    };
    this.verifiedPackagePath = null;
  }

  async applyUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (this.state.status !== "READY") {
      return { ok: false, error: "Update is not ready to apply." };
    }

    this.state = transitionUpdateState(this.state, { status: "APPLYING", progress: 100 });
    const applicationRoot = resolveUpdateAppRoot(this.app);
    const dataRoot = path.resolve(path.join(applicationRoot, "Data"));
    const packagePath = this.verifiedPackagePath;
    const resolvedStageRoot = path.resolve(this.stageRoot);
    if (!packagePath || !fs.existsSync(packagePath) || !path.resolve(packagePath).startsWith(resolvedStageRoot + path.sep)) {
      return { ok: false, error: "Verified staged update package is unavailable or outside the updater staging root." };
    }
    const manifest = this.lastManifest;

    try {
      const helperCandidates = [
        path.join(process.resourcesPath || "", "scripts", "portable-updater-helper.cjs"),
        path.join(this.app.getAppPath(), "desktop", "scripts", "portable-updater-helper.cjs"),
        path.join(process.cwd(), "desktop", "scripts", "portable-updater-helper.cjs"),
      ];
      const helperPath = helperCandidates.find((candidate) => candidate && fs.existsSync(candidate)) || "";

      if (!helperPath) {
        return { ok: false, error: "Updater helper is unavailable." };
      }
      try {
        if (!fs.statSync(helperPath).isFile()) {
          return { ok: false, error: "Updater helper is unavailable." };
        }
      } catch {
        return { ok: false, error: "Updater helper is unavailable." };
      }

      // Re-verify immediately before handoff: the staging area is shared
      // tmpdir space, so never trust an earlier check across the gap.
      await this.verifyStagedPackageFile(packagePath, {
        package_hash: manifest?.package_hash || this.state.packageHash,
        signature: manifest?.signature || "",
      });

      // Persist pending state FIRST so a manual restart can resume without
      // re-downloading, and boot can reconcile the outcome either way.
      writePendingUpdateState(applicationRoot, {
        expectedVersion: this.state.latestVersion,
        stagedPath: path.resolve(packagePath),
        stageDir: path.dirname(path.resolve(packagePath)),
        packageHash: manifest?.package_hash || this.state.packageHash,
        downloadUrl: manifest?.download_url || this.state.downloadUrl,
        signature: manifest?.signature || "",
        signingKeyId: manifest?.signing_key_id || "embedded-public-key",
        signatureAlgorithm: manifest?.signature_algorithm || "ed25519",
        createdAt: Date.now(),
      });

      const { spawn } = await import("child_process");
      const executablePath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
      const child = spawn(process.execPath, [helperPath, JSON.stringify({ appRoot: applicationRoot, dataRoot, packagePath, stageRoot: path.dirname(packagePath), executablePath, relaunch: true, parentPid: process.pid })], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      });
      // Capture fast spawn failures BEFORE quitting; once we quit, the boot
      // reconcile owns the outcome reporting instead.
      const spawnFailed = await new Promise<boolean>((resolve) => {
        child.once("error", () => resolve(true));
        setTimeout(() => resolve(false), 1500);
      });
      child.unref();
      if (spawnFailed) {
        clearPendingUpdateState(applicationRoot);
        this.state = transitionUpdateState(this.state, { status: "FAILED", error: "Updater helper failed to launch." });
        return { ok: false, error: "Updater helper failed to launch." };
      }
      setImmediate(() => this.app.quit());
      return { ok: true };
    } catch (error: any) {
      this.state = transitionUpdateState(this.state, { status: "FAILED", error: error?.message || "Failed to launch updater helper." });
      return { ok: false, error: error?.message || "Failed to launch updater helper." };
    }
  }

}
