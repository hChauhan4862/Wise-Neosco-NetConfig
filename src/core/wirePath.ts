/**
 * Cable crossings, solved once for every drawing mode.
 *
 * The layout is made of orthogonal cable segments (M/H/V). Two cables of different
 * colours may have to cross (a network graph is not always planar). Instead of letting
 * the cable drawn last paint over the other one, the upper cable gets a small gap
 * ("bridge") at the crossing, so both colours stay visible. This is applied to the
 * rendered paths and to PNG/PDF/SVG export, whatever the device style or spacing.
 */

export interface WirePoint {
  x: number;
  y: number;
}

export interface WireSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  horizontal: boolean;
}

export interface BridgeEdge {
  id: string;
  /** SVG path made of M, H and V commands (the diagram's cable paths). */
  d: string;
  /** Colour group: a core switch id, or null for core-to-core links. */
  root: string | null;
  a: string;
  b: string;
}

/** Parse the diagram's M/H/V path into straight segments. */
export function wireSegments(d: string): WireSegment[] {
  const tokens = d.match(/[MHV][^MHV]*/gi) ?? [];
  let x = 0;
  let y = 0;
  const out: WireSegment[] = [];
  for (const token of tokens) {
    const cmd = token[0].toUpperCase();
    const nums = token
      .slice(1)
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (cmd === "M" && nums.length >= 2) {
      x = nums[0];
      y = nums[1];
    } else if (cmd === "H" && nums.length) {
      const nx = nums[0];
      if (nx !== x) out.push({ x1: x, y1: y, x2: nx, y2: y, horizontal: true });
      x = nx;
    } else if (cmd === "V" && nums.length) {
      const ny = nums[0];
      if (ny !== y) out.push({ x1: x, y1: y, x2: x, y2: ny, horizontal: false });
      y = ny;
    }
  }
  return out;
}

/** The point where a horizontal and a vertical segment cross, or null. */
export function segmentCrossing(a: WireSegment, b: WireSegment): WirePoint | null {
  if (a.horizontal === b.horizontal) return null;
  const h = a.horizontal ? a : b;
  const v = a.horizontal ? b : a;
  const x = v.x1;
  const y = h.y1;
  if (x < Math.min(h.x1, h.x2) || x > Math.max(h.x1, h.x2)) return null;
  if (y < Math.min(v.y1, v.y2) || y > Math.max(v.y1, v.y2)) return null;
  return { x, y };
}

const n = (v: number) => {
  const r = Math.round(v * 100) / 100;
  return Number.isFinite(r) ? String(r) : "0";
};

/** The same path with an opening around every crossing point on it. */
export function bridgedPath(d: string, gaps: WirePoint[], radius = 3): string {
  if (!gaps.length) return d;
  const out: string[] = [];
  for (const s of wireSegments(d)) {
    const base = s.horizontal ? s.y1 : s.x1;
    const lo = Math.min(s.horizontal ? s.x1 : s.y1, s.horizontal ? s.x2 : s.y2);
    const hi = Math.max(s.horizontal ? s.x1 : s.y1, s.horizontal ? s.x2 : s.y2);
    const cuts = gaps
      .filter((g) => (s.horizontal ? Math.abs(g.y - base) < 0.5 && g.x >= lo && g.x <= hi : Math.abs(g.x - base) < 0.5 && g.y >= lo && g.y <= hi))
      .map((g) => (s.horizontal ? g.x : g.y))
      .sort((a, b) => a - b);
    if (!cuts.length) {
      out.push(s.horizontal ? `M${n(lo)} ${n(base)} H${n(hi)}` : `M${n(base)} ${n(lo)} V${n(hi)}`);
      continue;
    }
    let pos = lo;
    for (const c of cuts) {
      const a = Math.max(lo, c - radius);
      const b = Math.min(hi, c + radius);
      if (b <= pos) continue;
      if (a > pos) out.push(s.horizontal ? `M${n(pos)} ${n(base)} H${n(a)}` : `M${n(base)} ${n(pos)} V${n(a)}`);
      pos = Math.max(pos, b);
    }
    if (pos < hi) out.push(s.horizontal ? `M${n(pos)} ${n(base)} H${n(hi)}` : `M${n(base)} ${n(pos)} V${n(hi)}`);
  }
  return out.join(" ");
}

/**
 * For every pair of different-coloured cables that cross, add a gap to the one drawn
 * on top (`order`, higher = on top). Same-colour cables and cables sharing a device
 * are left alone: a crossing there is not a colour conflict.
 */
export function bridgedPaths(edges: BridgeEdge[], order: ReadonlyMap<string, number>, radius = 3): Map<string, string> {
  const segments = new Map(edges.map((e) => [e.id, wireSegments(e.d)]));
  const gaps = new Map<string, WirePoint[]>();
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i];
      const b = edges[j];
      if (a.root === b.root) continue;
      if (a.a === b.a || a.a === b.b || a.b === b.a || a.b === b.b) continue;
      const top = (order.get(a.id) ?? 0) > (order.get(b.id) ?? 0) ? a : b;
      for (const sa of segments.get(a.id) ?? [])
        for (const sb of segments.get(b.id) ?? []) {
          const p = segmentCrossing(sa, sb);
          if (p) gaps.set(top.id, [...(gaps.get(top.id) ?? []), p]);
        }
    }
  }
  return new Map(edges.map((e) => [e.id, bridgedPath(e.d, gaps.get(e.id) ?? [], radius)]));
}
