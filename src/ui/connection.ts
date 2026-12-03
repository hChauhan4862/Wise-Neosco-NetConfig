import { useSyncExternalStore } from "react";
import { normKey, type Row } from "../core/schema";
import { sameModel } from "../core/config/compare";
import type { Link } from "../core/cli/link";
import { invoke, isNative } from "../platform/native";
import { debug } from "../platform/debuglog";

export interface ActiveConnection {
  label: string;
  link: Link;
  /** Log out of the switch and close the link. */
  disconnect: () => Promise<void>;
}

let active: ActiveConnection | null = null;
let wakeRequest = Promise.resolve();

export function setActiveConnection(c: ActiveConnection | null) {
  const changed = Boolean(active) !== Boolean(c);
  active = c;
  if (changed && isNative()) {
    const enabled = Boolean(c);
    wakeRequest = wakeRequest.then(() => invoke<void>("keep_display_awake", { enabled }))
      .catch(error => debug("app", `Display wake lock: ${String(error)}`));
  }
}

export function getActiveConnection(): ActiveConnection | null {
  return active;
}

interface InventoryConnection {
  siteId: string;
  exact: string;
  selected: string;
  model: string;
}
let inventory: InventoryConnection | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function reportInventoryConnection(value: InventoryConnection | null) {
  inventory = value;
  listeners.forEach(listener => listener());
}
export function useInventoryConnection(siteId: string) {
  const value = useSyncExternalStore(subscribe, () => inventory);
  return value?.siteId === siteId ? value : null;
}
export function connectionMark(connection: InventoryConnection | null, row: Row) {
  if (!connection) return null;
  const name = normKey(row.name);
  if (name === connection.exact) return "connected";
  if (connection.model && row.model && sameModel(String(row.model), connection.model))
    return name === connection.selected ? "comparison" : "same model";
  return null;
}
