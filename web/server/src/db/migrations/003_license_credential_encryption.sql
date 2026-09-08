ALTER TABLE licenses ADD COLUMN IF NOT EXISTS license_key_ciphertext TEXT;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS license_key_iv TEXT;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS license_key_auth_tag TEXT;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS license_key_encryption_version INTEGER;

ALTER TABLE licenses
  ADD CONSTRAINT licenses_encrypted_credential_complete
  CHECK (
    (license_key_ciphertext IS NULL AND license_key_iv IS NULL AND license_key_auth_tag IS NULL AND license_key_encryption_version IS NULL)
    OR
    (license_key_ciphertext IS NOT NULL AND license_key_iv IS NOT NULL AND license_key_auth_tag IS NOT NULL AND license_key_encryption_version IS NOT NULL)
  );

ALTER TABLE licenses
  ADD CONSTRAINT licenses_encryption_version_positive
  CHECK (license_key_encryption_version IS NULL OR license_key_encryption_version > 0);
