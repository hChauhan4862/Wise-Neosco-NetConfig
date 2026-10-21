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

async function wrap(dekRaw: Uint8Array, password: string, iterations = ITERATIONS) {
  const salt = rand(16);
  const iv = rand(12);
  const k = await kek(password, salt, iterations);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, k, dekRaw as BufferSource));
  return {
    kdf: { name: "PBKDF2" as const, hash: "SHA-256" as const, iterations, salt: b64(salt) },
    wrapped: { iv: b64(iv), ct: b64(ct) },
  };
}

export class WrongPassword extends Error {
  constructor() {
    super("Wrong password.");
  }
}

export class Vault {
  private constructor(private key: CryptoKey) {}

  /** Re-open with a data key kept from an earlier unlock (non-extractable). */
  static fromKey(key: CryptoKey): Vault {
    return new Vault(key);
  }

  /** The data key, for keeping the session across reloads. Its bytes cannot be read. */
  get cryptoKey(): CryptoKey {
    return this.key;
  }

  /** First run: a new data key wrapped with `password`. */
  static async create(password: string, iterations = ITERATIONS): Promise<{ vault: Vault; meta: VaultMeta }> {
    const raw = rand(32);
    const w = await wrap(raw, password, iterations);
    const now = Date.now();
    const meta: VaultMeta = { v: 1, ...w, createdAt: now, changedAt: now };
    return { vault: new Vault(await importDek(raw)), meta };
  }

  static async unlock(meta: VaultMeta, password: string): Promise<Vault> {
    const raw = await unwrapRaw(meta, password);
    return new Vault(await importDek(raw));
  }

  /** Re-wrap the same data key with a new password. */
  static async rewrap(meta: VaultMeta, oldPassword: string, newPassword: string): Promise<VaultMeta> {
    const raw = await unwrapRaw(meta, oldPassword);
    const w = await wrap(raw, newPassword, meta.kdf.iterations);
    raw.fill(0);
    return { ...meta, ...w, changedAt: Date.now() };
  }

  async encrypt(value: unknown): Promise<string> {
    const iv = rand(12);
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, this.key, enc.encode(JSON.stringify(value)));
    return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
  }

  async decrypt<T>(blob: string): Promise<T> {
    const [v, iv, ct] = blob.split(".");
    if (v !== "v1" || !iv || !ct) throw new Error("Stored record has an unknown format.");
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) as BufferSource }, this.key, unb64(ct) as BufferSource);
    return JSON.parse(dec.decode(pt)) as T;
  }
}

async function unwrapRaw(meta: VaultMeta, password: string): Promise<Uint8Array> {
  const k = await kek(password, unb64(meta.kdf.salt), meta.kdf.iterations);
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(meta.wrapped.iv) as BufferSource }, k, unb64(meta.wrapped.ct) as BufferSource),
    );
  } catch {
    throw new WrongPassword();
  }
}

function importDek(raw: Uint8Array): Promise<CryptoKey> {
  // Not extractable: page scripts cannot read the key back out.
  return crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function masterPasswordProblem(pw: string): string | null {
  if (pw.length < MIN_MASTER) return `Use at least ${MIN_MASTER} characters.`;
  return null;
}
