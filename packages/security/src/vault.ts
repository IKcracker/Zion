import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Credential vault (ZION-026). AES-256-GCM with per-secret random IVs and additional authenticated
 * data that binds each ciphertext to its owner (organisation + credential id), so a ciphertext
 * copied onto another row — or into another tenant — fails to decrypt.
 *
 * Keys come from server configuration only (`ZION_VAULT_KEYS`), never from the database or the
 * browser. The first key encrypts; every listed key decrypts, which is how keys are rotated.
 */
export class VaultError extends Error {
  override name = "VaultError";
}

export interface VaultKey {
  id: string;
  key: Buffer;
}

export interface Vault {
  readonly activeKeyId: string;
  encrypt(plaintext: string, context: string): { envelope: string; keyId: string };
  decrypt(envelope: string, context: string): string;
  /** True when the envelope was sealed with a key other than the active one. */
  needsRotation(envelope: string): boolean;
}

const PREFIX = "zv1";
const KEY_ID = /^[A-Za-z0-9_-]{1,32}$/;

/** Parses `id:base64key[,id:base64key…]`. Values are never echoed in errors. */
export function parseVaultKeys(spec: string | undefined): VaultKey[] {
  const entries = (spec ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) throw new VaultError("ZION_VAULT_KEYS is not configured.");
  const keys = entries.map((entry, index) => {
    const separator = entry.indexOf(":");
    const id = separator > 0 ? entry.slice(0, separator) : "";
    const key = Buffer.from(entry.slice(separator + 1), "base64");
    if (!KEY_ID.test(id) || key.length !== 32) {
      throw new VaultError(
        `ZION_VAULT_KEYS entry ${index + 1} must be "<id>:<base64 of 32 bytes>".`,
      );
    }
    return { id, key };
  });
  if (new Set(keys.map((k) => k.id)).size !== keys.length) {
    throw new VaultError("ZION_VAULT_KEYS contains duplicate key ids.");
  }
  return keys;
}

/** A fresh key in the `ZION_VAULT_KEYS` format, for setup scripts and docs. */
export function generateVaultKey(id = "k1"): string {
  return `${id}:${randomBytes(32).toString("base64")}`;
}

export const credentialContext = (organisationId: string, credentialId: string) =>
  `credential:${organisationId}:${credentialId}`;

export const aiProviderContext = (organisationId: string, providerId: string) =>
  `ai-provider:${organisationId}:${providerId}`;

export function createVault(keys: VaultKey[]): Vault {
  const [active] = keys;
  if (!active) throw new VaultError("At least one vault key is required.");
  const byId = new Map(keys.map((k) => [k.id, k.key]));
  const aad = (context: string) => Buffer.from(`zion:${context}`, "utf8");

  return {
    activeKeyId: active.id,
    encrypt(plaintext, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", active.key, iv);
      cipher.setAAD(aad(context));
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      const parts = [PREFIX, active.id, iv, tag, ciphertext].map((p) =>
        typeof p === "string" ? p : p.toString("base64url"),
      );
      return { envelope: parts.join("."), keyId: active.id };
    },
    decrypt(envelope, context) {
      const [prefix, keyId, iv, tag, ciphertext] = envelope.split(".");
      if (prefix !== PREFIX || !keyId || !iv || !tag || ciphertext === undefined) {
        throw new VaultError("Unrecognised secret format.");
      }
      const key = byId.get(keyId);
      if (!key) throw new VaultError("The key that sealed this secret is not configured.");
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), {
          authTagLength: 16,
        });
        decipher.setAAD(aad(context));
        decipher.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([
          decipher.update(Buffer.from(ciphertext, "base64url")),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        throw new VaultError("The secret could not be decrypted.");
      }
    },
    needsRotation(envelope) {
      return envelope.split(".")[1] !== active.id;
    },
  };
}
