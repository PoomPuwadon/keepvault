// All cryptography runs on-device via WebCrypto. R2 only ever stores ciphertext.
//
// Key hierarchy
//   PIN + API token --PBKDF2-SHA256--> wrapping key (AES-256-GCM)
//   wrapping key wraps a random 256-bit vault key (stored as "keyring" in R2 + locally)
//   vault key encrypts every object: iv(12) || AES-GCM(ciphertext+tag), AAD = object key
//
// Mixing the API token into the KDF means someone holding only the bucket
// contents can't brute-force the PIN offline without also knowing the token.

const te = new TextEncoder();
const td = new TextDecoder();

export const PBKDF2_ITERATIONS = 600_000;

export interface Keyring {
  v: 1;
  kdf: "PBKDF2-SHA256";
  iter: number;
  salt: string; // base64
  iv: string; // base64
  wrapped: string; // base64
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function randomId(): string {
  return Array.from(randomBytes(12), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function deriveWrappingKey(pin: string, token: string, salt: Uint8Array<ArrayBuffer>, iter: number) {
  const material = await crypto.subtle.importKey("raw", te.encode(`${pin}\u0000${token}`), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: iter },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"],
  );
}

export async function createVaultKey(): Promise<CryptoKey> {
  // Extractable only so it can be re-wrapped when the PIN changes.
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

export async function wrapVaultKey(vaultKey: CryptoKey, pin: string, token: string): Promise<Keyring> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const wk = await deriveWrappingKey(pin, token, salt, PBKDF2_ITERATIONS);
  const wrapped = await crypto.subtle.wrapKey("raw", vaultKey, wk, { name: "AES-GCM", iv });
  return {
    v: 1,
    kdf: "PBKDF2-SHA256",
    iter: PBKDF2_ITERATIONS,
    salt: toB64(salt),
    iv: toB64(iv),
    wrapped: toB64(new Uint8Array(wrapped)),
  };
}

/** Throws if the PIN (or token) is wrong — AES-GCM authentication fails. */
export async function unwrapVaultKey(ring: Keyring, pin: string, token: string): Promise<CryptoKey> {
  const wk = await deriveWrappingKey(pin, token, fromB64(ring.salt), ring.iter);
  return crypto.subtle.unwrapKey(
    "raw",
    fromB64(ring.wrapped),
    wk,
    { name: "AES-GCM", iv: fromB64(ring.iv) },
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
}

export async function encrypt(key: CryptoKey, data: BufferSource, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(aad) }, key, data);
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return out;
}

export async function decrypt(key: CryptoKey, blob: ArrayBuffer, aad: string): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(blob);
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: te.encode(aad) },
    key,
    bytes.subarray(12),
  );
}

export async function encryptJson(key: CryptoKey, value: unknown, aad: string) {
  return encrypt(key, te.encode(JSON.stringify(value)), aad);
}

export async function decryptJson<T>(key: CryptoKey, blob: ArrayBuffer, aad: string): Promise<T> {
  return JSON.parse(td.decode(await decrypt(key, blob, aad))) as T;
}

export function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
