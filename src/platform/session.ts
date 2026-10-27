/**
 * Stay unlocked across reloads until the auto-lock time runs out.
 *
 * The data key is kept as a non-extractable CryptoKey in IndexedDB (separate
 * from the data): scripts can use it to decrypt, but can never read its bytes.
 * It is deleted on lock, timeout, erase, or when it no longer matches the vault.
 */

interface SessionRecord {
  key: CryptoKey;
  /** Time after which the session is no longer valid. */
  expires: number;
  /** Vault it belongs to (createdAt of the wrapped key). */
  vault: number;
}

const DB = "cisco-tool-session";
const STORE = "s";
const ID = "current";
/** With auto-lock off, a reload still needs the password after this long. */
export const MAX_SESSION_MS = 12 * 60 * 60_000;

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => {
      d.close();
      resolve(req.result);
    };
    t.onerror = () => reject(t.error);
  });
}

