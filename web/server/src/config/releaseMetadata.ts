/**
 * Operator-owned release authority.
 *
 * This metadata must remain outside shared/ and the packaged Desktop inputs.
 * Embedding an executable's expected hash inside that same executable creates
 * a self-reference: updating the hash changes the executable bytes again.
 */
export const CANONICAL_RELEASE_METADATA = {
  version: "1.3.0",
  platform: "win32",
  arch: "x64",
  format: "portable",
  filename: "Account-Manager-v1.3.0-Windows-x64-Portable.exe",
  sizeBytes: 94664374,
  sha256: "59a66e6f00478f0031e574c1cb01d602be11b47b00c04f8462d76d4a7bcceac6",
  downloadUrl: "https://downloads.accountmanager.my.id/releases/1.3.0/Account-Manager-v1.3.0-Windows-x64-Portable.exe",
  publishedAt: "2026-09-27T17:31:43.971Z",
} as const;
