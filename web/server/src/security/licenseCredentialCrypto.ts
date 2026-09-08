import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const LICENSE_CREDENTIAL_ENCRYPTION_VERSION = 1;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export interface LicenseCredentialContext {
  licenseId: string;
  licenseKeyHash: string;
}

export interface EncryptedLicenseCredential {
  ciphertext: string;
  iv: string;
  authTag: string;
  version: number;
}

export class LicenseCredentialCryptoError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "LicenseCredentialCryptoError";
  }
}

function decodeEncryptionKey(value = process.env.LICENSE_ENCRYPTION_KEY): Buffer {
  const encoded = value?.trim() || "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded)) {
    throw new LicenseCredentialCryptoError(
      "LICENSE_ENCRYPTION_KEY_INVALID",
      "License credential encryption is not configured.",
    );
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new LicenseCredentialCryptoError(
      "LICENSE_ENCRYPTION_KEY_INVALID",
      "License credential encryption is not configured.",
    );
  }
  return key;
}

/** Status only: never returns key material or decoder error details. */
export function licenseEncryptionKeyReadiness(value = process.env.LICENSE_ENCRYPTION_KEY) {
  const present = Boolean(value?.trim());
  try {
    decodeEncryptionKey(value);
    return { PRESENT: present ? "YES" : "NO", FORMAT_VALID: "YES" };
  } catch {
    return { PRESENT: present ? "YES" : "NO", FORMAT_VALID: "NO" };
  }
}

function aad(context: LicenseCredentialContext, version: number): Buffer {
  if (!context.licenseId || !/^[a-f0-9]{64}$/i.test(context.licenseKeyHash)) {
    throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_CONTEXT_INVALID", "License credential context is invalid.");
  }
  return Buffer.from(`account-manager:license-key:v${version}:${context.licenseId}:${context.licenseKeyHash}`, "utf8");
}

function decodeField(name: string, value: string, expectedBytes?: number): Buffer {
  if (typeof value !== "string" || value.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_INVALID", `Encrypted license ${name} is invalid.`);
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.length === 0 || (expectedBytes !== undefined && decoded.length !== expectedBytes)) {
    throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_INVALID", `Encrypted license ${name} is invalid.`);
  }
  return decoded;
}

export function encryptLicenseCredential(
  plaintext: string,
  context: LicenseCredentialContext,
  keyValue?: string,
): EncryptedLicenseCredential {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_INVALID", "License credential is invalid.");
  }
  const key = decodeEncryptionKey(keyValue);
  const version = LICENSE_CREDENTIAL_ENCRYPTION_VERSION;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: AUTH_TAG_BYTES });
  cipher.setAAD(aad(context, version));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    version,
  };
}

export function decryptLicenseCredential(
  material: EncryptedLicenseCredential,
  context: LicenseCredentialContext,
  keyValue?: string,
): string {
  if (material.version !== LICENSE_CREDENTIAL_ENCRYPTION_VERSION) {
    throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_VERSION_UNSUPPORTED", "Encrypted license version is unsupported.");
  }
  try {
    const key = decodeEncryptionKey(keyValue);
    const iv = decodeField("IV", material.iv, IV_BYTES);
    const tag = decodeField("authentication tag", material.authTag, AUTH_TAG_BYTES);
    const ciphertext = decodeField("ciphertext", material.ciphertext);
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: AUTH_TAG_BYTES });
    decipher.setAAD(aad(context, material.version));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch (error) {
    if (error instanceof LicenseCredentialCryptoError) throw error;
    throw new LicenseCredentialCryptoError("LICENSE_CREDENTIAL_DECRYPT_FAILED", "Encrypted license credential could not be authenticated.");
  }
}
