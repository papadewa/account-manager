import type { AdminLicenseDto, LicenseEntity } from "../../../../shared/api-types.js";

export function safeAdminLicenseDto(license: LicenseEntity): AdminLicenseDto {
  const {
    license_key_hash: _hash,
    license_key: _plaintext,
    license_key_ciphertext: ciphertext,
    license_key_iv: iv,
    license_key_auth_tag: authTag,
    license_key_encryption_version: version,
    ...safe
  } = license;
  return {
    ...safe,
    recoverable: Boolean(ciphertext && iv && authTag && version === 1),
  };
}
