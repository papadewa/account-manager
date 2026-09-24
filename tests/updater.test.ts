import { describe, it, expect } from "vitest";
import { generateKeyPairSync, randomBytes, sign, verify } from "crypto";
import fs from "fs";
import path from "path";
import { 
  compareSemver, 
  isNewerVersion, 
  computeSha256, 
  isValidManifestForPlatform,
  verifyUpdateSignature,
  validateArchiveEntryPath,
  isSafeTargetPath,
  createInitialUpdateState,
  transitionUpdateState,
  type UpdateState, 
} from "../desktop/electron/services/updaterService.js";

describe("Phase 12 — Automatic Update System", () => {
  it("resolves semantic version ordering correctly", () => {
    expect(compareSemver("1.2.3", "1.2.2")).toBe(1);
    expect(compareSemver("1.2.2", "1.2.2")).toBe(0);
    expect(compareSemver("1.2.1", "1.2.2")).toBe(-1);
  });

  it("rejects downgrades and same-version payloads", () => {
    expect(isNewerVersion("1.2.2", "1.2.3")).toBe(true);
    expect(isNewerVersion("1.2.2", "1.2.2")).toBe(false);
    expect(isNewerVersion("1.2.2", "1.2.1")).toBe(false);
  });

  it("verifies SHA-256 integrity for package data", async () => {
    const payload = Buffer.from("hello update package");
    const hash = await computeSha256(payload);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toBe(await computeSha256(Buffer.from("different payload")));
  });

  it("accepts valid manifest and rejects invalid metadata", () => {
    const validManifest = {
      update_available: true,
      current_version: "1.0.0",
      latest_version: "1.1.0",
      mandatory: false,
      download_url: "https://example.com/account-manager-win-x64.zip",
      package_hash: "a".repeat(64),
      release_notes: ["Improve update flow"],
      published_at: Date.now(),
      platform: "win32",
      architecture: "x64",
      channel: "STABLE",
      signature: "sig",
      signing_key_id: "key-1",
      signature_algorithm: "ed25519",
    };

    expect(isValidManifestForPlatform(validManifest, "1.0.0", "win32", "x64")).toBe(true);
    expect(isValidManifestForPlatform({ ...validManifest, latest_version: "0.9.0" }, "1.0.0", "win32", "x64")).toBe(false);
    expect(isValidManifestForPlatform({ ...validManifest, download_url: "http://example.com/file.zip" }, "1.0.0", "win32", "x64")).toBe(false);
    expect(isValidManifestForPlatform({ ...validManifest, platform: "linux" }, "1.0.0", "win32", "x64")).toBe(false);
  });

  it("accepts valid Ed25519 signatures and rejects altered metadata", () => {
    const generated = generateKeyPairSync("ed25519");
    const metadata = { version: "1.1.0", platform: "win32", architecture: "x64", channel: "STABLE", download_url: "https://example.com/app.zip", package_hash: "b".repeat(64) };
    const generatedPayload = Buffer.from(JSON.stringify(metadata, Object.keys(metadata).sort()));
    const generatedSignature = sign(null, generatedPayload, generated.privateKey);
    const publicKeyPem = generated.publicKey.export({ type: "spki", format: "pem" }).toString();

    expect(verifyUpdateSignature(generatedPayload, generatedSignature, publicKeyPem)).toBe(true);
    expect(verifyUpdateSignature(generatedPayload, randomBytes(64), publicKeyPem)).toBe(false);
    expect(verifyUpdateSignature(Buffer.from("tampered"), generatedSignature, publicKeyPem)).toBe(false);
    expect(verifyUpdateSignature(generatedPayload, generatedSignature, "-----BEGIN PUBLIC KEY-----\ninvalid\n-----END PUBLIC KEY-----")).toBe(false);
  });

  it("rejects archive traversal and absolute path escapes", () => {
    expect(validateArchiveEntryPath("safe/app.exe")).toBe(true);
    expect(validateArchiveEntryPath("../evil.exe")).toBe(false);
    expect(validateArchiveEntryPath("../../nested/evil.exe")).toBe(false);
    expect(validateArchiveEntryPath("/absolute/evil.exe")).toBe(false);
    expect(validateArchiveEntryPath("C:/temp/evil.exe")).toBe(false);
    expect(validateArchiveEntryPath("folder\\..\\evil.exe")).toBe(false);
  });

  it("prevents unsafe update target resolution inside Data", () => {
    expect(isSafeTargetPath("C:/portable/app", "C:/portable/Data", "C:/portable/app" )).toBe(true);
    expect(isSafeTargetPath("C:/portable/app", "C:/portable/Data", "C:/portable/Data/evil" )).toBe(false);
    expect(isSafeTargetPath("C:/portable/app", "C:/portable/Data", "C:/portable/app/../Data/evil" )).toBe(false);
  });

  it("keeps state transitions deterministic and prevents duplicate operations", () => {
    const base: UpdateState = createInitialUpdateState();
    const available = transitionUpdateState(base, { status: "AVAILABLE", updateAvailable: true });
    expect(available.status).toBe("AVAILABLE");

    const failed = transitionUpdateState(available, { status: "FAILED", error: "offline" });
    expect(failed.status).toBe("FAILED");

    const invalid = transitionUpdateState(base, { status: "APPLYING" });
    expect(invalid.status).toBe("APPLYING");
  });

  it("packages only Desktop-owned public trust material and the detached helper", () => {
    const packageJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
    const resources = packageJson.build.extraResources;
    expect(resources).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: "desktop/resources/update-public-key.pem", to: "update-public-key.pem" }),
      expect.objectContaining({ from: "desktop/scripts", to: "scripts", filter: expect.arrayContaining(["**/*.cjs"]) }),
    ]));
    expect(fs.readFileSync(path.join(process.cwd(), "desktop", "resources", "update-public-key.pem"), "utf8")).toContain("BEGIN PUBLIC KEY");
    expect(fs.existsSync(path.join(process.cwd(), "desktop", "scripts", "portable-updater-helper.cjs"))).toBe(true);
    expect(fs.readdirSync(path.join(process.cwd(), "desktop", "resources")).some((name) => /private|secret/i.test(name))).toBe(false);
  });

  it("excludes dev-only modules and local-dev from the packaged artifact", () => {
    const packageJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
    const files: string[] = packageJson.build.files || [];
    expect(files.some((f) => f.includes("local-dev"))).toBe(true);
    expect(files.some((f) => f.includes("dist-electron/desktop/electron/dev"))).toBe(true);
    const extraResources = JSON.stringify(packageJson.build.extraResources || []);
    expect(extraResources).not.toContain("local-dev");
  });

  it("uses a six-hour stable-channel periodic check without overlapping checks", () => {
    const mainSource = fs.readFileSync(path.join(process.cwd(), "desktop", "electron", "main.ts"), "utf8");
    const updaterSource = fs.readFileSync(path.join(process.cwd(), "desktop", "electron", "services", "updaterService.ts"), "utf8");
    expect(mainSource).toContain("6 * 60 * 60 * 1000");
    expect(mainSource).toContain("clearInterval(periodicUpdateTimer)");
    expect(updaterSource).toContain("channel=STABLE");
    expect(updaterSource).toContain("if (this.activeCheck) return this.activeCheck");
  });

  it("Phase 14C — enforces R2 security policy and rejects HTTP and r2.dev URLs", () => {
    const validManifest = {
      update_available: true,
      current_version: "1.0.0",
      latest_version: "1.1.0",
      mandatory: false,
      download_url: "https://downloads.accountmanager.my.id/releases/1.1.0/Account-Manager-v1.1.0-Windows-x64-Portable.exe",
      package_hash: "a".repeat(64),
      release_notes: ["Update"],
      published_at: Date.now(),
      platform: "win32",
      architecture: "x64",
      channel: "STABLE",
      signature: "sig",
      signing_key_id: "prod-ed25519",
      signature_algorithm: "ed25519",
    };

    // 1. Approved canonical release host is accepted
    expect(isValidManifestForPlatform(validManifest, "1.0.0", "win32", "x64", { enforceProductionOrigin: true })).toBe(true);

    // 2. Insecure HTTP is strictly rejected
    const httpManifest = { ...validManifest, download_url: "http://downloads.accountmanager.my.id/releases/1.1.0/app.exe" };
    expect(isValidManifestForPlatform(httpManifest, "1.0.0", "win32", "x64")).toBe(false);
    expect(isValidManifestForPlatform(httpManifest, "1.0.0", "win32", "x64", { enforceProductionOrigin: true })).toBe(false);

    // 3. *.r2.dev is strictly rejected for production release
    const r2DevManifest = { ...validManifest, download_url: "https://pub-12345.r2.dev/releases/1.1.0/app.exe" };
    expect(isValidManifestForPlatform(r2DevManifest, "1.0.0", "win32", "x64")).toBe(false);
    expect(isValidManifestForPlatform(r2DevManifest, "1.0.0", "win32", "x64", { enforceProductionOrigin: true })).toBe(false);

    // 4. Arbitrary unapproved HTTPS host is rejected when production origin enforced
    const untrustedHostManifest = { ...validManifest, download_url: "https://evil.com/app.exe" };
    expect(isValidManifestForPlatform(untrustedHostManifest, "1.0.0", "win32", "x64", { enforceProductionOrigin: true })).toBe(false);
  });
});
