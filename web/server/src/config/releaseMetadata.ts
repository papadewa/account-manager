/**
 * Operator-owned release authority.
 *
 * This metadata must remain outside shared/ and the packaged Desktop inputs.
 * Embedding an executable's expected hash inside that same executable creates
 * a self-reference: updating the hash changes the executable bytes again.
 */
export const CANONICAL_RELEASE_METADATA = {
  version: "1.3.1",
  platform: "win32",
  arch: "x64",
  format: "portable",
  filename: "Account-Manager-v1.3.1-Windows-x64-Portable.exe",
  sizeBytes: 94661799,
  sha256: "85a98f0c7f009fbb42da8adac01af2538927e085ef9330eeacbf811742613e8f",
  downloadUrl: "https://downloads.accountmanager.my.id/releases/1.3.1/Account-Manager-v1.3.1-Windows-x64-Portable.exe",
  publishedAt: "2026-09-28T03:11:31.000Z",
} as const;
