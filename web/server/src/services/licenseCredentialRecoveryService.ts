import type { LicenseEntity } from "../../../../shared/api-types.js";
import { AppError } from "../middleware/errorHandler.js";
import {
  decryptLicenseCredential,
  LicenseCredentialCryptoError,
} from "../security/licenseCredentialCrypto.js";
import { LicenseRepository } from "../repositories/licenseRepository.js";

export function revealLicenseCredential(license: LicenseEntity): string {
  const ciphertext = license.license_key_ciphertext;
  const iv = license.license_key_iv;
  const authTag = license.license_key_auth_tag;
  const version = license.license_key_encryption_version;
  if (!ciphertext || !iv || !authTag || version == null) {
    throw new AppError(409, "LICENSE_KEY_NOT_RECOVERABLE", "Full license key is unavailable for this legacy record.");
  }
  try {
    const plaintext = decryptLicenseCredential(
      { ciphertext, iv, authTag, version },
      { licenseId: license.id, licenseKeyHash: license.license_key_hash },
    );
    if (!LicenseRepository.isPlausibleRawKey(plaintext) || LicenseRepository.hashKey(plaintext) !== license.license_key_hash) {
      throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_HASH_MISMATCH", "Encrypted license credential verification failed.");
    }
    return plaintext;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof LicenseCredentialCryptoError && error.code === "LICENSE_ENCRYPTION_KEY_INVALID") {
      throw new AppError(503, "LICENSE_RECOVERY_UNAVAILABLE", "License recovery is not configured.");
    }
    throw new AppError(500, "LICENSE_RECOVERY_FAILED", "License credential could not be recovered safely.");
  }
}
