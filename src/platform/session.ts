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

export function sessionLength(autoLockMinutes: number): number {
  return autoLockMinutes > 0 ? autoLockMinutes * 60_000 : MAX_SESSION_MS;
}

export async function saveSession(key: CryptoKey, vault: number, autoLockMinutes: number): Promise<void> {
  cleared = false;
  flag.clear();
  try {
    await run("readwrite", (s) => s.put({ key, vault, expires: Date.now() + sessionLength(autoLockMinutes) } satisfies SessionRecord, ID));
  } catch {
    /* private window or storage blocked: the password is asked on reload */
  }
}

/** Push the expiry forward (called on user activity). */
export async function touchSession(autoLockMinutes: number): Promise<void> {
  if (cleared) return;
  try {
    // Read and write in one transaction, so a lock (delete) cannot be undone by it.
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const t = d.transaction(STORE, "readwrite");
      const st = t.objectStore(STORE);
      const req = st.get(ID);
      req.onsuccess = () => {
        const r = req.result as SessionRecord | undefined;
        if (r && r.expires > Date.now() && !cleared) st.put({ ...r, expires: Date.now() + sessionLength(autoLockMinutes) }, ID);
      };
      t.oncomplete = () => {
        d.close();
        resolve();
      };
      t.onerror = () => reject(t.error);
    });
  } catch {
    /* ignore */
  }
}

export async function loadSession(vault: number): Promise<CryptoKey | null> {
  try {
    const r = await run<SessionRecord | undefined>("readonly", (s) => s.get(ID));
    if (!r) return null;
    if (flag.isSet() || r.expires <= Date.now() || r.vault !== vault || !(r.key instanceof CryptoKey)) {
      await clearSession();
      return null;
    }
    return r.key;
  } catch {
    return null;
  }
}

/** Set by a lock until the next unlock: no activity may extend the session meanwhile. */
let cleared = false;

/** Written synchronously, so it survives even a reload right after locking. */
const LOCK_FLAG = "cisco-tool-locked";
const flag = {
  set: () => {
    try {
      localStorage.setItem(LOCK_FLAG, "1");
    } catch {
      /* ignore */
    }
  },
  clear: () => {
    try {
      localStorage.removeItem(LOCK_FLAG);
    } catch {
      /* ignore */
    }
  },
  isSet: () => {
    try {
      return localStorage.getItem(LOCK_FLAG) === "1";
    } catch {
      return false;
    }
  },
};

export async function clearSession(): Promise<void> {
  cleared = true;
  flag.set();
  try {
    await run("readwrite", (s) => s.delete(ID));
  } catch {
    /* ignore */
  }
}
