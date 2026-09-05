import fs from "fs";
import path from "path";
import { SecureStorageAdapter, ElectronSafeStorageAdapter } from "./deviceIdentityService.js";

/**
 * Persisted Anti-Rollback State
 * Tracks server wall-clock anchors and generation sequence to defeat cache replay attacks.
 * 
 * Residual Limitation Documentation:
 * A complete same-machine restoration of all locally protected files (both cache and anti-rollback state)
 * cannot be mathematically distinguished without continuous hardware-bound or online server authority.
 * Privacy-invasive machine fingerprinting is explicitly avoided per Phase 14E specification.
 */
export interface AntiRollbackState {
  version: number;
  highest_observed_server_time: number; // Maximum server wall-clock anchor observed
  last_authoritative_server_time: number; // Most recent server verification time
  cache_generation: number; // Monotonically increasing cache generation counter
  updated_at: number; // Persisted observed wall-clock state
}

export class AntiRollbackService {
  private state: AntiRollbackState | null = null;
  // Process-level monotonic clock anchor for runtime anomaly detection
  private readonly processStartMonotonic: bigint = process.hrtime.bigint();
  private readonly processStartWall: number = Date.now();

  constructor(
    private settingsDir: string,
    private storageAdapter: SecureStorageAdapter = new ElectronSafeStorageAdapter()
  ) {}

  setSettingsDir(dir: string): void {
    this.settingsDir = dir;
    this.state = null;
  }

  setStorageAdapter(adapter: SecureStorageAdapter): void {
    this.storageAdapter = adapter;
    this.state = null;
  }

  private getAntiRollbackPath(): string {
    return path.join(this.settingsDir, "anti_rollback.enc");
  }

  /**
   * Load or initialize the anti-rollback state.
   */
  getState(): AntiRollbackState {
    if (this.state) return this.state;

    const filePath = this.getAntiRollbackPath();
    if (fs.existsSync(filePath)) {
      try {
        const cipherBuffer = fs.readFileSync(filePath);
        const decrypted = this.storageAdapter.decrypt(cipherBuffer);
        const parsed = JSON.parse(decrypted) as Partial<AntiRollbackState>;
        if (
          parsed &&
          parsed.version === 1 &&
          typeof parsed.highest_observed_server_time === "number" &&
          typeof parsed.cache_generation === "number"
        ) {
          this.state = {
            version: 1,
            highest_observed_server_time: parsed.highest_observed_server_time,
            last_authoritative_server_time: parsed.last_authoritative_server_time || parsed.highest_observed_server_time,
            cache_generation: parsed.cache_generation,
            updated_at: parsed.updated_at || Date.now(),
          };
          return this.state;
        }
      } catch {
        console.warn("[AntiRollback] Reprovisioning anti-rollback state (safe event code: ANTI_ROLLBACK_REPROVISION)");
      }
    }

    this.state = {
      version: 1,
      highest_observed_server_time: 0,
      last_authoritative_server_time: 0,
      cache_generation: 0,
      updated_at: Date.now(),
    };
    return this.state;
  }

  /**
   * Called when authoritative server verification succeeds.
   * Updates server wall-clock anchor and increments cache generation.
   */
  recordAuthoritativeServerVerification(serverTime: number): number {
    const current = this.getState();
    const highestServerTime = Math.max(current.highest_observed_server_time, serverTime);
    const nextGeneration = current.cache_generation + 1;

    this.state = {
      version: 1,
      highest_observed_server_time: highestServerTime,
      last_authoritative_server_time: serverTime,
      cache_generation: nextGeneration,
      updated_at: Date.now(),
    };

    this.persistState();
    return nextGeneration;
  }

  /**
   * Detects process-level runtime clock jump/rollback using process monotonic timer.
   * Allows minor drift (< 60s) for NTP corrections.
   */
  detectRuntimeClockAnomaly(): boolean {
    const elapsedWallMs = Date.now() - this.processStartWall;
    const elapsedMonotonicMs = Number(process.hrtime.bigint() - this.processStartMonotonic) / 1_000_000;

    // If wall clock fell behind monotonic progression by > 60s, a backward wall-clock jump occurred
    if (elapsedWallMs < elapsedMonotonicMs - 60_000) {
      return true;
    }
    return false;
  }

  /**
   * Validates whether a cached entitlement snapshot predates the anti-rollback state.
   * Returns { valid: true } if valid, or { valid: false, reason: string } if rejected.
   */
  validateCacheAgainstAntiRollback(
    cacheGeneration: number,
    cacheServerTime: number,
    now: number = Date.now()
  ): { valid: boolean; reason?: string } {
    const current = this.getState();

    // 1. Process runtime clock anomaly
    if (this.detectRuntimeClockAnomaly()) {
      return { valid: false, reason: "RUNTIME_CLOCK_ANOMALY_DETECTED" };
    }

    // 2. Replay check: cache generation must not be older than the highest recorded generation
    if (cacheGeneration < current.cache_generation) {
      return { valid: false, reason: "CACHE_GENERATION_SUPERSEDED" };
    }

    // 3. Server wall-clock anchor check: cache verification time must not predate highest observed server time
    // (Allow 60s tolerance for slight clock sync discrepancies)
    if (cacheServerTime < current.highest_observed_server_time - 60_000) {
      return { valid: false, reason: "SERVER_TIME_PREDATES_HIGHEST_OBSERVED" };
    }

    // 4. Local wall-clock rollback check: local clock must not be set earlier than highest observed server time
    if (now < current.highest_observed_server_time - 60_000) {
      return { valid: false, reason: "LOCAL_CLOCK_ROLLBACK_DETECTED" };
    }

    return { valid: true };
  }

  private persistState(): void {
    if (!this.state) return;
    const filePath = this.getAntiRollbackPath();
    fs.mkdirSync(this.settingsDir, { recursive: true });

    if (this.storageAdapter.isAvailable()) {
      try {
        const encrypted = this.storageAdapter.encrypt(JSON.stringify(this.state));
        const tmp = `${filePath}.tmp`;
        fs.writeFileSync(tmp, encrypted);
        fs.renameSync(tmp, filePath);
      } catch (err: any) {
        console.warn("[AntiRollback] Failed to persist anti-rollback state (safe event code: ANTI_ROLLBACK_PERSIST_ERROR)");
      }
    }
  }
}
