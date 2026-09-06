/**
 * Operator-owned release authority.
 *
 * This metadata must remain outside shared/ and the packaged Desktop inputs.
 * Embedding an executable's expected hash inside that same executable creates
 * a self-reference: updating the hash changes the executable bytes again.
 */
export const CANONICAL_RELEASE_METADATA = {
  version: "1.0.0",
  platform: "win32",
  arch: "x64",
  format: "portable",
  filename: "Account-Manager-v1.0.0-Windows-x64-Portable.exe",
  sizeBytes: 102189821,
  sha256: "af45d7d97e8f6d8258350f6307a118a540762c8533fe27f7e6da75d9d9b06b20",
  downloadUrl: "https://downloads.accountmanager.my.id/releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe",
  publishedAt: "2026-09-05T17:42:02.697Z",
} as const;
