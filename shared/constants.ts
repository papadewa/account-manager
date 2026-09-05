export const APP_NAME="Account Manager";
export const VERSION="1.0.0";
export const PROFILE_PREFIX="persist:account_";
export const STATUS = {
  PROFILE_AVAILABLE: "profile_available",
  ACTIVE: "active",
  MISSING: "missing_profile",
  ERROR: "profile_error",
  UNKNOWN: "session_unknown"
} as const;

export const CANONICAL_RELEASE_METADATA = {
  version: "1.0.0",
  platform: "win32",
  arch: "x64",
  format: "portable",
  filename: "Account-Manager-v1.0.0-Windows-x64-Portable.exe",
  sizeBytes: 102188586,
  sha256: "ea05bb840bd6ac5c0eec2420c3f25bc4cc0666715985af6110cce41109c7f15f",
  downloadUrl: "https://downloads.accountmanager.my.id/releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe",
  publishedAt: "2026-09-05T12:00:00.000Z",
} as const;

