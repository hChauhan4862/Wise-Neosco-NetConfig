/**
 * Nested view of a site (Location ▸ Switch ▸ Port ▸ Device) and the switch
 * graph used by the topology diagram. Shared by the app and the Excel export.
 */
import { normKey, type Row, type Tables } from "./schema";

export interface PortNode {
  port: Row;
  /** Endpoints plugged into this port. */
  endpoints: Row[];
  /** The switch at the other end, when the port links two switches. */
  peer: { switch: string; port: string | null } | null;
}

export interface SwitchNode {
  sw: Row;
  ports: PortNode[];
  /** Endpoints that name this switch but a port that is not in the Ports sheet. */
  otherEndpoints: Row[];
}

export interface LocationNode {
  name: string;
  switches: SwitchNode[];
  /** Endpoints here that are not connected to any known switch. */
  loose: Row[];
}

const NO_LOCATION = "(no location)";

/** Natural order for port names: gi1/0/2 before gi1/0/10. */
export function portOrder(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

