/**
 * Layout of the History tree, newest first, like a branch graph.
 *
 * The main line runs from the current version down to the oldest. Versions that are not on
 * it (undone steps, or a branch left by editing after an undo) are drawn as a side line
 * right above the version they grew from, one lane further right, and join it there.
 */

export interface GraphNode {
  key: string;
  parent: string | null;
}

export interface GraphRow<T extends GraphNode> {
  node: T;
  lane: number;
  /** Lanes with a line passing straight through this row (not this row's own dot). */
  through: number[];
  /** A line comes in from above into this row's dot, from each of these lanes. */
  from: number[];
  /** A line leaves this row's dot downwards (towards its parent). */
  down: boolean;
}

export function historyGraph<T extends GraphNode>(nodes: T[], head: string | null | undefined): GraphRow<T>[] {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const parentOf = (n: T) => (n.parent && byKey.has(n.parent) ? n.parent : null);
  const children = new Map<string | null, T[]>();
  for (const n of nodes) {
    const p = parentOf(n);
    const list = children.get(p) ?? [];
    list.push(n);
    children.set(p, list);
  }
  // Newest first everywhere.
  for (const list of children.values()) list.sort((a, b) => (a.key < b.key ? 1 : -1));

  /** The newest version in the subtree under `k` (k itself when it has none below). */
  const newestLeaf = (k: string): string => {
    let best = k;
    const stack = [...(children.get(k) ?? [])];
    while (stack.length) {
      const n = stack.pop()!;
      if (n.key > best) best = n.key;
      stack.push(...(children.get(n.key) ?? []));
    }
    return best;
  };
  /** The path from `top` down to `bottom` (an ancestor of it), top first. */
  const spine = (top: string, bottom: string): string[] => {
    const out: string[] = [];
    let k: string | null = top;
    while (k) {
      out.push(k);
      if (k === bottom) break;
      k = parentOf(byKey.get(k)!);
    }
    return out;
  };

  type Placed = { key: string; lane: number };
  const order: Placed[] = [];

  /** Rows of the subtree under `root` whose main line ends at `tip`. Returns the widest lane used. */
  const block = (root: string, tip: string, lane: number): number => {
    let widest = lane;
    const line = spine(tip, root);
    const onLine = new Set(line);
    for (const k of line) {
      // Side branches of k sit right above it. The one nearest to k gets the nearest lane;
      // branches further up go further right, so their lines pass beside the nearer ones.
      const side = (children.get(k) ?? []).filter((c) => !onLine.has(c.key));
      const blocks: Placed[][] = [];
      let next = lane + 1;
      for (const c of [...side].reverse()) {
        const start = order.length;
        const w = block(c.key, newestLeaf(c.key), next);
        blocks.unshift(order.splice(start));
        widest = Math.max(widest, w);
        next = w + 1;
      }
      for (const b of blocks) order.push(...b);
      order.push({ key: k, lane });
    }
    return widest;
  };

  const roots = children.get(null) ?? [];
  // The tree holding the current version comes first, with the current version on its main line.
  const headRoot = head && byKey.has(head) ? spine(head, "").at(-1)! : null;
  const sortedRoots = [...roots].sort((a, b) => (a.key === headRoot ? -1 : b.key === headRoot ? 1 : a.key < b.key ? 1 : -1));
  for (const r of sortedRoots) block(r.key, r.key === headRoot && head ? head : newestLeaf(r.key), 0);

  // Lines: each version connects down to its parent's row.
  const row = new Map(order.map((p, i) => [p.key, i]));
  const rows: GraphRow<T>[] = order.map((p) => ({ node: byKey.get(p.key)!, lane: p.lane, through: [], from: [], down: false }));
  for (let i = 0; i < order.length; i++) {
    const n = byKey.get(order[i].key)!;
    const p = parentOf(n);
    if (!p) continue;
    const j = row.get(p)!;
    rows[i].down = true;
    for (let m = i + 1; m < j; m++) if (!rows[m].through.includes(order[i].lane)) rows[m].through.push(order[i].lane);
    if (!rows[j].from.includes(order[i].lane)) rows[j].from.push(order[i].lane);
  }
  return rows;
}
