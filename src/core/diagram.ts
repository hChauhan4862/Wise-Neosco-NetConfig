import { shortIf } from "./config/model";
import { catalogModel, parseLayout } from "./catalog";
import { blankRow, TABLE, normKey, type DiagramPositions, type Row, type Tables } from "./schema";
import { NODE_H, NODE_W, layoutTopology, type Layout, type LNode } from "./topoLayout";
import { portOrder, type GraphLink } from "./tree";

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

export function diagramLayout(t: Tables, positions: DiagramPositions = {}, location = "", options: { compact?: boolean; showAreas?: boolean } = {}): Layout {
  const nodes: LNode[] = [],
    cards: Layout["cards"] = [],
    edges: Layout["edges"] = [];
  // Follow the switch hierarchy and ring order already used by the inventory backbone.
  const backbone = layoutTopology(t, { aspect: 1.6 });
  const models = new Map(t.models.map((model) => [normKey(model.model), model]));
  const switches = new Map(backbone.nodes.map((n) => [n.id, n]));
  const groups = new Map<string, { name: string; rows: { row: Row; endpoint: boolean }[] }>();
  for (const [endpoint, rows] of [
    [false, backbone.nodes.map((n) => n.sw)],
    [true, t.endpoints],
  ] as const) {
    for (const row of rows) {
      const name = String(row.location || "(no location)");
      if (location && !same(name, location)) continue;
      const key = normKey(name);
      if (!groups.has(key)) groups.set(key, { name, rows: [] });
      groups.get(key)!.rows.push({ row, endpoint });
    }
  }
  if (options.showAreas) for (const locationRow of t.locations) {
    const name = String(locationRow.name);
    if ((!location || same(name, location)) && !groups.has(normKey(name))) groups.set(normKey(name), { name, rows: [] });
  }
  const cols = Math.max(1, Math.ceil(Math.sqrt(groups.size)));
  for (const { name, rows } of groups.values()) {
    const card = { name, x: 0, y: 0, w: NODE_W + 72, h: NODE_H + 64, core: false };
    const across = Math.max(1, Math.ceil(Math.sqrt(rows.length / 2)));
    for (const [i, { row, endpoint }] of rows.entries()) {
      const id = endpoint ? endpointId(row.name) : normKey(row.name);
      const pos = positions[id];
      const dx = Math.max(36, pos?.x ?? 36 + (i % across) * (NODE_W + (options.compact ? 48 : 92)));
      const dy = Math.max(36, pos?.y ?? 36 + Math.floor(i / across) * (NODE_H + (options.compact ? 28 : 54)));
      const parent = switches.get(endpoint ? normKey(row.switch) : id);
      const core = !endpoint && Boolean(parent?.core);
      const modelKind = models.get(normKey(row.model))?.kind;
      const kind = String((endpoint && row.type && row.type !== "Other" ? row.type : modelKind) || row.type || (endpoint ? "Other" : "Switch"));
      nodes.push({
        id,
        kind,
        sw: row,
        x: dx,
        y: dy,
        card: cards.length,
        core,
        root: parent?.core ? parent.id : (parent?.root ?? null),
        summary: [],
      });
      card.core ||= core;
      card.w = Math.max(card.w, dx + NODE_W + 36);
      card.h = Math.max(card.h, dy + NODE_H + 28);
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
  const rowGap = options.compact ? 52 : 84;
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
      x += widths[col] + (options.compact ? 52 : 92);
    }
    height += indices.reduce((h, i) => Math.max(h, cards[i].h), 0) + rowGap;
  }
  for (const n of nodes) {
    n.x += cards[n.card].x;
    n.y += cards[n.card].y;
  }
  height = Math.max(0, height - rowGap);
  const index = new Map(nodes.map((n) => [n.id, n]));
  function wire(link: GraphLink, a: string, b: string) {
    const from = index.get(a),
      to = index.get(b);
    if (!from || !to) return;
    const lane = edges.length % 7;
    const ax = from.x + NODE_W,
      ay = from.y + 17 + lane * 5,
      bx = to.x,
      by = to.y + 17 + lane * 5;
    const gx = ax + 8 + lane * 3,
      hx = bx - 8 - lane * 3;
    const bus = (from.card === to.card ? Math.min(from.y, to.y) : Math.min(cards[from.card].y, cards[to.card].y)) - 8 - lane * 3;
    const between = from.card === to.card || cards[from.card].y === cards[to.card].y;
    const byway = between ? bus : cards[to.card].y - 8 - lane * 3;
    const side = gutters[from.card] + 6 + lane * 3;
    if (!between) width = Math.max(width, side);
    const d = between
      ? `M${ax} ${ay} H${gx} V${bus} H${hx} V${by} H${bx}`
      : `M${ax} ${ay} H${gx} V${from.y - 7} H${side} V${byway} H${hx} V${by} H${bx}`;
    edges.push({
      id: JSON.stringify([a, link.aPort, b, link.bPort]),
      link,
      a,
      b,
      d,
      root: from.root ?? to.root,
      fiber: /fiber|fibre|sfp|optic/i.test(link.notes),
      la: { x: ax + 2, y: ay - 3, text: link.aPort },
      lb: { x: bx - 2, y: by - 3, text: link.bPort ?? "" },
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

/** Rank devices outward from the inventory's core, then walk each direction separately. */
export function relatedDevices(layout: Layout, selected: string): Set<string> {
  const neighbours = new Map(layout.nodes.map(node => [node.id, new Set<string>()]));
  for (const edge of layout.edges) {
    neighbours.get(edge.a)?.add(edge.b);
    neighbours.get(edge.b)?.add(edge.a);
  }
  const ranks = new Map<string, number>();
  const assignRanks = (roots: string[]) => {
    const queue = [...roots];
    roots.forEach(id => ranks.set(id, 0));
    for (const id of queue) {
      for (const next of neighbours.get(id) ?? []) {
        if (ranks.has(next)) continue;
        ranks.set(next, ranks.get(id)! + 1);
        queue.push(next);
      }
    }
  };
  assignRanks(layout.nodes.filter(node => node.core).map(node => node.id));
  for (const node of layout.nodes) if (!ranks.has(node.id)) assignRanks([node.id]);
  const result = new Set([selected]);
  for (const direction of [-1, 1]) {
    const queue = [selected];
    const visited = new Set(queue);
    for (const id of queue) {
      for (const next of neighbours.get(id) ?? []) {
        if (visited.has(next) || direction * (ranks.get(next)! - ranks.get(id)!) <= 0) continue;
        visited.add(next);
        result.add(next);
        queue.push(next);
      }
    }
  }
  return result;
}
