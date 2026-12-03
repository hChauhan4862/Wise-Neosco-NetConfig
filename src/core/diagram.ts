import { shortIf } from "./config/model";
import { catalogModel, parseLayout } from "./catalog";
import { blankRow, TABLE, normKey, type DiagramPositions, type Row, type Tables } from "./schema";
import { NODE_H, NODE_W, layoutTopology, type Layout, type LEdge, type LNode } from "./topoLayout";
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
/** col / row: between devices; card / band: between areas; lane: between parallel cables; ep: between stacked end devices. */
const GAPS: Record<WireSpacing, { col: number; row: number; card: number; band: number; inset: number; lane: number; lanes: number; ep: number }> = {
  tight: { col: 34, row: 22, card: 40, band: 40, inset: 30, lane: 4, lanes: 7, ep: 6 },
  normal: { col: 60, row: 40, card: 70, band: 66, inset: 34, lane: 6, lanes: 8, ep: 10 },
  wide: { col: 120, row: 76, card: 130, band: 130, inset: 48, lane: 9, lanes: 10, ep: 18 },
};
/** Port names run along the cable, rotated: this many pixels per character (9 px monospace). */
export const LABEL_CHAR = 5.6;
/** Indent of end devices hanging under a device card (room for the port name on the branch). */
const TREE_INDENT = 66;

/** Room a device takes around its box for its cables and the end devices hanging under it. */
interface Reach {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * Where a cable between two switches meets a front-panel port: `px` the port centre,
 * `mouth` the port edge, `stub` the level it turns at, `gx` the lane beside the device it
 * then runs along (all relative to the device's corner).
 */
interface PanelEnd {
  px: number;
  mouth: number;
  stub: number;
  gx: number;
  bottom: boolean;
}

export function diagramLayout(t: Tables, positions: DiagramPositions = {}, location = "", opts: DiagramOptions = {}): Layout {
  const style = opts.device ?? "detailed";
  const gap = { ...GAPS[opts.spacing ?? "normal"] };
  const panels = hasPanel(style);
  const L = gap.lane;
  // Room between the area title and the first row: cables run above the devices, never across the title.
  gap.inset = Math.max(gap.inset, 34 + gap.lanes * L);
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
  for (const [endpoint, rows] of [
    [false, backbone.nodes.map((n) => n.sw)],
    [true, t.endpoints],
  ] as const) {
    for (const row of rows) {
      if (!keep(endpoint ? endpointId(row.name) : normKey(row.name))) continue;
      const name = String(row.location || "(no location)");
      if (location && !same(name, location)) continue;
      const key = normKey(name);
      if (!groups.has(key)) groups.set(key, { name, rows: [] });
      groups.get(key)!.rows.push({ row, endpoint });
    }
  }

  // Front panels, and the ports on them that carry a cable to another switch.
  const panelBy = new Map<string, Panel | null>();
  const panelFor = (name: unknown) => {
    const k = normKey(name);
    if (!panelBy.has(k)) panelBy.set(k, panels ? panelOf(t, name, style === "full") : null);
    return panelBy.get(k) ?? null;
  };
  // End devices on a switch in the same area hang under it (front panel: only when the port is on the panel).
  const anchorOf = new Map<string, string>();
  const under = new Map<string, Row[]>();
  const onPanel = (sw: unknown, port: unknown) => (port ? panelFor(sw)?.ports.find((x) => samePort(x.name, port)) : undefined);
  for (const { rows } of groups.values()) {
    const here = new Set(rows.filter((r) => !r.endpoint).map((r) => normKey(r.row.name)));
    for (const { row, endpoint } of rows) {
      const sw = normKey(row.switch);
      if (!endpoint || !row.port || !here.has(sw) || (panels && !onPanel(row.switch, row.port))) continue;
      under.set(sw, [...(under.get(sw) ?? []), row]);
      anchorOf.set(endpointId(row.name), sw);
    }
  }
  // Ports whose cable leaves the block: to another switch, or to an end device elsewhere.
  const uplinks = new Map<string, PanelPort[]>();
  const leaving: [unknown, unknown][] = backbone.edges.flatMap(({ link }) => [
    [link.a, link.aPort],
    [link.b, link.bPort],
  ]);
  for (const { rows } of groups.values())
    for (const { row, endpoint } of rows) if (endpoint && row.switch && !anchorOf.has(endpointId(row.name))) leaving.push([row.switch, row.port]);
  for (const [sw, port] of leaving) {
    const p = onPanel(sw, port);
    if (p) uplinks.set(normKey(sw), [...(uplinks.get(normKey(sw)) ?? []), p]);
  }
  const ends = new Map<string, PanelEnd>();
  const endKey = (id: string, port: unknown) => id + "|" + portKey(port);
  /** Wires of the end devices hanging under a switch, drawn once everything is placed. */
  const hangs: { sw: string; ep: string; port: string; d: (sw: LNode, ep: LNode) => string; label: (sw: LNode, ep: LNode) => LEdge["la"] }[] = [];
  const labelRoom = (names: string[]) => Math.max(26, ...names.map((s) => s.length * LABEL_CHAR + 8));

  /**
   * A switch and the end devices on it in the same area, as one block.
   *
   * Front panel: the devices on the top row of ports stack under the left end, those on the
   * bottom row under the right end, both in port order. Each cable leaves its port straight
   * up or down (its port name written along it), turns at its own level and runs down a lane
   * beside the block. The levels and lanes are ordered so that no two of these cables cross.
   *
   * Device card: the end devices hang under it like a tree, in one or two columns.
   */
  function block(row: Row, eps: Row[], id: string) {
    const panel = panelFor(row.name);
    const [ew, eh] = SIZE[style].ep;
    const step = eh + gap.ep;
    const kids: { row: Row; x: number; y: number }[] = [];
    if (panel) {
      const at = (e: Row) => panel.ports.find((p) => samePort(p.name, e.port))!;
      const byX = (a: PanelPort, b: PanelPort) => a.x - b.x;
      const top = eps.filter((e) => !at(e).bottom).sort((a, b) => byX(at(a), at(b)));
      const bot = eps.filter((e) => at(e).bottom).sort((a, b) => byX(at(a), at(b)));
      const up = uplinks.get(id) ?? [];
      const itop = up.filter((p) => !p.bottom).sort(byX);
      const ibot = up.filter((p) => p.bottom).sort(byX);
      const [kt, kb, it, ib] = [top.length, bot.length, itop.length, ibot.length];
      const lbl = labelRoom([...eps.map((e) => String(e.port)), ...up.map((p) => p.name)]);
      const cw = Math.max(panel.w, (kt ? ew : 0) + (kb ? ew : 0) + (kt && kb ? 24 : 0));
      const lanes0 = cw + 10 + kb * L + 6;
      const levelUp = (i: number) => -(lbl + 6 + i * L);
      const levelDown = (i: number) => panel.h + lbl + 6 + i * L;
      // Cables to other switches: top row turns above the end-device cables and takes the inner
      // lanes on the right, bottom row turns first and takes the outer lanes.
      itop.forEach((p, i) => {
        const k = it - 1 - i;
        ends.set(endKey(id, p.name), { px: p.x + PORT_W / 2, mouth: p.y, stub: levelUp(kt + k), gx: lanes0 + k * L, bottom: false });
      });
      ibot.forEach((p, i) => {
        const k = ib - 1 - i;
        ends.set(endKey(id, p.name), { px: p.x + PORT_W / 2, mouth: p.y + PORT_H, stub: levelDown(k), gx: lanes0 + (it + k) * L, bottom: true });
      });
      const epTop = levelDown(ib + kb) + 12;
      top.forEach((e, r) => {
        kids.push({ row: e, x: 0, y: epTop + r * step });
        const p = at(e);
        hangs.push({
          sw: id,
          ep: endpointId(e.name),
          port: String(e.port),
          d: (s, n) => `M${s.x + p.x + PORT_W / 2} ${s.y + p.y} V${s.y + levelUp(r)} H${s.x - 10 - r * L} V${n.y + eh / 2} H${n.x}`,
          label: (s) => ({ x: s.x + p.x + PORT_W / 2 - 2.5, y: s.y - 3, text: String(e.port), vertical: true }),
        });
      });
      bot.forEach((e, r) => {
        kids.push({ row: e, x: cw - ew, y: epTop + r * step });
        const p = at(e);
        hangs.push({
          sw: id,
          ep: endpointId(e.name),
          port: String(e.port),
          d: (s, n) => `M${s.x + p.x + PORT_W / 2} ${s.y + p.y + PORT_H} V${s.y + levelDown(ib + kb - 1 - r)} H${s.x + cw + 10 + r * L} V${n.y + eh / 2} H${n.x + ew}`,
          label: (s) => ({ x: s.x + p.x + PORT_W / 2 - 2.5, y: s.y + panel.h + 3, text: String(e.port), vertical: true, anchor: "end" }),
        });
      });
      const rows = Math.max(kt, kb);
      const reach: Reach = {
        top: lbl + 6 + Math.max(0, kt + it - 1) * L + 6,
        left: kt ? 10 + kt * L : 0,
        right: lanes0 + (it + ib) * L - panel.w,
        bottom: rows ? epTop + rows * step - gap.ep - panel.h : lbl + 6 + ib * L,
      };
      return { panel, w: panel.w, h: panel.h, kids, reach };
    }
    const [w, h] = SIZE[style].sw;
    const cols = eps.length > 8 ? 2 : 1;
    const per = Math.ceil(eps.length / cols);
    const colX = (c: number) => c * (TREE_INDENT + ew + 14) + TREE_INDENT;
    eps.sort((a, b) => portOrder(String(a.port), String(b.port)));
    eps.forEach((e, i) => {
      const c = Math.floor(i / per),
        r = i % per;
      const y = h + 14 + r * step;
      kids.push({ row: e, x: colX(c), y });
      const spine = colX(c) - TREE_INDENT + 10;
      hangs.push({
        sw: id,
        ep: endpointId(e.name),
        port: String(e.port),
        d: (s, n) => (c ? `M${s.x + w - 12} ${s.y + h} V${s.y + h + 7} H${s.x + spine}` : `M${s.x + spine} ${s.y + h}`) + ` V${n.y + eh / 2} H${n.x}`,
        label: (s, n) => ({ x: s.x + spine + 5, y: n.y + eh / 2 - 3, text: String(e.port) }),
      });
    });
    const reach: Reach = {
      top: 0,
      left: 0,
      right: Math.max(0, (eps.length ? colX(cols - 1) + ew : 0) - w),
      bottom: eps.length ? 14 + per * step - gap.ep : 0,
    };
    return { panel: null, w, h, kids, reach };
  }

  const cols = Math.max(1, Math.ceil(Math.sqrt(groups.size)));
  for (const { name, rows } of groups.values()) {
    const card = { name, x: 0, y: 0, w: 260, h: 110, core: false };
    const items = rows
      .filter(({ row, endpoint }) => !endpoint || !anchorOf.has(endpointId(row.name)))
      .map(({ row, endpoint }) => {
        const id = endpoint ? endpointId(row.name) : normKey(row.name);
        if (endpoint) {
          const [w, h] = SIZE[style].ep;
          return { row, endpoint, id, w, h, panel: null, kids: [], reach: { top: 0, left: 0, right: 0, bottom: 0 } };
        }
        return { row, endpoint, id, ...block(row, under.get(id) ?? [], id) };
      });
    // A grid inside the card: each column as wide as its widest block, each row as tall as its tallest.
    // Switches with devices under them stand side by side.
    const hanging = items.filter((i) => i.kids.length).length;
    const across = Math.max(1, Math.min(items.length, Math.max(Math.ceil(Math.sqrt(items.length / 2)), Math.min(hanging, 4))));
    const colW: number[] = [];
    const rowH: number[] = [];
    items.forEach((d, i) => {
      const bw = d.reach.left + d.w + d.reach.right,
        bh = d.reach.top + d.h + d.reach.bottom;
      colW[i % across] = Math.max(colW[i % across] ?? 0, bw);
      rowH[Math.floor(i / across)] = Math.max(rowH[Math.floor(i / across)] ?? 0, bh);
    });
    const at = (list: number[], n: number, g: number) => list.slice(0, n).reduce((a, v) => a + v + g, gap.inset);
    const place = (row: Row, endpoint: boolean, id: string, x: number, y: number, w: number, h: number, panel: Panel | null) => {
      const parent = switches.get(endpoint ? normKey(row.switch) : id);
      const core = !endpoint && Boolean(parent?.core);
      const modelKind = models.get(normKey(row.model))?.kind;
      const kind = String((endpoint && row.type && row.type !== "Other" ? row.type : modelKind) || row.type || (endpoint ? "Other" : "Switch"));
      nodes.push({
        id,
        kind,
        sw: row,
        x,
        y,
        w,
        h,
        ports: panel?.ports,
        panel: panel ?? undefined,
        card: cards.length,
        core,
        root: parent?.core ? parent.id : (parent?.root ?? null),
        summary: [],
        anchor: endpoint ? anchorOf.get(id) : undefined,
      });
      card.core ||= core;
    };
    for (const [i, d] of items.entries()) {
      const pos = positions[d.id];
      // A saved position is where the device itself goes; its block reaches round it.
      const bx = Math.max(gap.inset, pos ? pos.x - d.reach.left : at(colW, i % across, gap.col));
      const by = Math.max(gap.inset, pos ? pos.y - d.reach.top : at(rowH, Math.floor(i / across), gap.row));
      const x = bx + d.reach.left,
        y = by + d.reach.top;
      place(d.row, d.endpoint, d.id, x, y, d.w, d.h, d.panel);
      if (d.kids.length) nodes[nodes.length - 1].reach = d.reach;
      const [ew, eh] = SIZE[style].ep;
      for (const k of d.kids) place(k.row, true, endpointId(k.row.name), x + k.x, y + k.y, ew, eh, null);
      card.w = Math.max(card.w, x + d.w + d.reach.right + gap.inset);
      card.h = Math.max(card.h, y + d.h + d.reach.bottom + gap.inset - 8);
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
  const reachTop = (n: LNode) => n.y - (n.reach?.top ?? 0);
  const isFiber = (notes: string, a?: PanelPort, b?: PanelPort) => /fiber|fibre|sfp|optic/i.test(notes) || Boolean(a?.sfp && (!b || b.sfp));

  const slots = new Map<string, number>();
  // One band of lanes per core switch: cables of different colours never share a lane.
  const rootOrder = backbone.roots;
  const laneCount = new Map<string, number>();
  const laneFor = (root: string | null) => {
    const per = Math.max(1, Math.floor(gap.lanes / (rootOrder.length + 1)));
    const at = root ? rootOrder.indexOf(root) : rootOrder.length;
    const idx = at < 0 ? rootOrder.length : at;
    const base = Math.min(gap.lanes - 1, idx * per);
    const n = laneCount.get(root ?? "") ?? 0;
    laneCount.set(root ?? "", n + 1);
    return Math.min(gap.lanes - 1, base + (n % per));
  };
  function wire(link: GraphLink, a: string, b: string) {
    const from = index.get(a),
      to = index.get(b);
    if (!from || !to) return;
    const lane = laneFor(from.root ?? to.root);
    const fw = from.w ?? NODE_W;
    const fh = from.h ?? NODE_H,
      th = to.h ?? NODE_H;
    // Each cable on the side of a card gets its own slot, 12 px apart: their port names never overlap.
    const slot = (key: string, h: number) => {
      const k = slots.get(key) ?? 0;
      slots.set(key, k + 1);
      const n = Math.max(1, Math.floor((h - 6) / 12));
      return n === 1 ? h / 2 : 9 + (k % n) * 12;
    };
    const ax = from.x + fw,
      ay = from.y + slot(a + ">", fh),
      bx = to.x,
      by = to.y + slot(b + "<", th);
    const A = ends.get(endKey(a, link.aPort));
    const B = link.bPort ? ends.get(endKey(b, link.bPort)) : undefined;
    const gx = A ? from.x + A.gx : ax + 8 + lane * L,
      hx = B ? to.x + B.gx : bx - 8 - lane * L;
    const bus = (from.card === to.card ? Math.min(reachTop(from), reachTop(to)) : Math.min(cards[from.card].y, cards[to.card].y)) - 8 - lane * L;
    const between = from.card === to.card || cards[from.card].y === cards[to.card].y;
    const byway = between ? bus : cards[to.card].y - 8 - lane * L;
    const gutter = gutters[from.card] + 6 + lane * L;
    if (!between) width = Math.max(width, gutter);
    const start = A ? `M${from.x + A.px} ${from.y + A.mouth} V${from.y + A.stub} H${gx}` : `M${ax} ${ay} H${gx}`;
    const end = B ? `H${hx} V${to.y + B.stub} H${to.x + B.px} V${to.y + B.mouth}` : `H${hx} V${by} H${bx}`;
    const middle = between ? `V${bus}` : `V${reachTop(from) - 7 - lane * L} H${gutter} V${byway}`;
    const pa = A && from.ports?.find((p) => samePort(p.name, link.aPort));
    const pb = B && to.ports?.find((p) => samePort(p.name, link.bPort));
    const at = (n: LNode, e: PanelEnd, text: string): LEdge["la"] => ({ x: n.x + e.px - 2.5, y: e.bottom ? n.y + (n.h ?? 0) + 3 : n.y - 3, text, vertical: true, anchor: e.bottom ? "end" : "start" });
    edges.push({
      id: JSON.stringify([a, link.aPort, b, link.bPort]),
      link,
      a,
      b,
      d: `${start} ${middle} ${end}`,
      root: from.root ?? to.root,
      fiber: isFiber(link.notes, pa, pb),
      la: A ? at(from, A, link.aPort) : { x: ax + 2, y: ay - 3, text: link.aPort },
      lb: B ? at(to, B, link.bPort ?? "") : { x: bx - 2, y: by - 3, text: link.bPort ?? "" },
    });
  }
  for (const { link } of backbone.edges) wire(link, normKey(link.a), normKey(link.b));
  const hung = new Map(hangs.map((h) => [h.ep, h]));
  for (const e of t.endpoints) {
    if (!e.switch || !e.port) continue;
    const h = hung.get(endpointId(e.name));
    const s = h && index.get(h.sw),
      n = h && index.get(h.ep);
    if (h && s && n) {
      const p = s.ports?.find((x) => samePort(x.name, h.port));
      edges.push({
        id: JSON.stringify([h.sw, h.port, h.ep, null]),
        link: { a: String(e.switch), aPort: String(e.port), b: String(e.name), bPort: null, trunk: false, notes: "" },
        a: h.sw,
        b: h.ep,
        d: h.d(s, n),
        root: s.root,
        fiber: isFiber("", p),
        la: h.label(s, n),
        lb: { x: n.x, y: n.y, text: "" },
      });
    } else
      wire(
        { a: String(e.switch), aPort: String(e.port), b: String(e.name), bPort: null, trunk: false, notes: "" },
        normKey(e.switch),
        endpointId(e.name),
      );
  }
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
