import type { PostgresDatabase, SqlClient } from "../db/postgres.js";
import { LicenseRepository } from "../repositories/licenseRepository.js";
import { decryptLicenseCredential, encryptLicenseCredential, licenseEncryptionKeyReadiness } from "../security/licenseCredentialCrypto.js";

export type CredentialRow = {
  id: string; license_key: string | null; license_key_hash: string | null;
  license_key_ciphertext?: string | null; license_key_iv?: string | null;
  license_key_auth_tag?: string | null; license_key_encryption_version?: number | null;
};
export const credentialColumns = ["license_key_ciphertext", "license_key_iv", "license_key_auth_tag", "license_key_encryption_version"] as const;
export function candidateFailure(row: CredentialRow): string | null {
  if (credentialColumns.some(c => row[c] != null)) return "MIXED_STATE";
  if (!row.license_key_hash) return "MISSING_HASH";
  if (!LicenseRepository.isPlausibleRawKey(row.license_key)) return "INVALID_LICENSE_FORMAT";
  if (LicenseRepository.hashKey(row.license_key) !== row.license_key_hash) return "HASH_MISMATCH";
  return null;
}

export async function inspectLicenseInventory(tx: SqlClient, key: string | undefined, simulate: boolean) {
  const counts = { HASH_ONLY: 0, PLAINTEXT_PENDING_MIGRATION: 0, ENCRYPTED_RECOVERABLE: 0, INVALID_OR_INCONSISTENT: 0 };
  const integrity = { HASH_MATCH: 0, HASH_MISMATCH: 0, MISSING_HASH: 0, INVALID_KEY_FORMAT: 0, MIXED_STATE: 0, OTHER_INVALID: 0 };
  let eligible = 0;
  let cryptoFailures = 0;
  // to_jsonb permits inventory before migration 003 without inventing missing columns.
  const rows = (await tx.query("SELECT to_jsonb(l) AS credential FROM licenses l ORDER BY id")).rows;
  for (const item of rows) {
    const row = item.credential as CredentialRow;
    const fields = credentialColumns.filter(c => row[c] != null).length;
    const hashValid = typeof row.license_key_hash === "string" && /^[a-f0-9]{64}$/.test(row.license_key_hash);
    if (row.license_key != null) {
      const failure = candidateFailure(row);
      if (failure) {
        counts.INVALID_OR_INCONSISTENT++;
        const category = failure === "INVALID_LICENSE_FORMAT" ? "INVALID_KEY_FORMAT" : failure;
        integrity[category as keyof typeof integrity]++;
      } else {
        counts.PLAINTEXT_PENDING_MIGRATION++;
        integrity.HASH_MATCH++;
        try {
          if (simulate) {
            const context = { licenseId: row.id, licenseKeyHash: row.license_key_hash! };
            const encrypted = encryptLicenseCredential(row.license_key, context, key);
            if (LicenseRepository.hashKey(decryptLicenseCredential(encrypted, context, key)) !== row.license_key_hash) throw new Error();
          }
          eligible++;
        } catch { cryptoFailures++; }
      }
    } else if (!hashValid || (fields !== 0 && fields !== 4) || (fields === 4 && row.license_key_encryption_version !== 1)) {
      counts.INVALID_OR_INCONSISTENT++;
      integrity.OTHER_INVALID++;
    } else if (fields === 0) {
      counts.HASH_ONLY++;
    } else {
      try {
        // Existing recoverable rows must authenticate with the same key before any execution.
        const raw = decryptLicenseCredential({ ciphertext: row.license_key_ciphertext!, iv: row.license_key_iv!, authTag: row.license_key_auth_tag!, version: row.license_key_encryption_version! },
          { licenseId: row.id, licenseKeyHash: row.license_key_hash! }, key);
        if (!LicenseRepository.isPlausibleRawKey(raw) || LicenseRepository.hashKey(raw) !== row.license_key_hash) throw new Error();
        counts.ENCRYPTED_RECOVERABLE++;
      } catch { counts.INVALID_OR_INCONSISTENT++; integrity.OTHER_INVALID++; cryptoFailures++; }
    }
  }
  const readiness = licenseEncryptionKeyReadiness(key);
  const allowed = counts.INVALID_OR_INCONSISTENT === 0 && cryptoFailures === 0 && readiness.FORMAT_VALID === "YES";
  return { ...counts, ...integrity, CRYPTO_FAILURES: cryptoFailures, DRY_RUN_ELIGIBLE: eligible,
    EXPECTED_PLAINTEXT_REMOVALS: allowed ? eligible : 0, KEY_READINESS: readiness,
    STATUS: allowed ? "PASS" : "BLOCKED", EXECUTION_ALLOWED: allowed ? "YES" : "NO" };
}

export async function preflightLicenseMigration(db: PostgresDatabase, key?: string, simulate = false) {
  return db.transaction(async tx => {
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    return inspectLicenseInventory(tx, key, simulate);
  });
}
