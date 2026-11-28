import fs from "fs";
import path from "path";
import crypto from "crypto";
import { createRequire } from "node:module";

const electronRequire = createRequire(import.meta.url);

/**
 * Interface for OS-level secure storage (e.g. Windows DPAPI / Electron safeStorage).
 */
export interface SecureStorageAdapter {
  isAvailable(): boolean;
  encrypt(plainText: string): Buffer;
  decrypt(cipherBuffer: Buffer): string;
}

/**
 * Production adapter using Electron's native safeStorage (backed by Windows DPAPI).
 */
export class ElectronSafeStorageAdapter implements SecureStorageAdapter {
  isAvailable(): boolean {
    try {
      // Lazy load electron to allow clean execution in non-GUI test runners
      const electron = electronRequire("electron");
      return Boolean(electron.safeStorage && electron.safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  encrypt(plainText: string): Buffer {
    if (!this.isAvailable()) {
      throw new Error("OS_PROTECTION_UNAVAILABLE: Electron safeStorage encryption is not available.");
    }
    const electron = electronRequire("electron");
    return electron.safeStorage.encryptString(plainText);
  }

  decrypt(cipherBuffer: Buffer): string {
    if (!this.isAvailable()) {
      throw new Error("OS_PROTECTION_UNAVAILABLE: Electron safeStorage encryption is not available.");
    }
    const electron = electronRequire("electron");
    return electron.safeStorage.decryptString(cipherBuffer);
  }
}

/**
 * Deterministic test adapter simulating machine and Windows user protection contexts.
 * Allows simulating different machines, different user contexts, or unavailable encryption.
 */
export class SimulatedStorageAdapter implements SecureStorageAdapter {
  constructor(
    private machineContext: string = "machine-primary",
    private userContext: string = "user-primary",
    private available: boolean = true
  ) {}

  isAvailable(): boolean {
    return this.available;
  }

  setContext(machineContext: string, userContext: string): void {
    this.machineContext = machineContext;
    this.userContext = userContext;
  }

  setAvailable(available: boolean): void {
    this.available = available;
  }

  private getKey(): Buffer {
    return crypto.createHash("sha256").update(`${this.machineContext}:::${this.userContext}`).digest();
  }

  encrypt(plainText: string): Buffer {
    if (!this.available) throw new Error("OS_PROTECTION_UNAVAILABLE: Simulated OS storage is disabled.");
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.getKey(), iv);
    const enc = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, enc]);
  }

  decrypt(cipherBuffer: Buffer): string {
    if (!this.available) throw new Error("OS_PROTECTION_UNAVAILABLE: Simulated OS storage is disabled.");
    if (cipherBuffer.length < 28) throw new Error("CIPHER_PAYLOAD_TOO_SHORT");
    const iv = cipherBuffer.subarray(0, 12);
    const tag = cipherBuffer.subarray(12, 28);
    const enc = cipherBuffer.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.getKey(), iv);
    decipher.setAuthTag(tag);
    return decipher.update(enc, undefined, "utf8") + decipher.final("utf8");
  }
}

export interface ProtectedDeviceIdentityPayload {
  version: number;
  device_secret: string; // 64 hex characters (256-bit high-entropy secret)
  public_device_id: string; // "dev_" + 32 hex chars
  created_at: number;
  identity_origin?: "legacy_display_migration";
}

export class DeviceIdentityService {
  private inMemorySecret: string | null = null;
  private inMemoryPublicId: string | null = null;

  constructor(
    private settingsDir: string,
    private storageAdapter: SecureStorageAdapter = new ElectronSafeStorageAdapter()
  ) {}

  setSettingsDir(dir: string): void {
    this.settingsDir = dir;
    this.inMemorySecret = null;
    this.inMemoryPublicId = null;
  }

  setStorageAdapter(adapter: SecureStorageAdapter): void {
    this.storageAdapter = adapter;
    this.inMemorySecret = null;
    this.inMemoryPublicId = null;
  }

  private getIdentityEncPath(): string {
    return path.join(this.settingsDir, "device_identity.enc");
  }

  private getDisplayIdPath(): string {
    return path.join(this.settingsDir, "device_id.txt");
  }

  /**
   * Deterministically derives public device ID from private secret.
   * Result: "dev_" + 32-character hex hash.
   */
  static derivePublicId(secret: string): string {
    const hash = crypto.createHash("sha256").update(secret, "utf8").digest("hex");
    return `dev_${hash.slice(0, 32)}`;
  }

  /**
   * Returns the authoritative private device secret.
   * STRICT SCOPE: Electron-main only. NEVER exposed to renderer, API, logs, or updater.
   */
  getDeviceSecret(): string {
    this.ensureIdentityLoaded();
    return this.inMemorySecret!;
  }

  /**
   * Returns the stable public device identifier.
   * Safe for API headers, display, and logging.
   */
  getPublicDeviceId(): string {
    this.ensureIdentityLoaded();
    return this.inMemoryPublicId!;
  }

  /**
   * Called once the application environment is fully ready (e.g. app.whenReady())
   * to ensure any identity created before DPAPI was available is securely persisted to disk.
   */
  ensurePersisted(): void {
    this.ensureIdentityLoaded();
    const encPath = this.getIdentityEncPath();
    if (!fs.existsSync(encPath) && this.inMemorySecret && this.inMemoryPublicId && this.storageAdapter.isAvailable()) {
      this.persistEncryptedPayload(this.inMemorySecret, this.inMemoryPublicId, encPath);
    }
  }

  /**
   * Ensures the installation-scoped identity is decrypted or provisioned.
   */
  private ensureIdentityLoaded(): void {
    const encPath = this.getIdentityEncPath();
    const displayPath = this.getDisplayIdPath();
    const encryptedIdentityExists = fs.existsSync(encPath);

    if (this.inMemorySecret && this.inMemoryPublicId) {
      // If we previously operated in ephemeral memory mode because OS protection was
      // not yet available (e.g. before app.whenReady() in Electron), persist the identity
      // now if OS protection has become available.
      if (!fs.existsSync(encPath) && this.storageAdapter.isAvailable()) {
        this.persistEncryptedPayload(this.inMemorySecret, this.inMemoryPublicId, encPath);
      }
      return;
    }

    if (encryptedIdentityExists) {
      if (!this.storageAdapter.isAvailable()) {
        // OS protection is not yet available (e.g. before app.whenReady() in Electron).
        // CRITICAL: Never reprovision while storage adapter is temporarily unavailable,
        // as that destroys existing installation identity and registers phantom device IDs.
        if (!this.inMemoryPublicId) {
          const displayId = this.readDisplayFile(displayPath);
          if (displayId) {
            this.inMemoryPublicId = displayId;
            return;
          }
        } else {
          return;
        }
      }

      try {
        const cipherBuffer = fs.readFileSync(encPath);
        const decryptedJson = this.storageAdapter.decrypt(cipherBuffer);
        const parsed: ProtectedDeviceIdentityPayload = JSON.parse(decryptedJson);

        if (
          parsed &&
          (parsed.version === 1 || parsed.version === 2) &&
          typeof parsed.device_secret === "string" &&
          /^[a-f0-9]{64}$/.test(parsed.device_secret)
        ) {
          const expectedPublicId = DeviceIdentityService.derivePublicId(parsed.device_secret);
          const isValidLegacyMigration = parsed.version === 2
            && parsed.identity_origin === "legacy_display_migration"
            && this.isValidPublicId(parsed.public_device_id);
          if (parsed.public_device_id === expectedPublicId || isValidLegacyMigration) {
            this.inMemorySecret = parsed.device_secret;
            this.inMemoryPublicId = parsed.public_device_id;

            // Re-sync plaintext display file if missing or tampered
            this.syncDisplayFile(parsed.public_device_id, displayPath);
            return;
          }
        }
      } catch (err: any) {
        // Different machine, different Windows user context, or corrupt payload
        console.warn("[DeviceIdentity] Reprovisioning device identity (safe event code: DEVICE_IDENTITY_REPROVISION)");
      }
    }

    // A pre-14E installation may already have a stable public ID but no
    // DPAPI payload. Adopt that ID once, protect a fresh private secret, and
    // preserve the server-side binding instead of allocating a phantom device.
    const legacyDisplayId = encryptedIdentityExists ? null : this.readDisplayFile(displayPath);
    if (legacyDisplayId) {
      this.adoptLegacyDisplayIdentity(legacyDisplayId, encPath);
      return;
    }

    // Provision fresh installation identity
    this.provisionNewIdentity(encPath, displayPath);
  }

  private persistEncryptedPayload(secret: string, publicId: string, encPath: string): boolean {
    if (!this.storageAdapter.isAvailable()) return false;
    try {
      const isDerivedIdentity = publicId === DeviceIdentityService.derivePublicId(secret);
      const payload: ProtectedDeviceIdentityPayload = {
        version: isDerivedIdentity ? 1 : 2,
        device_secret: secret,
        public_device_id: publicId,
        created_at: Date.now(),
        ...(isDerivedIdentity ? {} : { identity_origin: "legacy_display_migration" as const }),
      };
      fs.mkdirSync(this.settingsDir, { recursive: true });
      const encrypted = this.storageAdapter.encrypt(JSON.stringify(payload));
      const tmpPath = `${encPath}.tmp`;
      fs.writeFileSync(tmpPath, encrypted);
      fs.renameSync(tmpPath, encPath);
      return true;
    } catch (err: any) {
      console.warn("[DeviceIdentity] Failed to persist encrypted identity (safe event code: DEVICE_IDENTITY_PERSIST_ERROR)");
      return false;
    }
  }

  private provisionNewIdentity(encPath: string, displayPath: string): void {
    const newSecret = crypto.randomBytes(32).toString("hex");
    const newPublicId = DeviceIdentityService.derivePublicId(newSecret);

    fs.mkdirSync(this.settingsDir, { recursive: true });

    const persisted = this.persistEncryptedPayload(newSecret, newPublicId, encPath);
    if (!persisted) {
      // Locked Requirement: Never silently store device secret plaintext when OS protection is unavailable.
      console.warn("[DeviceIdentity] OS protection unavailable; operating in ephemeral memory mode (safe event code: OS_PROTECTION_UNAVAILABLE)");
    }

    this.inMemorySecret = newSecret;
    this.inMemoryPublicId = newPublicId;

    // Display/compatibility file
    this.syncDisplayFile(newPublicId, displayPath);
  }

  private adoptLegacyDisplayIdentity(publicId: string, encPath: string): void {
    const secret = crypto.randomBytes(32).toString("hex");
    const persisted = this.persistEncryptedPayload(secret, publicId, encPath);
    if (!persisted) {
      // Keep the public installation ID stable even before DPAPI becomes
      // available. The private secret stays memory-only until ensurePersisted.
      console.warn("[DeviceIdentity] OS protection unavailable while adopting legacy identity (safe event code: OS_PROTECTION_UNAVAILABLE)");
    }
    this.inMemorySecret = secret;
    this.inMemoryPublicId = publicId;
  }

  private syncDisplayFile(publicId: string, displayPath: string): void {
    try {
      let currentContent = "";
      if (fs.existsSync(displayPath)) {
        currentContent = fs.readFileSync(displayPath, "utf8").trim();
      }
      if (currentContent !== publicId) {
        const tmp = `${displayPath}.tmp`;
        fs.writeFileSync(tmp, publicId, "utf8");
        fs.renameSync(tmp, displayPath);
      }
    } catch {
      // Display file sync failure is non-fatal; authority remains the protected secret
    }
  }

  private readDisplayFile(displayPath: string): string | null {
    try {
      if (fs.existsSync(displayPath)) {
        const content = fs.readFileSync(displayPath, "utf8").trim();
        if (this.isValidPublicId(content)) {
          return content;
        }
      }
    } catch {
      // Display file read failure is non-fatal
    }
    return null;
  }

  private isValidPublicId(value: unknown): value is string {
    return typeof value === "string" && /^dev_[A-Za-z0-9_-]{16,128}$/.test(value);
  }
}
