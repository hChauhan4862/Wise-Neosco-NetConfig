import { shortIf } from "./config/model";
import { catalogModel, parseLayout } from "./catalog";
import { blankRow, TABLE, normKey, type DiagramPositions, type Row, type Tables } from "./schema";
import { NODE_H, NODE_W, layoutTopology, type Layout, type LNode } from "./topoLayout";
import { portOrder, type GraphLink } from "./tree";
import { parseVlanList } from "./net";
import { faceOf, type Face } from "./hardware";

export const endpointId = (name: unknown) => "endpoint:" + normKey(name);
export const same = (a: unknown, b: unknown) => normKey(a) === normKey(b);

const portKey = (port: unknown) => shortIf(String(port ?? "")) ?? normKey(port);
export const samePort = (a: unknown, b: unknown) => portKey(a) === portKey(b);

export function devicePorts(t: Tables, name: unknown) {
  const sw = t.switches.find((s) => same(s.name, name));
  const model = t.models.find((m) => same(m.model, sw?.model)) ?? catalogModel(sw?.model);
  const ports = new Map<string, { name: string; capability: string }>();
  for (const spec of String(model?.ports ?? "").split(";")) {
    const groups = parseLayout(spec);
    const stem = /^\s*([a-z]+)\s*((?:\d+\/)*)/i.exec(spec);
    if (!Array.isArray(groups) || !stem) continue;
    for (const g of groups) {
      if (!Number.isSafeInteger(g.last) || g.last - g.first > 1024) continue;
      for (let i = g.first; i <= g.last; i++) {
        const port = stem[1] + stem[2] + i;
        ports.set(portKey(port), {
          name: port,
          capability: [g.sfp && "SFP", g.poe && "PoE capable"].filter(Boolean).join(" · "),
        });
      }
    }
  }
  for (const r of [...t.ports, ...t.endpoints]) {
    if (!same(r.switch, name) || !r.port) continue;
    const key = portKey(r.port);
    const existing = ports.get(key);
    if (!existing || (!("name" in r) && existing.name !== r.port))
      ports.set(key, { name: String(r.port), capability: existing?.capability ?? "" });
  }
  return [...ports.values()].sort((a, b) => portOrder(a.name, b.name));
}

/**
 * How devices are drawn:
 *   compact   icon and name
 *   detailed  name, model, IP, VLAN
 *   panel     switches as their front panel (end devices compact)
 *   full      front panel with the details beside it (end devices detailed)
 */
export type DeviceStyle = "compact" | "detailed" | "panel" | "full";
/** Room between devices and between parallel cables. */
export type WireSpacing = "tight" | "normal" | "wide";

export interface DiagramOptions {
  device?: DeviceStyle;
  spacing?: WireSpacing;
  /** Leave endpoints out; each switch then shows how many it has. */
  hideEndpoints?: boolean;
  /** Only these devices (filters, "parents and children" view). */
  only?: Set<string> | null;
  /** Show the locations from the Locations sheet even when nothing is placed there yet. */
  emptyAreas?: boolean;
}

export const hasPanel = (d: DeviceStyle | undefined) => d === "panel" || d === "full";

// ------------------------------------------------------------ front panel

/** One port drawn on a switch's front panel (coordinates inside the device box). */
export interface PanelPort {
  name: string;
  /** Number printed beside the port (the last number of its name). */
  label: string;
  x: number;
  y: number;
  sfp: boolean;
  poe: boolean;
  /** Bottom row: wires leave downwards. */
  bottom: boolean;
  /** From the port row: access VLAN (or native VLAN of a trunk), trunk, shut down. */
  vlan: number | null;
  trunk: boolean;
  shut: boolean;
}

export interface Panel {
  w: number;
  h: number;
  ports: PanelPort[];
  face: Face;
  /** Left edge of the metal chassis (after the details column in the "full" style). */
  chassisX: number;
  /** Console / management ports at the right end (not cabled in the plan). */
  service: { kind: "con" | "usbc" | "mgmt"; x: number; y: number }[];
  /** Copper port groups, for the PoE strip above them. */
  blocks: { x: number; w: number; poe: boolean; sfp: boolean }[];
}

export const PORT_W = 14;
export const PORT_H = 11;
const PORT_GAP = 3;
const BLOCK_GAP = 11;
export const EAR_W = 9;
/** Label area on the chassis: name, model, family, LEDs. */
export const LABEL_W = 104;
/** Details column of the "full" style. */
export const DETAILS_W = 156;
/** Top of the upper port row inside the chassis (room for numbers and LEDs above it). */
export const PORT_TOP = 13;

/**
 * A switch's front panel from its model: copper ports in groups of two rows (odd on top,
 * even below, like the hardware), then the SFP cages, then console / management.
 * Null when the model has no port layout.
 */
export function panelOf(t: Tables, name: unknown, details = false): Panel | null {
  const all = devicePorts(t, name);
  if (!all.length) return null;
  const sw = t.switches.find((s) => same(s.name, name));
  const face = faceOf(sw?.model);
  const isSfp = (c: string) => c.includes("SFP");
  const copper = all.filter((p) => !isSfp(p.capability));
  const sfp = all.filter((p) => isSfp(p.capability));
  const chassisX = details ? DETAILS_W : 0;
  const ports: PanelPort[] = [];
  const blocks: Panel["blocks"] = [];
  let x = chassisX + EAR_W + LABEL_W;
  const groups: { list: typeof all; sfp: boolean }[] = [];
  // Large switches group their copper ports (12 per group on most Cisco models).
  const size = copper.length > 16 ? face.block : copper.length;
  for (let i = 0; i < copper.length; i += size) groups.push({ list: copper.slice(i, i + size), sfp: false });
  if (sfp.length) groups.push({ list: sfp, sfp: true });
  for (const g of groups) {
    const cols = Math.ceil(g.list.length / 2);
    g.list.forEach((p, i) => {
      const bottom = i % 2 === 1;
      const row = t.ports.find((r) => same(r.switch, name) && samePort(r.port, p.name));
      const mode = String(row?.mode ?? "").toLowerCase();
      ports.push({
        vlan: Number(mode === "trunk" ? row?.nativeVlan : row?.accessVlan) || Number(t.endpoints.find((e) => same(e.switch, name) && samePort(e.port, p.name))?.vlan) || null,
        trunk: mode === "trunk",
        shut: mode === "shutdown",
        name: p.name,
        label: /(\d+)\s*$/.exec(p.name)?.[1] ?? "",
        x: x + Math.floor(i / 2) * (PORT_W + PORT_GAP),
        y: PORT_TOP + (bottom ? PORT_H + PORT_GAP : 0),
        sfp: g.sfp,
        poe: p.capability.includes("PoE"),
        bottom,
      });
    });
    const w = cols * (PORT_W + PORT_GAP) - PORT_GAP;
    blocks.push({ x, w, poe: g.list.some((p) => p.capability.includes("PoE")), sfp: g.sfp });
    x += w + BLOCK_GAP;
  }
  const service: Panel["service"] = [];
  if (face.console !== "none" || face.mgmt) {
    if (face.console !== "none") service.push({ kind: face.console === "usbc" ? "usbc" : "con", x, y: PORT_TOP });
    if (face.mgmt) service.push({ kind: "mgmt", x, y: PORT_TOP + PORT_H + PORT_GAP });
    x += PORT_W + BLOCK_GAP;
  }
  const h = PORT_TOP + 2 * PORT_H + PORT_GAP + 13;
  return { w: x - BLOCK_GAP + 8 + EAR_W, h, ports, face, chassisX, service, blocks };
}

// ------------------------------------------------------------ layout

const SIZE: Record<DeviceStyle, { sw: [number, number]; ep: [number, number] }> = {
  compact: { sw: [150, 26], ep: [140, 24] },
  detailed: { sw: [176, 46], ep: [176, 46] },
  panel: { sw: [176, 46], ep: [140, 24] },
  full: { sw: [176, 46], ep: [176, 46] },
};
const GAPS: Record<WireSpacing, { col: number; row: number; card: number; band: number; inset: number; lane: number; lanes: number }> = {
  tight: { col: 34, row: 22, card: 40, band: 40, inset: 30, lane: 3, lanes: 7 },
  normal: { col: 60, row: 34, card: 70, band: 66, inset: 34, lane: 4, lanes: 8 },
  wide: { col: 120, row: 76, card: 130, band: 130, inset: 48, lane: 8, lanes: 10 },
};

export function diagramLayout(t: Tables, positions: DiagramPositions = {}, location = "", opts: DiagramOptions = {}): Layout {
  const style = opts.device ?? "detailed";
  const gap = { ...GAPS[opts.spacing ?? "normal"] };
  const panels = hasPanel(style);
  // Front-panel wires leave above and below each panel: keep room for them between rows.
  if (panels) gap.row = Math.max(gap.row, 22 + gap.lanes * gap.lane);
  // Room between the area title and the first row: cables run above the devices, never across the title.
  gap.inset = Math.max(gap.inset, (panels ? 40 + 2 * gap.lanes * gap.lane : 34 + gap.lanes * gap.lane));
  const nodes: LNode[] = [],
    cards: Layout["cards"] = [],
    edges: Layout["edges"] = [];
  // Follow the switch hierarchy and ring order already used by the inventory backbone.
  const backbone = layoutTopology(t, { aspect: 1.6 });
  const models = new Map(t.models.map((model) => [normKey(model.model), model]));
  const switches = new Map(backbone.nodes.map((n) => [n.id, n]));
  const keep = (id: string) => !opts.only || opts.only.has(id);
  const groups = new Map<string, { name: string; rows: { row: Row; endpoint: boolean }[] }>();
  if (opts.emptyAreas && !opts.only)
    for (const l of t.locations) {
      const name = String(l.name ?? "");
      if (name && (!location || same(name, location))) groups.set(normKey(name), { name, rows: [] });
    }
  const endpointCount = new Map<string, number>();
  for (const [endpoint, rows] of [
    [false, backbone.nodes.map((n) => n.sw)],
    [true, t.endpoints],
  ] as const) {
    for (const row of rows) {
      if (endpoint && opts.hideEndpoints) {
        const k = normKey(row.switch);
        if (k) endpointCount.set(k, (endpointCount.get(k) ?? 0) + 1);
        continue;
      }
      if (!keep(endpoint ? endpointId(row.name) : normKey(row.name))) continue;
      const name = String(row.location || "(no location)");
      if (location && !same(name, location)) continue;
      const key = normKey(name);
      if (!groups.has(key)) groups.set(key, { name, rows: [] });
      groups.get(key)!.rows.push({ row, endpoint });
    }
  }
  const cols = Math.max(1, Math.ceil(Math.sqrt(groups.size)));
  for (const { name, rows } of groups.values()) {
    const card = { name, x: 0, y: 0, w: 260, h: 110, core: false };
    // A grid inside the card: each column as wide as its widest device, each row as tall as its tallest.
    const across = Math.max(1, Math.ceil(Math.sqrt(rows.length / 2)));
    const sized = rows.map(({ row, endpoint }) => {
      const panel = !endpoint && panels ? panelOf(t, row.name, style === "full") : null;
      const [w, h] = panel ? [panel.w, panel.h] : endpoint ? SIZE[style].ep : SIZE[style].sw;
      return { row, endpoint, panel, w, h };
    });
    const colW: number[] = [];
    const rowH: number[] = [];
    sized.forEach((d, i) => {
      colW[i % across] = Math.max(colW[i % across] ?? 0, d.w);
      rowH[Math.floor(i / across)] = Math.max(rowH[Math.floor(i / across)] ?? 0, d.h);
    });
    const at = (list: number[], n: number, g: number) => list.slice(0, n).reduce((a, v) => a + v + g, gap.inset);
    for (const [i, { row, endpoint, panel, w, h }] of sized.entries()) {
      const id = endpoint ? endpointId(row.name) : normKey(row.name);
      const pos = positions[id];
      const dx = Math.max(gap.inset, pos?.x ?? at(colW, i % across, gap.col));
      const dy = Math.max(gap.inset, pos?.y ?? at(rowH, Math.floor(i / across), gap.row));
      const parent = switches.get(endpoint ? normKey(row.switch) : id);
      const core = !endpoint && Boolean(parent?.core);
      const modelKind = models.get(normKey(row.model))?.kind;
      const kind = String((endpoint && row.type && row.type !== "Other" ? row.type : modelKind) || row.type || (endpoint ? "Other" : "Switch"));
      const hidden = endpointCount.get(id);
      nodes.push({
        id,
        kind,
        sw: row,
        x: dx,
        y: dy,
        w,
        h,
        ports: panel?.ports,
        panel: panel ?? undefined,
        card: cards.length,
        core,
        root: parent?.core ? parent.id : (parent?.root ?? null),
        summary: hidden ? [{ type: "endpoint", count: hidden }] : [],
      });
      card.core ||= core;
      card.w = Math.max(card.w, dx + w + gap.inset);
      card.h = Math.max(card.h, dy + h + gap.inset - 8);
    }
    cards.push(card);
  }
  // Align column gutters across rows. Cross-location cables can then follow a
  // continuous vertical channel, even when neighbouring locations differ in size.
  const bands: number[][] = [];
  let band: number[] = [];
  for (let i = 0; i < cards.length; i++) {
    if (cards[i].core) {
      if (band.length) bands.push(band);
      bands.push([i]);
      band = [];
    } else {
      band.push(i);
      if (band.length === cols) {
        bands.push(band);
        band = [];
      }
    }
  }
  if (band.length) bands.push(band);
  const widths = Array<number>(cols).fill(0);
  for (const indices of bands)
    indices.forEach((idx, col) => {
      widths[col] = Math.max(widths[col], cards[idx].w);
    });
  let height = 24,
    width = 0;
  const gutters: number[] = [];
  for (const indices of bands) {
    let x = 0;
    for (const [col, idx] of indices.entries()) {
      const card = cards[idx];
      card.x = x;
      card.y = height;
      gutters[idx] = x + widths[col];
      width = Math.max(width, x + card.w);
      x += widths[col] + gap.card;
    }
    height += indices.reduce((h, i) => Math.max(h, cards[i].h), 0) + gap.band;
  }
  for (const n of nodes) {
    n.x += cards[n.card].x;
    n.y += cards[n.card].y;
  }
  height = Math.max(0, height - gap.band);
  const index = new Map(nodes.map((n) => [n.id, n]));
  /** Where a wire meets a device: a port on the front panel, else the left / right side. */
  const portAt = (n: LNode, port: string | null) => (n.ports && port ? n.ports.find((p) => samePort(p.name, port)) : undefined);
  function wire(link: GraphLink, a: string, b: string) {
    const from = index.get(a),
      to = index.get(b);
    if (!from || !to) return;
    const lane = edges.length % gap.lanes;
    const L = gap.lane;
    const fw = from.w ?? NODE_W;
    const side = style === "compact" ? 0 : lane;
    const fh = from.h ?? NODE_H,
      th = to.h ?? NODE_H;
    const ax = from.x + fw,
      ay = from.y + Math.max(5, Math.min(fh / 2 + (side - gap.lanes / 2) * Math.max(5, L + 2), fh - 5)),
      bx = to.x,
      by = to.y + Math.max(5, Math.min(th / 2 + (side - gap.lanes / 2) * Math.max(5, L + 2), th - 5));
    const gx = ax + 8 + lane * L,
      hx = bx - 8 - lane * L;
    const bus = (from.card === to.card ? Math.min(from.y, to.y) : Math.min(cards[from.card].y, cards[to.card].y)) - 8 - lane * L;
    const between = from.card === to.card || cards[from.card].y === cards[to.card].y;
    const byway = between ? bus : cards[to.card].y - 8 - lane * L;
    const gutter = gutters[from.card] + 6 + lane * L;
    if (!between) width = Math.max(width, gutter);
    // A front-panel port: up (top row) or down (bottom row) out of the panel, then into the gap beside it.
    const pa = portAt(from, link.aPort);
    const pb = portAt(to, link.bPort);
    const stubA = pa && (pa.bottom ? from.y + fh + 6 + lane * L : from.y - 6 - lane * L);
    const stubB = pb && (pb.bottom ? to.y + th + 6 + lane * L : to.y - 6 - lane * L);
    const pax = pa ? from.x + pa.x + PORT_W / 2 : 0;
    const pbx = pb ? to.x + pb.x + PORT_W / 2 : 0;
    const start = pa ? `M${pax} ${from.y + pa.y + (pa.bottom ? PORT_H : 0)} V${stubA} H${gx}` : `M${ax} ${ay} H${gx}`;
    const end = pb ? `H${hx} V${stubB} H${pbx} V${to.y + pb.y + (pb.bottom ? PORT_H : 0)}` : `H${hx} V${by} H${bx}`;
    const middle = between ? `V${bus}` : `V${Math.min(from.y, stubA ?? from.y) - 7 - lane * L} H${gutter} V${byway}`;
    edges.push({
      id: JSON.stringify([a, link.aPort, b, link.bPort]),
      link,
      a,
      b,
      d: `${start} ${middle} ${end}`,
      root: from.root ?? to.root,
      fiber: /fiber|fibre|sfp|optic/i.test(link.notes) || Boolean(pa?.sfp && (!pb || pb.sfp)),
      la: pa ? { x: pax + 3, y: (stubA ?? 0) - 2, text: link.aPort } : { x: ax + 2, y: ay - 3, text: link.aPort },
      lb: pb ? { x: pbx - 3, y: (stubB ?? 0) - 2, text: link.bPort ?? "" } : { x: bx - 2, y: by - 3, text: link.bPort ?? "" },
    });
  }
  for (const { link } of backbone.edges) wire(link, normKey(link.a), normKey(link.b));
  for (const e of t.endpoints)
    if (e.switch && e.port)
      wire(
        { a: String(e.switch), aPort: String(e.port), b: String(e.name), bPort: null, trunk: false, notes: "" },
        normKey(e.switch),
        endpointId(e.name),
      );
  const roots = nodes.filter((n) => n.core).map((n) => n.id);
  return { nodes, cards, edges, roots, width: Math.max(width, roots.length * 150 + 230), height };
}

/**
 * The devices in a direct line with `id`: everything between it and the core switches
 * (parents, grandparents…) and everything below it (children, grandchildren…), found by
 * walking the cables. Devices beside it (same distance from the core) are left out.
 */
export function lineOf(t: Tables, id: string): Set<string> {
  const full = diagramLayout(t);
  const next = new Map<string, Set<string>>(full.nodes.map((n) => [n.id, new Set()]));
  for (const e of full.edges) {
    next.get(e.a)?.add(e.b);
    next.get(e.b)?.add(e.a);
  }
  // Distance from the nearest core switch (or from the device itself in a part without one).
  const depth = new Map<string, number>();
  const spread = (starts: string[]) => {
    const queue = [...starts];
    for (const s of starts) depth.set(s, 0);
    for (const k of queue)
      for (const n of next.get(k) ?? [])
        if (!depth.has(n)) {
          depth.set(n, depth.get(k)! + 1);
          queue.push(n);
        }
  };
  spread(full.roots);
  if (!depth.has(id)) spread([id]);
  const out = new Set([id]);
  for (const dir of [-1, 1]) {
    const queue = [id];
    for (const k of queue)
      for (const n of next.get(k) ?? [])
        if (!out.has(n) && depth.has(n) && Math.sign(depth.get(n)! - depth.get(k)!) === dir) {
          out.add(n);
          queue.push(n);
        }
  }
  return out;
}

/**
 * Devices that carry `vlan`: endpoints in it, switches managed in it or with a port in it
 * (access, native, or allowed on a trunk; a trunk without a list allows every VLAN).
 */
export function vlanMembers(t: Tables, vlan: number): Set<string> {
  const out = new Set<string>();
  for (const e of t.endpoints) if (Number(e.vlan) === vlan) out.add(endpointId(e.name));
  for (const sw of t.switches) if (Number(sw.mgmtVlan) === vlan) out.add(normKey(sw.name));
  for (const p of t.ports) {
    const allowed = p.mode === "trunk" ? (p.allowedVlans ? parseVlanList(String(p.allowedVlans)) : null) : [];
    if (Number(p.accessVlan) === vlan || Number(p.nativeVlan) === vlan || allowed === null || (Array.isArray(allowed) && allowed.includes(vlan)))
      out.add(normKey(p.switch));
  }
  return out;
}

/**
 * Remove a device from the inventory. A switch takes its port rows with it; cables that
 * pointed to it are unplugged at the other end, and its endpoints stay, unplugged.
 */
export function removeDevice(t: Tables, row: Row, endpoint: boolean): Tables {
  if (endpoint) return { ...t, endpoints: t.endpoints.filter((e) => e !== row) };
  const name = row.name;
  return {
    ...t,
    switches: t.switches.filter((s) => s !== row),
    ports: t.ports.filter((p) => !same(p.switch, name)).map((p) => (same(p.peerSwitch, name) ? { ...p, peerSwitch: null, peerPort: null } : p)),
    endpoints: t.endpoints.map((e) => (same(e.switch, name) ? { ...e, switch: null, port: null } : e)),
  };
}

// Change only cabling fields. Existing VLAN, PoE and port-channel settings survive a move.
export function changeCable(t: Tables, device: Row, endpoint: boolean, port: string, target: string, targetPort: string): Tables {
  const at = (r: Row, sw: unknown, p: unknown) => same(r.switch, sw) && samePort(r.port, p);
  const pointsTo = (r: Row, sw: unknown, p: unknown) => same(r.peerSwitch, sw) && samePort(r.peerPort, p);
  if (
    target &&
    (!targetPort || !t.switches.some((s) => same(s.name, target)) || !devicePorts(t, target).some((p) => samePort(p.name, targetPort)))
  ) {
    throw new Error("Choose a port on the destination switch.");
  }
  let ports = t.ports;
  if (!endpoint) {
    if (!port || !devicePorts(t, device.name).some((p) => samePort(p.name, port))) throw new Error("Choose a source port.");
    if (target && same(device.name, target)) throw new Error("Choose another switch.");
    const source = ports.find((r) => at(r, device.name, port));
    if (target && t.endpoints.some((e) => at(e, device.name, port))) throw new Error("Move the endpoint on this source port first.");
    ports = ports.map((r) => {
      if (at(r, device.name, port) || (source && at(r, source.peerSwitch, source.peerPort) && pointsTo(r, device.name, port)))
        return { ...r, peerSwitch: null, peerPort: null };
      return r;
    });
    if (ports.some((r) => pointsTo(r, device.name, port)))
      throw new Error("A conflicting port points to this source. Resolve its peer in Inventory first.");
  }
  if (
    target &&
    (ports.some((r) => (at(r, target, targetPort) && r.peerSwitch) || pointsTo(r, target, targetPort)) ||
      t.endpoints.some((e) => e !== device && at(e, target, targetPort)))
  )
    throw new Error("The destination port is occupied.");
  if (endpoint)
    return {
      ...t,
      endpoints: t.endpoints.map((e) => (e === device ? { ...e, switch: target || null, port: target ? targetPort : null } : e)),
    };
  const attach = (sw: string, p: string, other: string, otherPort: string) => {
    const old = ports.find((r) => at(r, sw, p));
    if (old) ports = ports.map((r) => (r === old ? { ...r, peerSwitch: other, peerPort: otherPort } : r));
    else ports = [...ports, { ...blankRow(TABLE.ports), switch: sw, port: p, peerSwitch: other, peerPort: otherPort }];
  };
  if (target) {
    attach(String(device.name), port, target, targetPort);
    attach(target, targetPort, String(device.name), port);
  }
  return { ...t, ports };
}
