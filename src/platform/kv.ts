/**
 * Key-value storage. Browser: IndexedDB. Desktop: SQLite file in the app data
 * folder (via Tauri commands). Values are strings; the vault encrypts them.
 */
import { isNative, invoke } from "./native";

export interface KV {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
  clear(): Promise<void>;
  /** Where the data lives, for the Settings page. */
  where(): Promise<string>;
  /** Stored size by kind of key (the part before the first ":"), and the file size on disk (desktop). */
  usage(): Promise<Usage>;
}

export interface Usage {
  groups: Record<string, { count: number; bytes: number }>;
  /** Desktop: the SQLite file (with its journal) on disk. */
  fileBytes?: number;
}

const kindOf = (key: string) => key.split(":")[0];

const DB = "wise-neosco-netconfig";
const STORE = "kv";

export function idbKV(factory: IDBFactory = indexedDB): KV {
  let dbp: Promise<IDBDatabase> | null = null;
  const db = () =>
    (dbp ??= new Promise((resolve, reject) => {
      const req = factory.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error("Storage write aborted (is the disk full?)"));
    });
  };
  return {
    get: async (k) => ((await tx("readonly", (s) => s.get(k))) as string | undefined) ?? null,
    set: async (k, v) => void (await tx("readwrite", (s) => s.put(v, k))),
    del: async (k) => void (await tx("readwrite", (s) => s.delete(k))),
    keys: async (prefix) => {
      const range = IDBKeyRange.bound(prefix, prefix + "￿");
      return (await tx("readonly", (s) => s.getAllKeys(range))).map(String);
    },
    clear: async () => void (await tx("readwrite", (s) => s.clear())),
    where: async () => "This browser (IndexedDB, this site only)",
    usage: async () => {
      const d = await db();
      return new Promise<Usage>((resolve, reject) => {
        const groups: Usage["groups"] = {};
        const req = d.transaction(STORE, "readonly").objectStore(STORE).openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c) return resolve({ groups });
          const key = String(c.key);
          const g = (groups[kindOf(key)] ??= { count: 0, bytes: 0 });
          g.count++;
          g.bytes += key.length + (typeof c.value === "string" ? c.value.length : 0);
          c.continue();
        };
        req.onerror = () => reject(req.error);
      });
    },
  };
}

export function nativeKV(): KV {
  return {
    get: (key) => invoke<string | null>("kv_get", { key }),
    set: (key, value) => invoke("kv_set", { key, value }),
    del: (key) => invoke("kv_del", { key }),
    keys: (prefix) => invoke<string[]>("kv_keys", { prefix }),
    clear: () => invoke("kv_clear"),
    where: () => invoke<string>("kv_path"),
    usage: async () => {
      const r = await invoke<{ groups: [string, number, number][]; file_bytes: number }>("kv_usage");
      return { groups: Object.fromEntries(r.groups.map(([k, count, bytes]) => [k, { count, bytes }])), fileBytes: r.file_bytes };
    },
  };
}

export function defaultKV(): KV {
  return isNative() ? nativeKV() : idbKV();
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistence(): Promise<boolean | null> {
  if (isNative() || !navigator.storage?.persist) return null;
  try {
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    return null;
  }
}
