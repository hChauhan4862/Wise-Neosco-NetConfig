/**
 * Encrypted repository on top of a KV store.
 *   vault              wrapped data key (plain JSON, nothing secret in clear)
 *   settings           encrypted
 *   site:<id>          encrypted Site
 *   hist:<id>:<time>   encrypted snapshot taken BEFORE each change
 */
import type { KV } from "../platform/kv";
import { isNative } from "../platform/native";
import { Vault, type VaultMeta } from "./vault";
import type { Row, Site } from "./schema";
import { upgradeTables } from "./lists";

export interface Settings {
  activeSiteId: string | null;
  /** Number of automatic snapshots kept per site. */
  historyLimit: number;
  /** SSH host key fingerprints (trust on first use), by host. */
  hostKeys: Record<string, string>;
}

/** Versions kept per site: browser storage is smaller than a desktop disk. */
export const defaultHistoryLimit = () => (isNative() ? 1000 : 100);
export const MAX_HISTORY = 5000;

export const DEFAULT_SETTINGS: Settings = { activeSiteId: null, historyLimit: defaultHistoryLimit(), hostKeys: {} };

export interface Snapshot {
  key: string;
  at: number;
  reason: string;
  restoredFrom?: string;
  site: Site;
}

let lastSnapshotAt = 0;

export class Store {
  constructor(
    readonly kv: KV,
    private vault: Vault,
  ) {}

  static async hasData(kv: KV): Promise<boolean> {
    return (await kv.get("vault")) !== null || (await kv.keys("")).length > 0;
  }

  static async meta(kv: KV): Promise<VaultMeta | null> {
    const m = await kv.get("vault");
    return m ? (JSON.parse(m) as VaultMeta) : null;
  }

  static async setup(kv: KV, password: string, iterations?: number): Promise<Store> {
    if (await Store.meta(kv)) throw new Error("A password is already set. Unlock instead.");
    await kv.clear();
    const { vault, meta } = await Vault.create(password, iterations);
    await kv.set("vault", JSON.stringify(meta));
    const s = new Store(kv, vault);
    await s.saveSettings(DEFAULT_SETTINGS);
    return s;
  }

  static async unlock(kv: KV, password: string): Promise<Store> {
    const meta = await Store.meta(kv);
    if (!meta) throw new Error("No password is set yet.");
    return new Store(kv, await Vault.unlock(meta, password));
  }

  /** True when `password` is the app password (for confirming risky actions). */
  static async checkPassword(kv: KV, password: string): Promise<boolean> {
    const meta = await Store.meta(kv);
    if (!meta || !password) return false;
    try {
      await Vault.unlock(meta, password);
      return true;
    } catch {
      return false;
    }
  }

  /** Open with a kept session key; fails if it does not decrypt this data. */
  static async fromKey(kv: KV, key: CryptoKey): Promise<Store> {
    const s = new Store(kv, Vault.fromKey(key));
    const settings = await kv.get("settings");
    if (settings) await s.vault.decrypt(settings);
    return s;
  }

  get cryptoKey(): CryptoKey {
    return this.vault.cryptoKey;
  }

  static async changePassword(kv: KV, oldPassword: string, newPassword: string): Promise<void> {
    const meta = await Store.meta(kv);
    if (!meta) throw new Error("No password is set yet.");
    await kv.set("vault", JSON.stringify(await Vault.rewrap(meta, oldPassword, newPassword)));
  }

  /** "Forgot password": erase everything. */
  static async erase(kv: KV): Promise<void> {
    await kv.clear();
  }

  // ----------------------------------------------------------- settings
  async settings(): Promise<Settings> {
    const s = await this.kv.get("settings");
    const stored = s ? await this.vault.decrypt<Partial<Settings> & { historyDefaults?: number }>(s) : {};
    // 10 was the earlier default: move it to the current default once (a chosen value stays).
    if (stored.historyLimit === 10 && !stored.historyDefaults) stored.historyLimit = defaultHistoryLimit();
    return { ...DEFAULT_SETTINGS, ...stored };
  }

  async saveSettings(s: Settings): Promise<void> {
    await this.kv.set("settings", await this.vault.encrypt({ ...s, historyDefaults: 2 }));
    await this.prune();
  }

  // -------------------------------------------------------------- sites
  async sites(): Promise<Site[]> {
    const keys = await this.kv.keys("site:");
    const out: Site[] = [];
    for (const k of keys) {
      const v = await this.kv.get(k);
      if (v) out.push(upgrade(await this.vault.decrypt<Site>(v)));
    }
    return out.sort((a, b) => a.info.name.localeCompare(b.info.name));
  }

  async site(id: string): Promise<Site | null> {
    const v = await this.kv.get(`site:${id}`);
    return v ? upgrade(await this.vault.decrypt<Site>(v)) : null;
  }

  /**
   * Save a site. The version being replaced is kept as a snapshot first, so every
   * action can be undone and exported later.
   */
  async saveSite(site: Site, reason: string, opts: { touch?: boolean; restoredFrom?: string; parent?: string | null } = {}): Promise<Site> {
    const prev = await this.site(site.id);
    // Nothing changed: no new version (History only lists real changes).
    if (prev && JSON.stringify(prev.diagramPositions ?? {}) === JSON.stringify(site.diagramPositions ?? {}) && JSON.stringify(prev.tables) === JSON.stringify(site.tables) && JSON.stringify(prev.info) === JSON.stringify(site.info)) return prev;
    const snapshot = prev ? await this.snapshot(prev, reason, opts.restoredFrom) : undefined;
    const next = { ...site, historyParent: opts.parent !== undefined ? opts.parent : (snapshot ?? null), historyBranch: opts.restoredFrom ?? snapshot ?? null, updatedAt: opts.touch === false ? site.updatedAt : Date.now() };
    await this.kv.set(`site:${site.id}`, await this.vault.encrypt(next));
    await this.prune(site.id);
    return next;
  }

  /** Record an export without creating a snapshot. */
  async markExported(site: Site): Promise<Site> {
    const next = { ...site, exportedAt: Date.now() };
    await this.kv.set(`site:${site.id}`, await this.vault.encrypt(next));
    return next;
  }

  async deleteSite(id: string): Promise<void> {
    await this.kv.del(`site:${id}`);
    for (const k of await this.kv.keys(`hist:${id}:`)) await this.kv.del(k);
  }

  // ------------------------------------------------------------ history
  private async snapshot(site: Site, reason: string, restoredFrom?: string): Promise<string> {
    // Strictly increasing keys, so the order stays right within one millisecond.
    const at = Math.max(Date.now(), lastSnapshotAt + 1);
    lastSnapshotAt = at;
    const key = `hist:${site.id}:${String(at).padStart(15, "0")}`;
    await this.kv.set(key, await this.vault.encrypt({ at, reason, site, restoredFrom }));
    return key;
  }

  async history(siteId: string): Promise<Snapshot[]> {
    const keys = (await this.kv.keys(`hist:${siteId}:`)).sort().reverse();
    const out: Snapshot[] = [];
    for (const key of keys) {
      const v = await this.kv.get(key);
      if (!v) continue;
      const s = await this.vault.decrypt<Omit<Snapshot, "key">>(v);
      out.push({ key, ...s, site: upgrade(s.site) });
    }
    return out;
  }

  /** Put a snapshot back (the current version is snapshotted first). */
  async restore(snap: Snapshot, reason = `Before restoring the version from ${new Date(snap.at).toLocaleString()}`): Promise<Site> {
    const cur = await this.site(snap.site.id);
    const restored = { ...snap.site, exportedAt: cur ? cur.exportedAt : snap.site.exportedAt };
    if (!cur) {
      await this.kv.set(`site:${restored.id}`, await this.vault.encrypt({ ...restored, updatedAt: Date.now() }));
      return restored;
    }
    let parent = snap.site.historyParent;
    if (reason === "Undo" && parent === undefined && snap.key) {
      const older = (await this.kv.keys(`hist:${snap.site.id}:`)).filter(key => key < snap.key).sort();
      parent = older.at(-1) ?? null;
    }
    return this.saveSite(restored, reason, { restoredFrom: snap.key || undefined, parent: reason === "Undo" ? parent ?? null : undefined });
  }

  async clearHistory(id: string): Promise<void> {
    const site = await this.site(id);
    if (!site) throw new Error("Site no longer exists.");
    const previous = await this.kv.keys(`hist:${id}:`);
    const key = await this.snapshot({ ...site, historyParent: null, historyBranch: null }, "History cleanup");
    await this.kv.set(`site:${id}`, await this.vault.encrypt({ ...site, historyParent: key, historyBranch: key }));
    for (const entry of previous) await this.kv.del(entry);
  }

  private async prune(siteId?: string): Promise<void> {
    const { historyLimit } = await this.settingsRaw();
    const ids = siteId ? [siteId] : (await this.kv.keys("site:")).map((k) => k.slice(5));
    for (const id of ids) {
      const keys = (await this.kv.keys(`hist:${id}:`)).sort().reverse();
      for (const k of keys.slice(Math.max(1, historyLimit))) await this.kv.del(k);
    }
  }

  private async settingsRaw(): Promise<Settings> {
    try {
      return await this.settings();
    } catch {
      return DEFAULT_SETTINGS;
    }
  }
}

/** Bring data saved by earlier versions up to date (new lists, peer links). */
function upgrade(s: Site): Site {
  return { ...s, tables: upgradeTables(s.tables as unknown as Record<string, Row[]>) };
}
