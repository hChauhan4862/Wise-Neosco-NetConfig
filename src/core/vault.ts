/**
 * Envelope encryption.
 *  - A random 256-bit data key (DEK) encrypts every stored record (AES-256-GCM).
 *  - The DEK is stored only wrapped with a key derived from the user's password
 *    (PBKDF2-SHA256, 600 000 rounds).
 *  - Changing the password re-wraps the DEK; the data is not re-encrypted.
 *  - There is no recovery: forgetting the password means erasing everything.
 */

export interface VaultMeta {
  v: 1;
  kdf: { name: "PBKDF2"; hash: "SHA-256"; iterations: number; salt: string };
  wrapped: { iv: string; ct: string };
  createdAt: number;
  changedAt: number;
}

export const ITERATIONS = 600_000;
export const MIN_MASTER = 8;

const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));

async function kek(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

