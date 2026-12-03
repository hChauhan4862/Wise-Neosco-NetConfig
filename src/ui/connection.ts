/** The console connection that is open right now (one at a time), and which inventory switch it is. */
import { useSyncExternalStore } from "react";
import type { Link } from "../core/cli/link";
import { sameModel } from "../core/config/compare";
import { familyOf } from "../core/config/intended";
import { normKey, type Row } from "../core/schema";
import { keepAwake } from "../platform/awake";

export interface ActiveConnection {
  label: string;
  link: Link;
  /** Log out of the switch and close the link. */
  disconnect: () => Promise<void>;
}

let active: ActiveConnection | null = null;

export function setActiveConnection(c: ActiveConnection | null) {
  active = c;
  keepAwake(!!c);
}

export function getActiveConnection(): ActiveConnection | null {
  return active;
}

// ------------------------------------------------------------ connected device in the inventory

/**
 * What the connected device turned out to be, once its configuration was read:
 *   identified  the inventory switch whose serial number (or hostname) matches it
 *   chosen      the switch picked in Connect, when it is not the identified one
 * Every inventory switch of the same model can be the device.
 */
export interface Connected {
  siteId: string;
  model: string | null;
  family: string;
  identified: string | null;
  by: "serial number" | "hostname" | null;
  chosen: string | null;
}

/**
 *   connected  the identified switch (green)
 *   chosen     picked in Connect instead of the identified one, or with none identified (dark grey)
 *   same       another switch of the same model (grey)
 */
export type Mark = "connected" | "chosen" | "same";

let connected: Connected | null = null;
const subs = new Set<() => void>();

export function setConnected(c: Connected | null) {
  if (JSON.stringify(c) === JSON.stringify(connected)) return;
  connected = c;
  subs.forEach((s) => s());
}

/** The connected device, when it belongs to `siteId`. */
export function useConnected(siteId: string | undefined): Connected | null {
  const c = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => connected,
  );
  return c && c.siteId === siteId ? c : null;
}

/** Can this inventory switch be the connected device? Same model, or same command family without one. */
export function canBe(c: Pick<Connected, "model" | "family">, sw: Row): boolean {
  if (c.model && sw.model) return sameModel(c.model, String(sw.model));
  return familyOf(sw.model) === c.family;
}

export function markOf(c: Connected | null, sw: Row): Mark | null {
  if (!c || !sw.name) return null;
  const k = normKey(sw.name);
  if (c.identified && k === normKey(c.identified)) return "connected";
  if (c.chosen && k === normKey(c.chosen)) return "chosen";
  return canBe(c, sw) ? "same" : null;
}

export function markText(c: Connected, m: Mark): string {
  if (m === "connected") return `Connected device (identified by ${c.by ?? "its configuration"})`;
  if (m === "chosen") return c.identified ? `Chosen in Connect instead of ${c.identified}` : "Chosen in Connect as the connected device";
  return `Same model as the connected device${c.model ? ` (${c.model})` : ""}`;
}
