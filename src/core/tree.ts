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

/** The switch at the other end of a port (Peer Switch / Peer Port), when it exists. */
export function peerOf(p: Row, switchNames: Map<string, string>): { switch: string; port: string | null } | null {
  const sw = p.peerSwitch ? switchNames.get(normKey(p.peerSwitch)) : undefined;
  if (!sw) return null;
  return { switch: sw, port: p.peerPort ? String(p.peerPort) : null };
}

export function switchNameMap(t: Tables): Map<string, string> {
  return new Map(t.switches.filter((s) => s.name).map((s) => [normKey(s.name), String(s.name)]));
}

export function buildTree(t: Tables): LocationNode[] {
  const names = switchNameMap(t);
  const locs = new Map<string, LocationNode>();
  const loc = (name: unknown) => {
    const n = typeof name === "string" && name.trim() ? name.trim() : NO_LOCATION;
    let l = locs.get(n.toLowerCase());
    if (!l) locs.set(n.toLowerCase(), (l = { name: n, switches: [], loose: [] }));
    return l;
  };

  for (const l of t.locations) if (l.name) loc(l.name);
  const order = new Map(t.locations.map((l, i) => [normKey(l.name), i]));

  const bySwitch = new Map<string, SwitchNode>();
  for (const sw of t.switches) {
    const node: SwitchNode = { sw, ports: [], otherEndpoints: [] };
    bySwitch.set(normKey(sw.name), node);
    loc(sw.location).switches.push(node);
  }
  const portIndex = new Map<string, PortNode>();
  for (const p of t.ports) {
    const s = bySwitch.get(normKey(p.switch));
    if (!s) continue;
    const node: PortNode = { port: p, endpoints: [], peer: peerOf(p, names) };
    s.ports.push(node);
    portIndex.set(`${normKey(p.switch)}|${normKey(p.port)}`, node);
  }
  for (const e of t.endpoints) {
    const s = e.switch ? bySwitch.get(normKey(e.switch)) : undefined;
    if (!s) {
      loc(e.location).loose.push(e);
      continue;
    }
    const p = e.port ? portIndex.get(`${normKey(e.switch)}|${normKey(e.port)}`) : undefined;
    if (p) p.endpoints.push(e);
    else s.otherEndpoints.push(e);
  }
  for (const l of locs.values()) {
    l.switches.sort((a, b) => String(a.sw.name).localeCompare(String(b.sw.name), undefined, { numeric: true }));
    for (const s of l.switches) s.ports.sort((a, b) => portOrder(String(a.port.port), String(b.port.port)));
  }
  const rank = (n: string) => (n === NO_LOCATION ? 1e9 : (order.get(normKey(n)) ?? 1e6));
  return [...locs.values()].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// ------------------------------------------------------------------ graph

export interface GraphLink {
  a: string;
  aPort: string;
  b: string;
  bPort: string | null;
  /** Free text from the port row (media, SFP…). */
  notes: string;
  trunk: boolean;
}

/** Switch-to-switch links, each cable once. */
export function switchLinks(t: Tables): GraphLink[] {
  const names = switchNameMap(t);
  const seen = new Set<string>();
  const out: GraphLink[] = [];
  for (const p of t.ports) {
    const a = names.get(normKey(p.switch));
    const peer = peerOf(p, names);
    if (!a || !peer || normKey(peer.switch) === normKey(a)) continue;
    // A cable listed on both switches (A port → B port and B port → A port) counts once.
    const ends = [`${normKey(a)}|${normKey(p.port)}`, `${normKey(peer.switch)}|${normKey(peer.port ?? "?")}`].sort();
    const key = ends.join("~");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      a,
      aPort: String(p.port),
      b: peer.switch,
      bPort: peer.port,
      notes: String(p.notes ?? ""),
      trunk: p.mode === "trunk",
    });
  }
  return out;
}

/** Endpoint counts per type for a switch. */
export function endpointSummary(s: SwitchNode): { type: string; count: number }[] {
  const c = new Map<string, number>();
  const all = [...s.ports.flatMap((p) => p.endpoints), ...s.otherEndpoints];
  for (const e of all) c.set(String(e.type ?? "Other"), (c.get(String(e.type ?? "Other")) ?? 0) + 1);
  return [...c.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count);
}
