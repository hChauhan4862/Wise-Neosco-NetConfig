/**
 * Encrypted repository on top of a KV store.
 *   vault              wrapped data key (plain JSON, nothing secret in clear)
 *   settings           encrypted
 *   site:<id>          encrypted Site
 *   hist:<id>:<time>   encrypted version: the data after one action, and its parent version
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

/** One kept version of a site's data. */
export interface Snapshot {
  key: string;
  at: number;
  /** The action that produced this data ("Edit switch CORE-1"). */
  reason: string;
  /** The version it was made from; null for the oldest kept one. */
  parent: string | null;
  site: Site;
}

interface StoredVersion {
  v: 2;
  at: number;
  reason: string;
  parent: string | null;
  site: Site;
}

let lastSnapshotAt = 0;

/** Sites whose History was tidied (see `tidy`). */
const HISTORY_FORMAT = 3;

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
   * Save a site as a new version: a child of the current version, which becomes the current
   * one. Saving after an undo starts a new branch; the undone versions stay in History.
   */
  async saveSite(site: Site, reason: string, opts: { touch?: boolean } = {}): Promise<Site> {
    const prev = await this.site(site.id);
    // Nothing changed: no new version (History only lists real changes).
    if (prev && sameData(prev, site)) return prev;
    const parent = prev ? await this.ensureHead(prev) : null;
    const head = await this.addVersion(site, actionText(reason), parent);
    // The Excel reminder follows the data only: moving devices in the diagram is not a reason to export.
    const touch = opts.touch !== false && (!prev || !sameTables(prev, site));
    const next: Site = { ...site, head, redo: [], historyFormat: HISTORY_FORMAT, updatedAt: touch ? Date.now() : (prev?.updatedAt ?? site.updatedAt) };
    await this.write(next);
    await this.prune(site.id);
    return next;
  }

  /** Record an export without creating a version. */
  async markExported(site: Site): Promise<Site> {
    const next = { ...site, exportedAt: Date.now() };
    await this.write(next);
    return next;
  }

  async deleteSite(id: string): Promise<void> {
    await this.kv.del(`site:${id}`);
    for (const k of await this.kv.keys(`hist:${id}:`)) await this.kv.del(k);
  }

  private async write(site: Site) {
    await this.kv.set(`site:${site.id}`, await this.vault.encrypt(site));
  }

  // ------------------------------------------------------------ history
  //
  // Every saved state is a version: { at, reason (the action that made it), parent }.
  // The site record points at the current version (`head`) and keeps the versions an
  // undo stepped back from (`redo`), so undo, redo and restore only move the pointer.

  private async addVersion(site: Site, reason: string, parent: string | null): Promise<string> {
    // Strictly increasing keys, so the order stays right within one millisecond.
    const at = Math.max(Date.now(), lastSnapshotAt + 1);
    lastSnapshotAt = at;
    const key = `hist:${site.id}:${String(at).padStart(15, "0")}`;
    const v: StoredVersion = { v: 2, at, reason, parent, site: dataOf(site) };
    await this.kv.set(key, await this.vault.encrypt(v));
    return key;
  }

  private async version(key: string | null | undefined): Promise<Snapshot | null> {
    if (!key) return null;
    const raw = await this.kv.get(key);
    if (!raw) return null;
    const v = await this.vault.decrypt<StoredVersion>(raw);
    return { key, at: v.at, reason: v.reason, parent: v.parent, site: upgrade(v.site) };
  }

  /**
   * The current version of a site, created on first use. Data saved by 1.0 kept a copy of
   * the data BEFORE each action; it is turned into a chain of versions once.
   */
  private async ensureHead(site: Site): Promise<string> {
    if (site.head && (await this.kv.get(site.head))) return site.historyFormat === HISTORY_FORMAT ? site.head : this.tidy(site, site.head);
    const keys = (await this.kv.keys(`hist:${site.id}:`)).sort();
    const old: { key: string; at: number; reason: string; site: Site }[] = [];
    for (const key of keys) {
      const raw = await this.kv.get(key);
      if (!raw) continue;
      const v = await this.vault.decrypt<StoredVersion | { at: number; reason: string; site: Site; v?: undefined }>(raw);
      if (v.v === 2) continue;
      old.push({ key, at: v.at, reason: v.reason, site: v.site });
    }
    let parent: string | null = null;
    // Version i holds the state before action i, i.e. the result of action i-1.
    for (let i = 0; i < old.length; i++) {
      const reason = i === 0 ? "Oldest kept version" : actionText(old[i - 1].reason);
      const v: StoredVersion = { v: 2, at: old[i].at, reason, parent, site: dataOf(old[i].site) };
      await this.kv.set(old[i].key, await this.vault.encrypt(v));
      parent = old[i].key;
    }
    const head = await this.addVersion(site, old.length ? actionText(old[old.length - 1].reason) : "Starting point", parent);
    return this.tidy(site, head);
  }

  /**
   * A build before 1.0.1 saved each undo and redo as a version of its own ("Undo", "Redo").
   * They are not changes: remove them once, joining each version to the nearest real change
   * before it. The current version moves to the real version with the same data.
   */
  private async tidy(site: Site, head: string): Promise<string> {
    const keys = (await this.kv.keys(`hist:${site.id}:`)).sort();
    const all = new Map<string, Snapshot>();
    for (const k of keys) {
      const v = await this.version(k);
      if (v) all.set(k, v);
    }
    const bad = new Set([...all.values()].filter((v) => /^(undo|redo)\b/i.test(v.reason)).map((v) => v.key));
    let newHead = head;
    let redo = site.redo ?? [];
    if (bad.size) {
      const renamed = new Map<string, string>();
      if (bad.has(head)) {
        const cur = all.get(head)!;
        const twin = [...all.values()].reverse().find((v) => !bad.has(v.key) && sameData(v.site, cur.site));
        if (twin) newHead = twin.key;
        else {
          bad.delete(head);
          renamed.set(head, "Changes kept from undo and redo");
        }
        redo = [];
      }
      const up = (k: string | null): string | null => {
        while (k && bad.has(k)) k = all.get(k)?.parent ?? null;
        return k;
      };
      for (const v of all.values()) {
        if (bad.has(v.key)) continue;
        const parent = up(v.parent);
        if (parent === v.parent && !renamed.has(v.key)) continue;
        const stored: StoredVersion = { v: 2, at: v.at, reason: renamed.get(v.key) ?? v.reason, parent, site: dataOf(v.site) };
        await this.kv.set(v.key, await this.vault.encrypt(stored));
      }
      for (const k of bad) await this.kv.del(k);
      redo = redo.filter((k) => !bad.has(k));
    }
    await this.write({ ...site, head: newHead, redo, historyFormat: HISTORY_FORMAT });
    return newHead;
  }

  /** All kept versions of a site, newest first. */
  async history(siteId: string): Promise<Snapshot[]> {
    const site = await this.site(siteId);
    if (site) await this.ensureHead(site);
    const keys = (await this.kv.keys(`hist:${siteId}:`)).sort().reverse();
    const out: Snapshot[] = [];
    for (const key of keys) {
      const v = await this.version(key);
      if (v) out.push(v);
    }
    return out;
  }

  /** What undo and redo would do now (their action names), for buttons and tooltips. */
  async undoState(site: Site): Promise<{ undo: string | null; redo: string | null }> {
    const head = await this.version(site.head);
    const parent = head?.parent ? await this.kv.get(head.parent) : null;
    const next = await this.version(site.redo?.[0]);
    return { undo: head && parent ? head.reason : null, redo: next && next.parent === site.head ? next.reason : null };
  }

  /** Step back to the parent of the current version. Returns the action undone, or null. */
  async undo(siteId: string): Promise<{ site: Site; action: string } | null> {
    const cur = await this.site(siteId);
    if (!cur) return null;
    const head = await this.version(await this.ensureHead(cur));
    const parent = await this.version(head?.parent);
    if (!head || !parent) return null;
    const site = await this.moveTo(await this.site(siteId) ?? cur, parent, [head.key, ...(cur.redo ?? [])]);
    return { site, action: head.reason };
  }

  /** Step forward again along what was undone. Returns the action redone, or null. */
  async redo(siteId: string): Promise<{ site: Site; action: string } | null> {
    const cur = await this.site(siteId);
    const next = await this.version(cur?.redo?.[0]);
    if (!cur || !next || next.parent !== cur.head) return null;
    return { site: await this.moveTo(cur, next, cur.redo!.slice(1)), action: next.reason };
  }

  /**
   * Make a kept version the current data (History → Restore). No version is added: the
   * versions after it stay in the tree, and when it is an earlier step of the current
   * branch, redo walks forward to where the data was.
   */
  async restore(snap: Snapshot): Promise<Site> {
    const cur = await this.site(snap.site.id);
    if (!cur) {
      const site = { ...snap.site, head: snap.key, redo: [], updatedAt: Date.now() };
      await this.write(site);
      return site;
    }
    const headKey = await this.ensureHead(cur);
    const fresh = (await this.site(cur.id)) ?? cur;
    if (snap.key === headKey) return fresh;
    // Path from the current version up to the target: when the target is an ancestor, the
    // steps in between become the redo list.
    const path: string[] = [];
    let k: string | null = headKey;
    while (k && k !== snap.key) {
      path.unshift(k);
      k = (await this.version(k))?.parent ?? null;
    }
    return this.moveTo(fresh, snap, k === snap.key ? [...path, ...(fresh.redo ?? [])] : []);
  }

  private async moveTo(cur: Site, to: Snapshot, redo: string[]): Promise<Site> {
    const { info, tables, diagramPositions } = to.site;
    const site: Site = { ...cur, info, tables, diagramPositions, head: to.key, redo, updatedAt: sameTables(cur, to.site) ? cur.updatedAt : Date.now() };
    await this.write(site);
    return site;
  }

  /**
   * Delete every version of a site and start again from the current data, recorded as one
   * "History cleanup" version.
   */
  async clearHistory(siteId: string): Promise<Site> {
    const cur = await this.site(siteId);
    if (!cur) throw new Error("The site no longer exists.");
    const old = await this.kv.keys(`hist:${siteId}:`);
    const head = await this.addVersion(cur, "History cleanup", null);
    for (const k of old) await this.kv.del(k);
    const site = { ...cur, head, redo: [], historyFormat: HISTORY_FORMAT };
    await this.write(site);
    return site;
  }

  /**
   * Keep the newest `historyLimit` versions per site. The current version and the ones redo
   * can reach are always kept; a version whose parent was removed starts its own tree.
   */
  private async prune(siteId?: string): Promise<void> {
    const { historyLimit } = await this.settingsRaw();
    const ids = siteId ? [siteId] : (await this.kv.keys("site:")).map((k) => k.slice(5));
    for (const id of ids) {
      const site = await this.site(id);
      const keep = new Set([site?.head, ...(site?.redo ?? [])].filter(Boolean));
      const keys = (await this.kv.keys(`hist:${id}:`)).sort().reverse();
      for (const k of keys.slice(Math.max(1, historyLimit))) if (!keep.has(k)) await this.kv.del(k);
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

/** The parts of a site that History versions (not its bookkeeping: times, current version). */
function dataOf(s: Site): Site {
  const { head: _h, redo: _r, historyFormat: _f, ...rest } = s;
  void _h;
  void _r;
  void _f;
  return rest;
}

/** Same rows and site details (what goes into the Excel file). */
export function sameTables(a: Site, b: Site): boolean {
  return JSON.stringify(a.tables) === JSON.stringify(b.tables) && JSON.stringify(a.info) === JSON.stringify(b.info);
}

/** Same diagram layout (where devices were dragged to). */
export function sameLayout(a: Site, b: Site): boolean {
  return JSON.stringify(a.diagramPositions ?? {}) === JSON.stringify(b.diagramPositions ?? {});
}

function sameData(a: Site, b: Site): boolean {
  return sameLayout(a, b) && sameTables(a, b);
}

/** Callers describe a change as "Before editing …"; History shows the action itself. */
export function actionText(reason: string): string {
  const t = reason.replace(/^Before\s+/i, "").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Bring data saved by earlier versions up to date (new lists, peer links). */
function upgrade(s: Site): Site {
  return { ...s, tables: upgradeTables(s.tables as unknown as Record<string, Row[]>) };
}
