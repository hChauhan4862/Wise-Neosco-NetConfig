/**
 * Deterministic topology layout for switch networks.
 *
 *  ┌──────────── core location (band at the top) ────────────┐
 *  │  [CORE-A]   [CORE-B]   [CORE-C]   [other switches…]      │
 *  └──────────────────────────────────────────────────────────┘
 *        │ │ │   bus lanes (one lane per core, one colour each)
 *  ┌─ Location ─┐  ┌─ Location ─┐  ┌─ Location ─┐
 *  ││ [SW-1]    │  ││ [SW-4]    │  ││ [SW-7]    │   links enter from the
 *  ││ [SW-2]    │  ││ [SW-5]    │  ││ [SW-8]  ┐ │   left gutter; links inside
 *  └────────────┘  └────────────┘  └─────────┘ ┘   one location use the right side
 *
 * Pure geometry: the same layout draws the app view, the PNG and the Excel picture.
 */
import { buildTree, endpointSummary, switchLinks, type GraphLink } from "./tree";
import { normKey, type Row, type Tables } from "./schema";

export const NODE_W = 210;
export const NODE_H = 62;
const ROW_GAP = 14; // between switches in a card
const CARD_PAD = 14;
const CARD_HEAD = 30;
const CARD_GAP = 46;
const LANE = 7;

export interface LNode {
  id: string; // normKey(name)
  sw: Row;
  kind?: string;
  x: number;
  y: number;
  card: number;
  /** Size when not NODE_W × NODE_H (wiring and front-panel views). */
  w?: number;
  h?: number;
  /** Front panel ports (front-panel view). */
  ports?: import("./diagram").PanelPort[];
  /** The whole front panel (chassis, LEDs, console). */
  panel?: import("./diagram").Panel;
  /** Room taken round the box by its cables and the end devices hanging under it. */
  reach?: { top: number; bottom: number; left: number; right: number };
  /** An end device hanging under this switch: it moves with the switch. */
  anchor?: string;
  /** Core switch this switch hangs off (for the link colour), or null. */
  root: string | null;
  core: boolean;
  summary: { type: string; count: number }[];
}

export interface LCard {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  core: boolean;
}

export interface LEdge {
  id: string;
  link: GraphLink;
  a: string;
  b: string;
  /** SVG path. */
  d: string;
  /** Colour group (a core switch id) or null for core-to-core links. */
  root: string | null;
  fiber: boolean;
  /** Label anchor points near each end. */
  la: EdgeLabel;
  lb: EdgeLabel;
}

/** A port name on a cable. Vertical ones run up along the cable from (x, y) ("start") or end at it ("end"). */
export interface EdgeLabel {
  x: number;
  y: number;
  text: string;
  vertical?: boolean;
  anchor?: "start" | "end";
}

export interface Layout {
  nodes: LNode[];
  cards: LCard[];
  edges: LEdge[];
  width: number;
  height: number;
  /** Core switch ids in colour order. */
  roots: string[];
}

const FIBER = /\b(fib(er|re)|sfp\+?|lr|lx|lh|sx|zx|sm|mm|dac|optic(al)?)\b/i;
const ROLE_RANK: Record<string, number> = { "Core L3": 0, Distribution: 1, Access: 2, Field: 3, Other: 4 };

/**
 * opts.aspect: width / height of the space the drawing is shown in. The locations then wrap
 * into rows of equal columns so the drawing fills that shape (one row when not given).
 */
export function layoutTopology(t: Tables, opts: { location?: string; aspect?: number } = {}): Layout {
  const tree = buildTree(t).filter((l) => l.switches.length);
  const links = switchLinks(t);
  const roleOf = (s: Row) => ROLE_RANK[String(s.role ?? "Other")] ?? 4;

  // Cores: switches with role Core L3, else the most connected switch.
  const all = tree.flatMap((l) => l.switches.map((s) => s.sw));
  let cores = all.filter((s) => s.role === "Core L3").map((s) => normKey(s.name));
  if (!cores.length && all.length) {
    const deg = new Map<string, number>();
    for (const l of links) for (const k of [normKey(l.a), normKey(l.b)]) deg.set(k, (deg.get(k) ?? 0) + 1);
    const top = [...deg.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top) cores = [top[0]];
  }
  const coreSet = new Set(cores);

  // Each switch belongs to the nearest core (BFS that does not cross other cores).
  const adj = new Map<string, string[]>();
  for (const l of links) {
    const a = normKey(l.a);
    const b = normKey(l.b);
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  const root = new Map<string, string>();
  const depth = new Map<string, number>();
  let frontier = cores.map((c) => [c, c] as const);
  for (const c of cores) {
    root.set(c, c);
    depth.set(c, 0);
  }
  for (let d = 1; frontier.length; d++) {
    const next: (readonly [string, string])[] = [];
    for (const [n, r] of frontier)
      for (const m of adj.get(n) ?? []) {
        if (root.has(m) || coreSet.has(m)) continue;
        root.set(m, r);
        depth.set(m, d);
        next.push([m, r]);
      }
    frontier = next;
  }

  // Cards: the location holding the cores first (as a band), then the others.
  const locs = opts.location ? tree.filter((l) => l.name === opts.location) : tree;
  const coreLoc = locs.find((l) => l.switches.some((s) => coreSet.has(normKey(s.sw.name))));
  const ordered = coreLoc ? [coreLoc, ...locs.filter((l) => l !== coreLoc)] : locs;
  const linkedCores = cores.filter((c) => (adj.get(c) ?? []).length > 0);
  const lanes = Math.max(1, linkedCores.length);
  const gutter = 10 + lanes * 5;

  const nodes: LNode[] = [];
  const cards: LCard[] = [];
  let y = 0;
  let width = 0;

  const sortSw = (a: Row, b: Row) =>
    Number(!coreSet.has(normKey(a.name))) - Number(!coreSet.has(normKey(b.name))) ||
    roleOf(a) - roleOf(b) ||
    (depth.get(normKey(a.name)) ?? 99) - (depth.get(normKey(b.name)) ?? 99) ||
    String(a.name).localeCompare(String(b.name), undefined, { numeric: true });

  /** Stack order inside a location: follow chains/rings (01 → 02 → …), starting at the uplinked end. */
  const chainOrder = (sws: (typeof locs)[number]["switches"]) => {
    const ids = new Set(sws.map((s) => normKey(s.sw.name)));
    const inner = new Map<string, string[]>();
    for (const id of ids) inner.set(id, (adj.get(id) ?? []).filter((m) => ids.has(m)));
    const sorted = [...sws].sort((a, b) => sortSw(a.sw, b.sw));
    if (![...inner.values()].some((v) => v.length)) return sorted;
    const byId = new Map(sws.map((s) => [normKey(s.sw.name), s]));
    const out: typeof sws = [];
    const seen = new Set<string>();
    const name = (id: string) => String(byId.get(id)!.sw.name);
    for (const start of sorted) {
      let cur: string | undefined = normKey(start.sw.name);
      if (seen.has(cur)) continue;
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        out.push(byId.get(cur)!);
        cur = (inner.get(cur) ?? []).filter((m) => !seen.has(m)).sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }))[0];
      }
    }
    return out;
  };

  const place = (l: (typeof locs)[number], x: number, y0: number, horizontal: boolean): LCard => {
    const sws = horizontal ? [...l.switches].sort((a, b) => sortSw(a.sw, b.sw)) : chainOrder(l.switches);
    const card = cards.length;
    sws.forEach((s, i) => {
      const id = normKey(s.sw.name);
      nodes.push({
        id,
        sw: s.sw,
        x: horizontal ? x + CARD_PAD + i * (NODE_W + 24) : x + gutter,
        y: horizontal ? y0 + CARD_HEAD : y0 + CARD_HEAD + i * (NODE_H + ROW_GAP),
        card,
        root: root.get(id) ?? null,
        core: coreSet.has(id),
        summary: endpointSummary(s),
      });
    });
    const w = horizontal ? CARD_PAD * 2 + sws.length * NODE_W + (sws.length - 1) * 24 : gutter + NODE_W + CARD_PAD + 18;
    const h = horizontal ? CARD_HEAD + NODE_H + CARD_PAD : CARD_HEAD + sws.length * NODE_H + (sws.length - 1) * ROW_GAP + CARD_PAD;
    const c: LCard = { name: l.name, x, y: y0, w, h, core: horizontal };
    cards.push(c);
    return c;
  };

  let rest = ordered;
  if (coreLoc && !opts.location) {
    const c = place(coreLoc, 0, 0, true);
    width = c.w;
    y = c.h + 40 + lanes * LANE;
    rest = ordered.slice(1);
  }
  // The other locations under the band, in rows of equal columns. All these cards have the
  // same width, so the gaps between columns line up from row to row: links to a lower row run
  // down such a gap and never cross a card.
  const cardW = gutter + NODE_W + CARD_PAD + 18;
  const rowGap = 40 + lanes * LANE;
  const heightOf = (l: (typeof locs)[number]) => CARD_HEAD + l.switches.length * NODE_H + (l.switches.length - 1) * ROW_GAP + CARD_PAD;
  const gridH = (cols: number) => {
    let h = 0;
    for (let i = 0; i < rest.length; i += cols) h += Math.max(...rest.slice(i, i + cols).map(heightOf)) + (i ? rowGap : 0);
    return h;
  };
  let cols = rest.length;
  if (opts.aspect && rest.length > 1) {
    let best = Infinity;
    for (let c = 1; c <= rest.length; c++) {
      const w = Math.max(width, c * cardW + (c - 1) * CARD_GAP);
      const score = Math.abs(Math.log(w / (y + gridH(c)) / opts.aspect));
      if (score < best - 1e-9) {
        best = score;
        cols = c;
      }
    }
  }
  const firstRowY = y;
  const rowOf = new Map<number, number>();
  const grid: LCard[] = [];
  for (let i = 0; i < rest.length; i += cols) {
    let x = 0;
    let rowH = 0;
    if (i) y += rowGap;
    for (const l of rest.slice(i, i + cols)) {
      const c = place(l, x, y, false);
      rowOf.set(cards.length - 1, i / cols);
      grid.push(c);
      x += cardW + CARD_GAP;
      rowH = Math.max(rowH, c.h);
    }
    y += rowH;
  }
  const n0 = Math.min(cols, rest.length);
  const gridW = n0 ? n0 * cardW + (n0 - 1) * CARD_GAP : 0;
  width = Math.max(width, gridW);

  const shift = (c: LCard, dx: number) => {
    const idx = cards.indexOf(c);
    c.x += dx;
    for (const n of nodes) if (n.card === idx) n.x += dx;
  };
  for (const c of grid) shift(c, (width - gridW) / 2);
  if (coreLoc && !opts.location) shift(cards[0], (width - cards[0].w) / 2);

  // Edges.
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const roots = linkedCores.filter((c) => byId.has(c));
  const lane = (r: string | null) => Math.max(0, roots.indexOf(r ?? ""));
  const outCount = new Map<string, number>();
  const outIndex = new Map<string, number>();
  const edges: LEdge[] = [];
  const pending = links
    .map((lk, i) => ({ lk, i, a: byId.get(normKey(lk.a)), b: byId.get(normKey(lk.b)) }))
    .filter((e): e is { lk: GraphLink; i: number; a: LNode; b: LNode } => !!e.a && !!e.b);
  // Upper end = smaller y (core band first).
  for (const e of pending) {
    const [up] = e.a.y <= e.b.y ? [e.a, e.b] : [e.b, e.a];
    outCount.set(up.id, (outCount.get(up.id) ?? 0) + 1);
  }
  const sideCount = new Map<number, number>();
  for (const e of pending) {
    const [up, down] = e.a.y <= e.b.y ? [e.a, e.b] : [e.b, e.a];
    const upPort = up === e.a ? e.lk.aPort : (e.lk.bPort ?? "?");
    const downPort = down === e.a ? e.lk.aPort : (e.lk.bPort ?? "?");
    const r = up.core && down.core ? null : (down.root ?? up.root);
    const fiber = FIBER.test(e.lk.notes);
    let d: string;
    let la: LEdge["la"];
    let lb: LEdge["lb"];
    if (up.card === down.card && !cards[up.card].core) {
      // Inside one location (e.g. a ring): bracket on the right side.
      const k = sideCount.get(up.card) ?? 0;
      sideCount.set(up.card, k + 1);
      const xr = up.x + NODE_W + 6 + (k % 3) * 4;
      const y1 = up.y + NODE_H / 2 + 8;
      const y2 = down.y + NODE_H / 2 - 8;
      d = `M${up.x + NODE_W},${y1} H${xr} V${y2} H${down.x + NODE_W}`;
      la = { x: up.x + NODE_W - 4, y: y1 - 3, text: upPort };
      lb = { x: down.x + NODE_W - 4, y: y2 - 3, text: downPort };
    } else if (up.card === down.card) {
      // Two switches in the core band: arc underneath.
      const y0 = up.y + NODE_H;
      const ya = y0 + 12 + (sideCount.get(-1) ?? 0) * 5;
      sideCount.set(-1, (sideCount.get(-1) ?? 0) + 1);
      const x1 = up.x + NODE_W * 0.85;
      const x2 = down.x + NODE_W * 0.15;
      d = `M${x1},${y0} V${ya} H${x2} V${y0}`;
      la = { x: x1, y: y0 + 10, text: upPort };
      lb = { x: x2, y: y0 + 10, text: downPort };
    } else {
      // Down from the upper switch, along this core's bus lane, into the lower card's gutter.
      const i = outIndex.get(up.id) ?? 0;
      outIndex.set(up.id, i + 1);
      const n = outCount.get(up.id) ?? 1;
      const x1 = up.x + 12 + ((NODE_W - 24) * (i + 0.5)) / n;
      const card = cards[down.card];
      const busY = card.y - 14 - lane(r) * LANE;
      const gx = card.x + 6 + lane(r) * 5;
      const yIn = down.y + NODE_H / 2 + ((lane(r) % 3) - 1) * 6;
      if ((rowOf.get(down.card) ?? 0) > 0 && cards[up.card].core) {
        // A lower row: along the top bus to the gap left of the card, down the gap, into the card.
        const topBus = firstRowY - 14 - lane(r) * LANE;
        const chX = card.x - CARD_GAP / 2 - (lanes - 1) * 2.5 + lane(r) * 5;
        d = `M${x1},${up.y + NODE_H} V${topBus} H${chX} V${busY} H${gx} V${yIn} H${down.x}`;
      } else {
        // A bus above the upper switch itself (two cards in one row): leave from its top edge.
        const y1 = busY < up.y ? up.y : up.y + NODE_H;
        d = `M${x1},${y1} V${busY} H${gx} V${yIn} H${down.x}`;
      }
      // Vertical along its own line: links leaving one switch side by side never overlap.
      const fromTop = !d.startsWith(`M${x1},${up.y + NODE_H} `);
      la = { x: x1 + 3, y: fromTop ? up.y - 4 - 6 * upPort.length : up.y + NODE_H + 4, text: upPort, vertical: true };
      lb = { x: down.x - 2, y: yIn - 3, text: downPort };
    }
    edges.push({ id: `l${e.i}`, link: e.lk, a: up.id, b: down.id, d, root: r, fiber, la, lb });
  }
  return { nodes, cards, edges, width: Math.max(width, 300), height: Math.max(y, NODE_H + CARD_HEAD), roots };
}

/** One colour per core switch. */
export const ROOT_COLORS = ["#1e6fd9", "#2e9d4f", "#e07b00", "#8e44ad", "#c62828", "#00838f", "#6d4c41"];
export function rootColor(l: Layout, root: string | null): string {
  if (!root) return "#7a8794";
  const i = l.roots.indexOf(root);
  return ROOT_COLORS[(i < 0 ? 0 : i) % ROOT_COLORS.length];
}
