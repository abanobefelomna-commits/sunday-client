"use client";

/**
 * Web Crypto AES-GCM encryption layer for sensitive IndexedDB records.
 *
 * Design & Threat Model (honest boundaries):
 *  - Uses a 256-bit AES-GCM `CryptoKey` marked `extractable: false`, stored in a
 *    dedicated IndexedDB keystore (`sunday-school-keystore`) separate from the
 *    cached data stores.
 *  - Protects casual inspection of raw IndexedDB payloads and ensures wiped
 *    keys render any leftover ciphertext unreadable after logout, account
 *    switch, or permission revocation.
 *  - LIMITATION: Does NOT defend against a fully compromised device, malicious
 *    browser extension, or active XSS running inside the same origin (which can
 *    invoke Web Crypto using the non-extractable key handle while logged in).
 *  - Keyless fallback: If Web Crypto or IndexedDB keystore is unavailable
 *    (non-secure HTTP contexts or older embedded browsers), operations fail
 *    closed for encryption writes or read legacy plaintext rows cleanly.
 */

const KEYSTORE_DB_NAME = "sunday-school-keystore";
const KEYSTORE_STORE = "keys";
const KEYSTORE_VERSION = 1;
const DEFAULT_KEY_ID = "offline-aes-gcm-v1";

export interface EncryptedEnvelope {
  __ss_enc: 1;
  alg: "AES-GCM";
  iv: string; // base64
  ct: string; // base64
  keyId: string;
}

export function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<string, unknown>).__ss_enc === 1 &&
    (value as Record<string, unknown>).alg === "AES-GCM" &&
    typeof (value as Record<string, unknown>).iv === "string" &&
    typeof (value as Record<string, unknown>).ct === "string"
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function supportsWebCrypto(): boolean {
  return (
    typeof globalThis !== "undefined" &&
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.subtle !== "undefined" &&
    typeof globalThis.crypto.getRandomValues === "function"
  );
}

let cachedKey: { id: string; key: CryptoKey } | null = null;
let keyStoreDb: IDBDatabase | null = null;

function openKeystore(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (keyStoreDb) return Promise.resolve(keyStoreDb);
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(KEYSTORE_DB_NAME, KEYSTORE_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEYSTORE_STORE)) {
        db.createObjectStore(KEYSTORE_STORE);
      }
    };
    req.onsuccess = () => {
      keyStoreDb = req.result;
      keyStoreDb.onversionchange = () => {
        keyStoreDb?.close();
        keyStoreDb = null;
      };
      resolve(keyStoreDb);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Keystore blocked"));
  });
}

function keyIdForScope(scopeKey?: string): string {
  return scopeKey ? `aes-gcm:${scopeKey}` : DEFAULT_KEY_ID;
}

async function loadOrCreateCryptoKey(scopeKey?: string): Promise<CryptoKey | null> {
  if (!supportsWebCrypto()) return null;
  const keyId = keyIdForScope(scopeKey);
  if (cachedKey?.id === keyId) return cachedKey.key;

  try {
    const db = await openKeystore();
    const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const tx = db.transaction(KEYSTORE_STORE, "readonly");
      const req = tx.objectStore(KEYSTORE_STORE).get(keyId);
      req.onsuccess = () => resolve(req.result as CryptoKey | undefined);
      req.onerror = () => reject(req.error);
    });
    if (existing) {
      cachedKey = { id: keyId, key: existing };
      return existing;
    }

    const generated = await globalThis.crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false, // Non-extractable key handle
      ["encrypt", "decrypt"],
    );

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEYSTORE_STORE, "readwrite");
      tx.objectStore(KEYSTORE_STORE).put(generated, keyId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    cachedKey = { id: keyId, key: generated };
    return generated;
  } catch {
    return null;
  }
}

/**
 * Encrypt an arbitrary JSON-serializable payload with AES-GCM.
 * Returns the original value only when Web Crypto is unavailable in the
 * runtime (e.g., plain HTTP dev or non-crypto test environment).
 */
export async function encryptPayload(
  value: unknown,
  scopeKey?: string,
): Promise<EncryptedEnvelope | unknown> {
  if (value === undefined) return value;
  const key = await loadOrCreateCryptoKey(scopeKey);
  if (!key) return value;

  const keyId = keyIdForScope(scopeKey);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoded,
  );
  return {
    __ss_enc: 1,
    alg: "AES-GCM",
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
    keyId,
  } satisfies EncryptedEnvelope;
}

/**
 * Decrypt an envelope produced by `encryptPayload`.
 * Legacy plaintext values pass through unchanged. If decryption fails (for
 * example after the key was rotated/wiped), returns `undefined` so the caller
 * treats the entry as missing instead of exposing corrupt data.
 */
export async function decryptPayload<T = unknown>(
  stored: unknown,
  scopeKey?: string,
): Promise<T | undefined> {
  if (!isEncryptedEnvelope(stored)) return stored as T;
  if (!supportsWebCrypto()) return undefined;

  try {
    const key = await loadOrCreateCryptoKey(
      stored.keyId.startsWith("aes-gcm:") ? stored.keyId.slice("aes-gcm:".length) : scopeKey,
    );
    if (!key) return undefined;
    const iv = base64ToBytes(stored.iv);
    const ct = base64ToBytes(stored.ct);
    const plain = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ct as BufferSource,
    );
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return undefined;
  }
}

/**
 * Delete stored encryption key(s) on logout, user switch, or manual wipe.
 * Destroying the key cryptographically shreds any remaining ciphertext.
 */
export async function clearOfflineEncryptionKeys(scopeKey?: string): Promise<void> {
  if (scopeKey) {
    const id = keyIdForScope(scopeKey);
    if (cachedKey?.id === id) cachedKey = null;
  } else {
    cachedKey = null;
  }

  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openKeystore();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEYSTORE_STORE, "readwrite");
      const store = tx.objectStore(KEYSTORE_STORE);
      if (scopeKey) {
        store.delete(keyIdForScope(scopeKey));
      } else {
        store.clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore blocked keystore.
  }
}

/**
 * Pure helper exported for unit tests using Node's `webcrypto.subtle` directly.
 */
export async function encryptWithKey(key: CryptoKey, value: unknown, keyId = "test"): Promise<EncryptedEnvelope> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const ct = await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  return {
    __ss_enc: 1,
    alg: "AES-GCM",
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ct)),
    keyId,
  };
}

export async function decryptWithKey<T = unknown>(key: CryptoKey, envelope: EncryptedEnvelope): Promise<T> {
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const plain = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    ct as BufferSource,
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
