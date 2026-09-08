import type Database from "better-sqlite3";
import type { PostgresDatabase, SqlClient } from "../db/postgres.js";
import { LicenseRepository } from "../repositories/licenseRepository.js";
import { candidateFailure, type CredentialRow } from "./licenseMigrationPreflight.js";
import {
  decryptLicenseCredential,
  encryptLicenseCredential,
  LicenseCredentialCryptoError,
} from "../security/licenseCredentialCrypto.js";

export interface LicenseCredentialMigrationSummary {
  scanned: number;
  migrated: number;
  skipped: number;
  failures: { licenseId: string; code: string }[];
  FAILED_LICENSE_ID?: string;
  FAILURE_CLASS?: string;
  MIGRATED_BEFORE_STOP?: number;
}

type PlaintextRow = { id: string; license_key: string | null; license_key_hash: string };

function safeFailureCode(error: unknown): string {
  if (error instanceof LicenseCredentialCryptoError) return error.code;
  const code = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Z0-9_]{2,64}$/.test(code) ? code : "MIGRATION_RECORD_FAILED";
}

function prepareEncrypted(row: PlaintextRow, encryptionKey?: string) {
  const plaintext = row.license_key;
  if (!plaintext || !LicenseRepository.isPlausibleRawKey(plaintext)) {
    throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_FORMAT_INVALID", "Stored license credential format is invalid.");
  }
  if (LicenseRepository.hashKey(plaintext) !== row.license_key_hash) {
    throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_HASH_MISMATCH", "Stored license credential hash does not match.");
  }
  const context = { licenseId: row.id, licenseKeyHash: row.license_key_hash };
  const encrypted = encryptLicenseCredential(plaintext, context, encryptionKey);
  const verified = decryptLicenseCredential(encrypted, context, encryptionKey);
  if (LicenseRepository.hashKey(verified) !== row.license_key_hash) {
    throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_ROUND_TRIP_FAILED", "Encrypted license credential verification failed.");
  }
  return { encrypted, context };
}

export function migrateSqlitePlaintextLicenseCredentials(
  db: Database.Database,
  encryptionKey?: string,
): LicenseCredentialMigrationSummary {
  const rows = db.prepare(
    "SELECT id, license_key, license_key_hash FROM licenses WHERE license_key IS NOT NULL ORDER BY id",
  ).all() as PlaintextRow[];
  const summary: LicenseCredentialMigrationSummary = { scanned: rows.length, migrated: 0, skipped: 0, failures: [] };

  for (const candidate of rows) {
    try {
      const outcome = db.transaction(() => {
        const current = db.prepare(
          "SELECT id, license_key, license_key_hash FROM licenses WHERE id = ?",
        ).get(candidate.id) as PlaintextRow | undefined;
        if (!current || current.license_key === null) return "skipped" as const;
        const { encrypted, context } = prepareEncrypted(current, encryptionKey);
        const changed = db.prepare(`
          UPDATE licenses SET
            license_key_ciphertext = ?, license_key_iv = ?, license_key_auth_tag = ?,
            license_key_encryption_version = ?, license_key = NULL
          WHERE id = ? AND license_key IS NOT NULL
        `).run(encrypted.ciphertext, encrypted.iv, encrypted.authTag, encrypted.version, current.id).changes;
        if (changed !== 1) return "skipped" as const;
        const stored = db.prepare(`
          SELECT license_key, license_key_ciphertext, license_key_iv, license_key_auth_tag,
                 license_key_encryption_version FROM licenses WHERE id = ?
        `).get(current.id) as any;
        if (stored.license_key !== null) throw new Error("PLAINTEXT_REMOVAL_FAILED");
        const verified = decryptLicenseCredential({
          ciphertext: stored.license_key_ciphertext,
          iv: stored.license_key_iv,
          authTag: stored.license_key_auth_tag,
          version: stored.license_key_encryption_version,
        }, context, encryptionKey);
        if (LicenseRepository.hashKey(verified) !== current.license_key_hash) throw new Error("MIGRATION_VERIFY_FAILED");
        return "migrated" as const;
      }).immediate();
      summary[outcome] += 1;
    } catch (error) {
      summary.failures.push({ licenseId: candidate.id, code: safeFailureCode(error) });
    }
  }
  return summary;
}

export async function migratePostgresPlaintextLicenseCredentials(
  postgres: PostgresDatabase,
  encryptionKey?: string,
): Promise<LicenseCredentialMigrationSummary> {
  const rows = (await postgres.query(
    "SELECT id FROM licenses WHERE license_key IS NOT NULL ORDER BY id",
  )).rows as PlaintextRow[];
  const summary: LicenseCredentialMigrationSummary = { scanned: rows.length, migrated: 0, skipped: 0, failures: [] };

  for (const candidate of rows) {
    let failureClass = "UNEXPECTED_FAILURE";
    try {
      const outcome = await postgres.transaction(async (tx: SqlClient) => {
        failureClass = "PERSISTENCE_FAILURE";
        const selected = await tx.query(
          "SELECT * FROM licenses WHERE id = $1 FOR UPDATE",
          [candidate.id],
        );
        const current = selected.rows[0] as (PlaintextRow & CredentialRow) | undefined;
        if (!current) { failureClass = "UNEXPECTED_FAILURE"; throw new Error("Candidate disappeared."); }
        if (current.license_key === null) {
          failureClass = "DECRYPT_VERIFY_FAILURE";
          const verified = decryptLicenseCredential({ciphertext: current.license_key_ciphertext!, iv: current.license_key_iv!, authTag: current.license_key_auth_tag!, version: current.license_key_encryption_version!},
            {licenseId: current.id, licenseKeyHash: current.license_key_hash}, encryptionKey);
          if (LicenseRepository.hashKey(verified) !== current.license_key_hash) throw new Error("Concurrent state invalid.");
          return "skipped" as const;
        }
        const invalid = candidateFailure(current);
        if (invalid) { failureClass = invalid; throw new Error("Candidate validation failed."); }
        const context = { licenseId: current.id, licenseKeyHash: current.license_key_hash };
        failureClass = "ENCRYPTION_FAILURE";
        const encrypted = encryptLicenseCredential(current.license_key, context, encryptionKey);
        failureClass = "DECRYPT_VERIFY_FAILURE";
        if (LicenseRepository.hashKey(decryptLicenseCredential(encrypted, context, encryptionKey)) !== current.license_key_hash) throw new Error("Round trip failed.");
        failureClass = "PERSISTENCE_FAILURE";
        const changed = await tx.query(`
          UPDATE licenses SET
            license_key_ciphertext = $1, license_key_iv = $2, license_key_auth_tag = $3,
            license_key_encryption_version = $4, license_key = NULL
          WHERE id = $5 AND license_key IS NOT NULL
          RETURNING license_key, license_key_ciphertext, license_key_iv, license_key_auth_tag,
                    license_key_encryption_version
        `, [encrypted.ciphertext, encrypted.iv, encrypted.authTag, encrypted.version, current.id]);
        if (changed.rowCount !== 1) throw new Error("Update failed.");
        failureClass = "POST_WRITE_VERIFY_FAILURE";
        // Re-read to detect persisted changes, including changes by AFTER triggers.
        const stored = (await tx.query("SELECT * FROM licenses WHERE id = $1", [current.id])).rows[0];
        if (!stored || stored.license_key_hash !== current.license_key_hash) throw new Error("Stored state changed.");
        if (stored.license_key !== null) throw new Error("PLAINTEXT_REMOVAL_FAILED");
        const verified = decryptLicenseCredential({
          ciphertext: stored.license_key_ciphertext,
          iv: stored.license_key_iv,
          authTag: stored.license_key_auth_tag,
          version: Number(stored.license_key_encryption_version),
        }, context, encryptionKey);
        if (LicenseRepository.hashKey(verified) !== current.license_key_hash) throw new Error("MIGRATION_VERIFY_FAILED");
        failureClass = "PERSISTENCE_FAILURE"; // Includes an uncertain COMMIT; never retry automatically.
        return "migrated" as const;
      });
      summary[outcome] += 1;
    } catch (error) {
      summary.failures.push({ licenseId: candidate.id, code: failureClass });
      summary.FAILED_LICENSE_ID = candidate.id;
      summary.FAILURE_CLASS = failureClass;
      summary.MIGRATED_BEFORE_STOP = summary.migrated;
      break;
    }
  }
  return summary;
}
