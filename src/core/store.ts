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
  autoLockMinutes: number;
  /** SSH host key fingerprints (trust on first use), by host. */
  hostKeys: Record<string, string>;
}

/** Versions kept per site: browser storage is smaller than a desktop disk. */
export const defaultHistoryLimit = () => (isNative() ? 1000 : 100);
export const MAX_HISTORY = 5000;

export const DEFAULT_SETTINGS: Settings = { activeSiteId: null, historyLimit: defaultHistoryLimit(), autoLockMinutes: 15, hostKeys: {} };

export interface Snapshot {
  key: string;
  at: number;
  reason: string;
  site: Site;
}

