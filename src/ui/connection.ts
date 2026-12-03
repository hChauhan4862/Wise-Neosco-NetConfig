/** The console connection that is open right now (one at a time). */
import type { Link } from "../core/cli/link";

export interface ActiveConnection {
  label: string;
  link: Link;
  /** Log out of the switch and close the link. */
  disconnect: () => Promise<void>;
}

let active: ActiveConnection | null = null;

export function setActiveConnection(c: ActiveConnection | null) {
  active = c;
}

export function getActiveConnection(): ActiveConnection | null {
  return active;
}
