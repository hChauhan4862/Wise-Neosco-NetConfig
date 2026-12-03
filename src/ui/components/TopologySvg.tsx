/** The topology drawing (plain SVG with fixed colours, so it also exports as a picture and PDF). */
import { PORT_H, PORT_W, EAR_W, DETAILS_W, samePort, type DeviceStyle, type Panel } from "../../core/diagram";
import type { Mark } from "../connection";
import { memo, type ReactNode } from "react";
import { NODE_H, NODE_W, rootColor, type Layout, type LNode } from "../../core/topoLayout";
import { DEVICE_GLYPHS, glyphKind, vlanColor } from "../deviceIcons";

export const ROLE_COLOR: Record<string, string> = {
  "Core L3": "#c62828",
  Distribution: "#6a1b9a",
  Access: "#1565c0",
  Field: "#2e7d32",
  Other: "#546e7a",
};

/** Drawing colours (Ocean theme). The picture export always uses light. */
export interface TopoPalette {
  paper: string;
  card: string;
  coreCard: string;
  cardLine: string;
  cardTitle: string;
  node: string;
  nodeLine: string;
  selected: string;
  text: string;
  sub: string;
  sub2: string;
  halo: string;
  neutral: string;
  ip: string;
}
export const TOPO_LIGHT: TopoPalette = {
  paper: "#ffffff",
  card: "#f5f7f8",
  coreCard: "#e8eff4",
  cardLine: "#cdd4dc",
  cardTitle: "#746c75",
  node: "#ffffff",
  nodeLine: "#c0c9d4",
  selected: "#2672af",
  text: "#241523",
  sub: "#746c75",
  sub2: "#4f4752",
  halo: "#ffffff",
  neutral: "#746c75",
  ip: "#9a5b00",
};
export const TOPO_DARK: TopoPalette = {
  paper: "#17212b",
  card: "#1e2d3b",
  coreCard: "#233544",
  cardLine: "#405567",
  cardTitle: "#8d8f97",
  node: "#252e38",
  nodeLine: "#4c6275",
  selected: "#70b9ee",
  text: "#fffaff",
  sub: "#8d8f97",
  sub2: "#b9bcc4",
  halo: "#17212b",
  neutral: "#8d8f97",
  ip: "#e8a33d",
};

export const PAD = 40;
const MONO = "ui-monospace, Menlo, Consolas, monospace";

export const MARK_COLOR: Record<Mark, string> = { connected: "#22a55b", chosen: "#4b5563", same: "#9aa3ae" };
export const MARK_TEXT: Record<Mark, string> = { connected: "Connected device", chosen: "Chosen in Connect", same: "Same model as the connected device" };
/** Front-panel parts: sockets, SFP cages, LEDs. */
export const HW = {
  socket: "#0d1115",
  socketLine: "#5b6570",
  plug: "#a9bccd",
  cage: "#7c8792",
  cageLine: "#aeb8c2",
  slot: "#151a1f",
  module: "#d3d9df",
  pins: "#b8963e",
  ledOn: "#3ddc84",
  ledShut: "#f5a524",
  ledOff: "#4a545e",
  console: "#4aa3df",
  poe: "#f5a524",
  trunk: "#e9eef3",
};

// ------------------------------------------------------------------ legend

export type LegendItem =
  | { type: "line"; label: string; color: string; dash?: string }
  | { type: "led"; label: string; color: string }
  | { type: "frame"; label: string; color: string; trunk?: boolean }
  | { type: "poe"; label: string }
  | { type: "icon"; label: string; glyph: string }
  | { type: "mark"; label: string; color: string };

const COPPER_DASH = "7 4";

/** What the drawing uses, for the legend under it (app) and in exported pictures. */
export function legendItems(layout: Layout, device: DeviceStyle, marks?: ReadonlyMap<string, Mark>): { title: string; items: LegendItem[] }[] {
  const groups: { title: string; items: LegendItem[] }[] = [];
  const lines: LegendItem[] = layout.roots.map((r) => ({ type: "line", label: `${String(layout.nodes.find((n) => n.id === r)?.sw.name ?? r)} links`, color: rootColor(layout, r) }));
  if (layout.edges.some((e) => !e.root)) lines.push({ type: "line", label: "core to core", color: rootColor(layout, null) });
  lines.push({ type: "line", label: "fiber / SFP", color: "#7a8794" }, { type: "line", label: "copper", color: "#7a8794", dash: COPPER_DASH });
  groups.push({ title: "Cables", items: lines });
  if (device === "panel" || device === "full") {
    const vlans = [...new Set(layout.nodes.flatMap((n) => n.ports ?? []).map((p) => p.vlan).filter((v): v is number => !!v))].sort((a, b) => a - b);
    groups.push({
      title: "Ports",
      items: [
        { type: "led", label: "link (cabled)", color: HW.ledOn },
        { type: "led", label: "no cable", color: HW.ledOff },
        { type: "led", label: "shut down", color: HW.ledShut },
        { type: "frame", label: "trunk", color: HW.trunk, trunk: true },
        { type: "poe", label: "PoE ports" },
        ...vlans.slice(0, 14).map((v): LegendItem => ({ type: "frame", label: `VLAN ${v}`, color: vlanColor(v)! })),
      ],
    });
  }
  const kinds = [...new Set(layout.nodes.map((n) => glyphKind(n.sw, n.kind)))];
  groups.push({ title: "Devices", items: kinds.map((k) => ({ type: "icon", label: k, glyph: k })) });
  if (marks?.size) groups.push({ title: "Connected", items: (["connected", "chosen", "same"] as const).map((m) => ({ type: "mark", label: MARK_TEXT[m], color: MARK_COLOR[m] })) });
  return groups;
}

/** The swatch of one legend item, 26 × 14, for SVG and the HTML legend. */
export function LegendSwatch({ item, color = "#7a8794" }: { item: LegendItem; color?: string }): ReactNode {
  switch (item.type) {
    case "line":
      return <line x1={1} y1={7} x2={25} y2={7} stroke={item.color} strokeWidth={3} strokeDasharray={item.dash} />;
    case "led":
      return <rect x={9} y={5.5} width={8} height={3} rx={1} fill={item.color} />;
    case "frame":
      return <rect x={6} y={1.5} width={14} height={11} rx={1.5} fill={HW.socket} stroke={item.color} strokeWidth={1.6} />;
    case "poe":
      return <line x1={2} y1={7} x2={24} y2={7} stroke={HW.poe} strokeWidth={2} />;
    case "mark":
      return <circle cx={13} cy={7} r={5} fill={item.color} />;
    case "icon":
      return (
        <path
          transform="translate(6,0) scale(.58)"
          d={DEVICE_GLYPHS[item.glyph] ?? DEVICE_GLYPHS.Other}
          stroke={color}
          fill="none"
          strokeWidth={2.4}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      );
  }
}

const ITEM_W = 168;
const ROW_H = 20;

/** Legend rows inside the SVG (exports): one line per group, wrapped to the width. */
function legendRows(groups: ReturnType<typeof legendItems>, width: number) {
  const per = Math.max(1, Math.floor((width - 90) / ITEM_W));
  return groups.map((g) => ({ ...g, rows: Math.ceil(g.items.length / per), per }));
}
export function legendHeight(layout: Layout, device: DeviceStyle, marks: ReadonlyMap<string, Mark> | undefined, width: number): number {
  return legendRows(legendItems(layout, device, marks), width).reduce((h, g) => h + g.rows * ROW_H, 0) + 18;
}

// ------------------------------------------------------------------ devices

function Glyph({ kind, x, y, size, color }: { kind: string; x: number; y: number; size: number; color: string }) {
  return (
    <path
      transform={`translate(${x},${y}) scale(${size / 24})`}
      d={DEVICE_GLYPHS[kind] ?? DEVICE_GLYPHS.Other}
      stroke={color}
      fill="none"
      strokeWidth={2.2}
      strokeLinejoin="round"
      strokeLinecap="round"
    />
  );
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Name, model, IP and VLAN in a small card. */
function DetailCard({ n, w, h, P, detail, selected }: { n: LNode; w: number; h: number; P: TopoPalette; detail: boolean; selected: boolean }) {
  const role = String(n.sw.role ?? "Other");
  const glyph = glyphKind(n.sw, n.kind);
  const ip = String(n.sw.mgmtIp || n.sw.ip || "");
  const vlan = n.sw.vlan || n.sw.mgmtVlan;
  const vc = vlanColor(vlan);
  return (
    <>
      <rect width={w} height={h} rx={6} fill={P.node} stroke={selected ? P.selected : P.nodeLine} strokeWidth={selected ? 2.5 : 1} />
      <rect width={3.5} height={h} rx={1.5} fill={ROLE_COLOR[role] ?? ROLE_COLOR.Other} />
      <Glyph kind={glyph} x={9} y={detail ? 6 : h / 2 - 8} size={16} color={P.selected} />
      <text x={30} y={detail ? 18 : h / 2 + 4.5} fontSize={12} fontWeight={700} fill={P.text}>
        {cut(String(n.sw.name), Math.floor((w - 44) / 7))}
      </text>
      {detail && (
        <>
          <text x={9} y={32} fontSize={9.5} fill={P.sub}>
            {cut(String(n.sw.model || n.sw.type || role), 16)}
            {ip && (
              <tspan dx={6} fontFamily={MONO} fill={P.ip}>
                {ip}
              </tspan>
            )}
          </text>
          <text x={9} y={42} fontSize={9} fill={P.sub2}>
            {vlan ? (
              <tspan fill={vc ?? P.sub2} fontWeight={700}>
                {`VLAN ${String(vlan)}`}
              </tspan>
            ) : null}
            <tspan dx={vlan ? 6 : 0}>{cut(String(n.sw.location ?? ""), 26)}</tspan>
          </text>
        </>
      )}
    </>
  );
}

/** Icon and name only. */
function CompactCard({ n, w, h, P, selected }: { n: LNode; w: number; h: number; P: TopoPalette; selected: boolean }) {
  const role = String(n.sw.role ?? "Other");
  return (
    <>
      <rect width={w} height={h} rx={5} fill={P.node} stroke={selected ? P.selected : P.nodeLine} strokeWidth={selected ? 2.5 : 1} />
      <rect width={3} height={h} rx={1.5} fill={ROLE_COLOR[role] ?? ROLE_COLOR.Other} />
      <Glyph kind={glyphKind(n.sw, n.kind)} x={7} y={h / 2 - 7} size={14} color={P.selected} />
      <text x={26} y={h / 2 + 4} fontSize={11.5} fontWeight={700} fill={P.text}>
        {cut(String(n.sw.name), Math.floor((w - 32) / 6.6))}
      </text>
    </>
  );
}

/** A switch as its front panel: rack ears, label area with LEDs, port groups, SFP cages, console. */
function FrontPanel({
  n,
  panel,
  w,
  h,
  P,
  full,
  selected,
  port,
  cabled,
}: {
  n: LNode;
  panel: Panel;
  w: number;
  h: number;
  P: TopoPalette;
  full: boolean;
  selected: boolean;
  port: string;
  cabled: (name: string) => boolean;
}) {
  const f = panel.face;
  const cx = panel.chassisX;
  const cw = w - cx;
  const lx = cx + EAR_W + 6;
  const dark = parseInt(f.body.slice(1, 3), 16) < 128;
  const ledOff = dark ? HW.ledOff : "#9aa3ad";
  const ip = String(n.sw.mgmtIp || "");
  const used = panel.ports.filter((p) => cabled(p.name)).length;
  return (
    <>
      {full && (
        <g>
          <rect width={DETAILS_W - 6} height={h} rx={6} fill={P.node} stroke={selected ? P.selected : P.nodeLine} strokeWidth={selected ? 2.5 : 1} />
          <rect width={3.5} height={h} rx={1.5} fill={ROLE_COLOR[String(n.sw.role ?? "Other")] ?? ROLE_COLOR.Other} />
          <Glyph kind={glyphKind(n.sw, n.kind)} x={9} y={5} size={14} color={P.selected} />
          <text x={27} y={16} fontSize={11.5} fontWeight={700} fill={P.text}>
            {cut(String(n.sw.name), 17)}
          </text>
          <text x={9} y={28} fontSize={9} fill={P.sub}>
            {cut(String(n.sw.model ?? ""), 24)}
          </text>
          <text x={9} y={39} fontSize={9} fontFamily={MONO} fill={P.ip}>
            {ip}
          </text>
          <text x={9} y={49} fontSize={8.5} fill={P.sub2}>
            {n.sw.mgmtVlan ? (
              <tspan fill={vlanColor(n.sw.mgmtVlan) ?? P.sub2} fontWeight={700}>
                {`VLAN ${String(n.sw.mgmtVlan)}`}
              </tspan>
            ) : null}
            <tspan dx={n.sw.mgmtVlan ? 6 : 0}>{`${used}/${panel.ports.length} ports used`}</tspan>
          </text>
        </g>
      )}
      {/* chassis and rack ears */}
      <rect x={cx} width={cw} height={h} rx={3} fill={f.body} stroke={selected && !full ? P.selected : "#11161b"} strokeWidth={selected && !full ? 2.5 : 1} />
      <rect x={cx + 0.5} y={0.5} width={cw - 1} height={2} fill="#ffffff" opacity={0.07} />
      {[cx, cx + cw - EAR_W].map((x) => (
        <g key={x}>
          <rect x={x} y={0} width={EAR_W} height={h} rx={2} fill={f.ear} />
          <circle cx={x + EAR_W / 2} cy={8} r={1.9} fill="#14191e" />
          <circle cx={x + EAR_W / 2} cy={h - 8} r={1.9} fill="#14191e" />
        </g>
      ))}
      {/* label area */}
      {full ? (
        <>
          <text x={lx} y={12} fontSize={7.5} fontWeight={800} letterSpacing={1} fill={f.text}>
            {f.brand}
          </text>
          <text x={lx} y={22} fontSize={8} fill={f.sub}>
            {f.series}
          </text>
        </>
      ) : (
        <>
          <text x={lx} y={12} fontSize={10.5} fontWeight={700} fill={f.text}>
            {cut(String(n.sw.name), 16)}
          </text>
          <text x={lx} y={22} fontSize={8} fill={f.sub}>
            {cut(String(n.sw.model ?? ""), 20)}
          </text>
          <text x={lx} y={31} fontSize={6.5} fill={f.sub}>
            <tspan fontWeight={800} letterSpacing={0.8}>
              {f.brand}
            </tspan>
            {` ${f.series}`}
          </text>
        </>
      )}
      {f.leds.map((l, i) => (
        <g key={l}>
          <circle cx={lx + 3 + i * 17} cy={full ? 33 : 39} r={2} fill={l === "STCK" || l === "RPS" ? ledOff : HW.ledOn} />
          <text x={lx + 3 + i * 17} y={full ? 42 : 47.5} fontSize={5} textAnchor="middle" fill={f.sub}>
            {l}
          </text>
        </g>
      ))}
      {f.beacon && <circle cx={lx + 3 + f.leds.length * 17} cy={full ? 33 : 39} r={2.4} fill="#3b82f6" stroke="#9cc6ff" strokeWidth={0.6} />}
      {/* PoE groups: an amber line under them */}
      {panel.blocks
        .filter((b) => b.poe)
        .map((b) => (
          <line key={b.x} x1={b.x} x2={b.x + b.w} y1={h - 2.2} y2={h - 2.2} stroke={HW.poe} strokeWidth={1.2} />
        ))}
      {/* ports */}
      {panel.ports.map((p) => {
        const on = cabled(p.name);
        const picked = selected && port && samePort(port, p.name);
        const frame = p.trunk ? HW.trunk : (vlanColor(p.vlan) ?? (p.sfp ? HW.cageLine : HW.socketLine));
        const ledY = p.bottom ? p.y + PORT_H + 1.6 : p.y - 3.6;
        const numY = p.bottom ? p.y + PORT_H + 9.6 : p.y - 5.6;
        return (
          <g key={p.name} data-port={p.name}>
            <title>
              {p.name}
              {p.sfp ? " · SFP" : ""}
              {p.poe ? " · PoE" : ""}
              {p.trunk ? " · trunk" : p.vlan ? ` · VLAN ${p.vlan}` : ""}
              {p.shut ? " · shut down" : on ? " · cabled" : " · free"}
            </title>
            {p.sfp ? (
              <>
                <rect x={p.x} y={p.y} width={PORT_W} height={PORT_H} rx={0.8} fill={HW.cage} stroke={picked ? P.selected : frame} strokeWidth={picked ? 2 : p.vlan || p.trunk ? 1.3 : 0.8} />
                <rect x={p.x + 2} y={p.y + 2.5} width={PORT_W - 4} height={PORT_H - 5} fill={on ? HW.module : HW.slot} />
                {on && (
                  <>
                    <rect x={p.x + 3.6} y={p.y + 4} width={2.6} height={3} fill="#3a4450" />
                    <rect x={p.x + 7.8} y={p.y + 4} width={2.6} height={3} fill="#3a4450" />
                  </>
                )}
              </>
            ) : (
              <>
                <rect x={p.x} y={p.y} width={PORT_W} height={PORT_H} rx={1.2} fill={HW.socket} stroke={picked ? P.selected : frame} strokeWidth={picked ? 2 : p.vlan || p.trunk ? 1.3 : 0.7} />
                {/* latch notch and contacts, mirrored on the bottom row */}
                <rect x={p.x + 4.5} y={p.bottom ? p.y + PORT_H - 2.4 : p.y} width={5} height={2.4} fill={f.body} />
                <rect x={p.x + 3} y={p.bottom ? p.y + 2 : p.y + PORT_H - 3} width={8} height={1} fill={HW.pins} />
                {on && <rect x={p.x + 2.2} y={p.y + (p.bottom ? 1.6 : 3)} width={PORT_W - 4.4} height={PORT_H - 4.6} rx={0.8} fill={HW.plug} opacity={0.92} />}
              </>
            )}
            <rect x={p.x + PORT_W / 2 - 2.5} y={ledY} width={5} height={2} rx={0.7} fill={p.shut ? HW.ledShut : on ? HW.ledOn : ledOff} />
            <text x={p.x + PORT_W / 2} y={numY} fontSize={5.5} textAnchor="middle" fill={f.sub}>
              {p.label}
            </text>
          </g>
        );
      })}
      {panel.service.map((s) => (
        <g key={s.kind}>
          <title>{s.kind === "mgmt" ? "Management port" : "Console port"}</title>
          {s.kind === "usbc" ? (
            <rect x={s.x + 2} y={s.y + 3.5} width={PORT_W - 4} height={4} rx={2} fill={HW.socket} stroke="#8b96a1" strokeWidth={0.7} />
          ) : (
            <rect x={s.x} y={s.y} width={PORT_W} height={PORT_H} rx={1.2} fill={HW.socket} stroke={s.kind === "con" ? HW.console : "#8b96a1"} strokeWidth={1} />
          )}
          <text x={s.x + PORT_W / 2} y={s.kind === "mgmt" ? s.y + PORT_H + 9.6 : s.y - 5.6} fontSize={5} textAnchor="middle" fill={f.sub}>
            {s.kind === "mgmt" ? "MGMT" : "CON"}
          </text>
        </g>
      ))}
    </>
  );
}

/** Memoised: panning and zooming never re-render the drawing. */
export const TopologySvg = memo(function TopologySvg({
  layout,
  title,
  hover = null,
  selected = null,
  labels = false,
  detail = true,
  port = "",
  onHover,
  palette: P = TOPO_LIGHT,
  device = "detailed",
  marks,
  highlight = null,
  editing = false,
  legend = true,
}: {
  detail?: boolean;
  port?: string;
  palette?: TopoPalette;
  layout: Layout;
  title?: string;
  hover?: string | null;
  selected?: string | null;
  /** Port names on every link (otherwise only for the hovered / selected device). */
  labels?: boolean;
  onHover?: (id: string | null) => void;
  device?: DeviceStyle;
  /** Connected-device marks by node id. */
  marks?: ReadonlyMap<string, Mark>;
  /** Devices to stand out (e.g. one VLAN); the rest are dimmed. */
  highlight?: ReadonlySet<string> | null;
  /** Edit mode: connection handles on every device. */
  editing?: boolean;
  /** The legend under the drawing (pictures); the app shows its own. */
  legend?: boolean;
}) {
  const focus = hover ?? selected;
  const touches = (e: Layout["edges"][number]) =>
    !focus || (e.a === focus && (!port || samePort(e.link.aPort, port))) || (e.b === focus && (!port || samePort(e.link.bPort, port)));
  const lit = (e: Layout["edges"][number]) => touches(e) && (!highlight || (highlight.has(e.a) && highlight.has(e.b)));
  const linked = new Set<string>();
  if (focus) for (const e of layout.edges) if (touches(e)) linked.add(e.a).add(e.b);
  // Ports with a cable in the drawing (their LED is lit on a front panel).
  const cabledBy = new Map<string, string[]>();
  for (const e of layout.edges) {
    cabledBy.set(e.a, [...(cabledBy.get(e.a) ?? []), e.link.aPort]);
    if (e.link.bPort) cabledBy.set(e.b, [...(cabledBy.get(e.b) ?? []), e.link.bPort]);
  }
  const W = layout.width + PAD * 2;
  const groups = legend ? legendRows(legendItems(layout, device, marks), W) : [];
  const LH = legend ? groups.reduce((h, g) => h + g.rows * ROW_H, 0) + 18 : 0;
  const H = layout.height + PAD * 2 + LH + (title ? 30 : 0);
  const top = PAD + (title ? 30 : 0);
  const showLabels = labels;
  let ly = 0;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} fontFamily="Segoe UI, Helvetica, Arial, sans-serif">
      <rect width={W} height={H} fill={P.paper} />
      {title && (
        <text x={PAD} y={PAD + 4} fontSize={20} fontWeight={700} fill={P.text}>
          {title}
        </text>
      )}
      <g transform={`translate(${PAD},${top})`}>
        {layout.cards.map((c) => (
          <g key={c.name} data-card={c.name}>
            <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={10} fill={c.core ? P.coreCard : P.card} stroke={P.cardLine} strokeDasharray={c.core ? undefined : "5 4"} />
            {!layout.nodes.some((n) => layout.cards[n.card] === c) && (
              <text x={c.x + 12} y={c.y + 44} fontSize={12} fill={P.sub}>
                No devices here yet
              </text>
            )}
          </g>
        ))}
        {/* Dimmed links first, highlighted ones on top. A paper-coloured casing keeps crossings readable. */}
        {[...layout.edges]
          .sort((a, b) => Number(lit(a)) - Number(lit(b)))
          .map((e) => {
            const on = lit(e);
            const width = focus && touches(e) ? 3.2 : 2.2;
            return (
              <g key={e.id} data-edge={e.id}>
                <path d={e.d} fill="none" stroke="transparent" strokeWidth={13} />
                {on && <path d={e.d} fill="none" stroke={P.paper} strokeWidth={width + 3} strokeLinejoin="round" />}
                <path
                  d={e.d}
                  fill="none"
                  stroke={rootColor(layout, e.root)}
                  strokeWidth={width}
                  strokeDasharray={e.fiber ? undefined : COPPER_DASH}
                  strokeLinejoin="round"
                  opacity={on ? 1 : 0.15}
                />
              </g>
            );
          })}
        {/* Area titles above the cables that pass by them. */}
        {layout.cards.map((c) => (
          <text key={c.name} x={c.x + 12} y={c.y + 19} fontSize={13} fontWeight={700} fill={P.cardTitle} stroke={c.core ? P.coreCard : P.card} strokeWidth={5} paintOrder="stroke" pointerEvents="none">
            {c.name}
          </text>
        ))}
        {layout.nodes.map((n) => {
          const dim = (focus && n.id !== focus && !linked.has(n.id)) || (highlight && !highlight.has(n.id));
          const w = n.w ?? NODE_W;
          const h = n.h ?? NODE_H;
          const mark = marks?.get(n.id);
          const name = String(n.sw.name);
          const hidden = n.summary.find((x) => x.type === "endpoint")?.count;
          const isSel = n.id === selected;
          const endpoint = n.id.startsWith("endpoint:");
          const style: DeviceStyle = n.panel ? device : endpoint && device === "panel" ? "compact" : device === "panel" || device === "full" ? "detailed" : device;
          const cabled = (p: string) => (cabledBy.get(n.id) ?? []).some((c) => samePort(c, p));
          return (
            <g
              key={n.id}
              transform={`translate(${n.x},${n.y})`}
              opacity={dim ? 0.3 : 1}
              onPointerEnter={onHover ? () => onHover(n.id) : undefined}
              onPointerLeave={onHover ? () => onHover(null) : undefined}
              data-node={n.id}
            >
              {mark && (
                <rect
                  x={-4}
                  y={-4}
                  width={w + 8}
                  height={h + 8}
                  rx={9}
                  fill="none"
                  stroke={MARK_COLOR[mark]}
                  strokeWidth={mark === "same" ? 2 : 3}
                  strokeDasharray={mark === "same" ? "5 3" : undefined}
                >
                  <title>{MARK_TEXT[mark]}</title>
                </rect>
              )}
              {n.panel ? (
                <FrontPanel n={n} panel={n.panel} w={w} h={h} P={P} full={device === "full"} selected={isSel} port={port} cabled={cabled} />
              ) : style === "compact" ? (
                <CompactCard n={n} w={w} h={h} P={P} selected={isSel} />
              ) : (
                <DetailCard n={n} w={w} h={h} P={P} detail={detail} selected={isSel} />
              )}
              {mark && <circle cx={w - 1} cy={1} r={5} fill={MARK_COLOR[mark]} stroke={P.paper} strokeWidth={1.5} />}
              <title>
                {name} · {glyphKind(n.sw, n.kind)}
              </title>
              {hidden ? (
                <text x={w} y={h + 13} fontSize={10.5} fill={P.sub} textAnchor="end">
                  +{hidden} device{hidden === 1 ? "" : "s"}
                </text>
              ) : null}
              {editing && (
                <g data-handle={n.id} style={{ cursor: "crosshair" }}>
                  <title>Drag to another device to connect a cable</title>
                  <circle cx={w} cy={h / 2} r={8} fill={P.selected} stroke={P.paper} strokeWidth={2} />
                  <path d={`M${w - 4} ${h / 2}h8M${w} ${h / 2 - 4}v8`} stroke={P.paper} strokeWidth={2} />
                </g>
              )}
            </g>
          );
        })}
        {layout.edges
          .filter((e) => showLabels || (focus && touches(e)))
          .flatMap((e) => [
            <text
              key={`${e.id}a`}
              x={e.la.x}
              y={e.la.y}
              fontSize={10}
              fontFamily={MONO}
              fill={P.text}
              stroke={P.halo}
              strokeWidth={3}
              pointerEvents="none"
              paintOrder="stroke"
              opacity={lit(e) ? 1 : 0.25}
            >
              {e.la.text}
            </text>,
            <text
              key={`${e.id}b`}
              x={e.lb.x}
              y={e.lb.y}
              fontSize={10}
              fontFamily={MONO}
              fill={P.text}
              stroke={P.halo}
              strokeWidth={3}
              paintOrder="stroke"
              textAnchor="end"
              pointerEvents="none"
              opacity={lit(e) ? 1 : 0.25}
            >
              {e.lb.text}
            </text>,
          ])}
      </g>
      {legend && (
        <g transform={`translate(${PAD},${H - LH + 4})`} fontSize={11} fill={P.sub2}>
          <line x1={0} x2={W - PAD * 2} y1={-2} y2={-2} stroke={P.cardLine} />
          {groups.map((g) => {
            const y0 = ly;
            ly += g.rows * ROW_H;
            return (
              <g key={g.title} transform={`translate(0,${y0 + 6})`}>
                <text y={11} fontWeight={700} fill={P.sub}>
                  {g.title}
                </text>
                {g.items.map((it, i) => (
                  <g key={i} transform={`translate(${90 + (i % g.per) * ITEM_W},${Math.floor(i / g.per) * ROW_H})`}>
                    <LegendSwatch item={it} color={P.selected} />
                    <text x={32} y={11}>
                      {cut(it.label, 24)}
                    </text>
                  </g>
                ))}
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
});

/** SVG markup → PNG bytes (browser only). */
export async function svgToPng(svg: string, scale = 1.5): Promise<Uint8Array> {
  const m = /width="([\d.]+)" height="([\d.]+)"/.exec(svg);
  const w = Number(m?.[1] ?? 1000);
  const h = Number(m?.[2] ?? 800);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    // Keep within common canvas limits.
    const k = Math.min(scale, 12000 / w, 12000 / h, Math.sqrt(16_000_000 / (w * h)));
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    const ctx = canvas.getContext("2d")!;
    ctx.scale(k, k);
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) throw new Error("Could not draw the topology picture.");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
