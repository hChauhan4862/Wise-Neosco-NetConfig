/** The topology drawing (plain SVG with fixed colours, so it also exports as a picture). */
import { PORT_H, PORT_W, samePort, type DiagramView } from "../../core/diagram";
import type { Mark } from "../connection";
import { memo } from "react";
import { NODE_H, NODE_W, rootColor, type Layout } from "../../core/topoLayout";

export const ROLE_COLOR: Record<string, string> = {
  "Core L3": "#c62828",
  Distribution: "#6a1b9a",
  Access: "#1565c0",
  Field: "#2e7d32",
  Other: "#546e7a",
};
// Compact silhouettes in a common 24-unit view box, also embedded in exported SVG.
const glyphs: Record<string, string> = {
  Switch: "M2 7h20v10H2z M5 11v2m4-2v2m4-2v2m4-2v2",
  "Unmanaged Switch": "M2 8h20v8H2z M5 11v2m4-2v2m4-2v2",
  Camera: "M3 7h12v10H3z M15 10l6-3v10l-6-3z",
  "IP Phone": "M5 3l4 1 1 5-3 1q2 5 7 7l2-3 5 2-1 5Q6 21 3 7z",
  "Wi-Fi AP": "M2 9q10-10 20 0 M5 13q7-7 14 0 M8 17q4-4 8 0 M12 20h.01",
  PC: "M2 4h20v13H2z M12 17v4m-5 0h10",
  Server: "M3 3h18v7H3z M3 14h18v7H3z M6 6h2m-2 11h2",
  NVR: "M2 7h20v11H2z M5 11h8m3 3h2",
  Printer: "M6 7V2h12v5 M5 17H2V8h20v9h-3 M6 14h12v8H6z",
  "Access Reader": "M6 2h12v20H6z M9 6h6m-6 4h6m-6 5h2",
  UPS: "M5 3h14v18H5z M13 6l-4 6h5l-3 6",
  Firewall: "M2 5h20v14H2z M2 12h20 M8 5v7m8-7v7m-4 0v7",
  Router: "M2 10h20v9H2z M5 10V3m14 7V3 M6 15h3",
  Other: "M4 4h16v16H4z M8 12h8",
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
};

export const PAD = 40;
const LEGEND_H = 34;

const MARK_COLOR: Record<Mark, string> = { connected: "#22a55b", chosen: "#4b5563", same: "#9aa3ae" };
/** Front panels look like the hardware: dark metal, black sockets, green link LEDs. */
const PANEL = { body: "#2f3944", head: "#3c4855", text: "#ffffff", sub: "#b8c2cc", socket: "#11161c", socketLine: "#5f6c7a", cage: "#1a2129", cageLine: "#a7b3bf", ledOn: "#3ddc84", ledOff: "#46525e" };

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
  view = "details",
  marks,
  highlight = null,
  editing = false,
}: {
  detail?: boolean;
  port?: string;
  palette?: TopoPalette;
  layout: Layout;
  title?: string;
  hover?: string | null;
  selected?: string | null;
  /** Port names on every link (otherwise only for the hovered / selected switch). */
  labels?: boolean;
  onHover?: (id: string | null) => void;
  view?: DiagramView;
  /** Connected-device marks by node id. */
  marks?: ReadonlyMap<string, Mark>;
  /** Devices to stand out (e.g. one VLAN); the rest are dimmed. */
  highlight?: ReadonlySet<string> | null;
  /** Edit mode: connection handles on every device. */
  editing?: boolean;
}) {
  const focus = hover ?? selected;
  const touches = (e: Layout["edges"][number]) =>
    !focus || (e.a === focus && (!port || samePort(e.link.aPort, port))) || (e.b === focus && (!port || samePort(e.link.bPort, port)));
  const lit = (e: Layout["edges"][number]) => touches(e) && (!highlight || (highlight.has(e.a) && highlight.has(e.b)));
  const linked = new Set<string>();
  if (focus) for (const e of layout.edges) if (touches(e)) linked.add(e.a).add(e.b);
  // Ports with a cable in the drawing (their LED is lit on a front panel).
  const cabled = new Set<string>();
  for (const e of layout.edges) {
    cabled.add(`${e.a}|${e.link.aPort}`);
    if (e.link.bPort) cabled.add(`${e.b}|${e.link.bPort}`);
  }
  const lead = (n: Layout["nodes"][number], name: string) => [...cabled].some((k) => k.startsWith(n.id + "|") && samePort(k.slice(n.id.length + 1), name));
  const W = layout.width + PAD * 2;
  const H = layout.height + PAD * 2 + LEGEND_H + (title ? 30 : 0);
  const top = PAD + (title ? 30 : 0);
  const copperDash = "7 4";
  const showLabels = labels || view === "wiring";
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
            <rect
              x={c.x}
              y={c.y}
              width={c.w}
              height={c.h}
              rx={10}
              fill={c.core ? P.coreCard : P.card}
              stroke={P.cardLine}
              strokeDasharray={c.core ? undefined : "5 4"}
            />
            <text x={c.x + 12} y={c.y + 19} fontSize={13} fontWeight={700} fill={P.cardTitle}>
              {c.name}
            </text>
            {!layout.nodes.some((n) => layout.cards[n.card] === c) && (
              <text x={c.x + 12} y={c.y + 44} fontSize={12} fill={P.sub}>
                No devices here yet
              </text>
            )}
          </g>
        ))}
        {/* Dimmed links first, highlighted ones on top. */}
        {[...layout.edges]
          .sort((a, b) => Number(lit(a)) - Number(lit(b)))
          .map((e) => (
            <g key={e.id} data-edge={e.id}>
              <path d={e.d} fill="none" stroke="transparent" strokeWidth={13} />
              <path
                d={e.d}
                fill="none"
                stroke={rootColor(layout, e.root)}
                strokeWidth={focus && touches(e) ? 3.2 : view === "wiring" ? 2.6 : 2}
                strokeDasharray={e.fiber ? undefined : copperDash}
                strokeLinejoin="round"
                opacity={lit(e) ? 1 : 0.15}
              />
            </g>
          ))}
        {layout.nodes.map((n) => {
          const role = String(n.sw.role ?? "Other");
          const dim = (focus && n.id !== focus && !linked.has(n.id)) || (highlight && !highlight.has(n.id));
          const kind = n.kind ?? "Switch";
          const w = n.w ?? NODE_W;
          const h = n.h ?? NODE_H;
          const mark = marks?.get(n.id);
          const name = String(n.sw.name);
          const hidden = n.summary.find((x) => x.type === "endpoint")?.count;
          const panel = view === "panel" && n.ports;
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
                  rx={10}
                  fill="none"
                  stroke={MARK_COLOR[mark]}
                  strokeWidth={mark === "same" ? 2 : 3}
                  strokeDasharray={mark === "same" ? "5 3" : undefined}
                >
                  <title>{mark === "connected" ? "Connected device" : mark === "chosen" ? "Chosen in Connect" : "Same model as the connected device"}</title>
                </rect>
              )}
              {panel ? (
                <>
                  <rect width={w} height={h} rx={4} fill={PANEL.body} stroke={n.id === selected ? P.selected : "#1d242c"} strokeWidth={n.id === selected ? 2.5 : 1} />
                  <rect width={w} height={20} rx={4} fill={PANEL.head} />
                  <rect width={4} height={20} fill={ROLE_COLOR[role] ?? ROLE_COLOR.Other} />
                  <text x={10} y={14} fontSize={12} fontWeight={700} fill={PANEL.text}>
                    {name.length > 24 ? name.slice(0, 23) + "…" : name}
                  </text>
                  <text x={w - 8} y={14} fontSize={10} fill={PANEL.sub} textAnchor="end">
                    {String(n.sw.model ?? "")}
                  </text>
                  {n.ports!.map((p) => {
                    const on = lead(n, p.name);
                    const picked = n.id === selected && port && samePort(port, p.name);
                    const ledY = p.bottom ? p.y + PORT_H + 1.5 : p.y - 3;
                    return (
                      <g key={p.name} data-port={p.name}>
                        <title>
                          {p.name}
                          {p.sfp ? " · SFP" : ""}
                          {p.poe ? " · PoE" : ""}
                          {on ? " · cabled" : ""}
                        </title>
                        <rect
                          x={p.x}
                          y={p.y}
                          width={PORT_W}
                          height={PORT_H}
                          rx={p.sfp ? 1 : 1.5}
                          fill={p.sfp ? PANEL.cage : PANEL.socket}
                          stroke={picked ? P.selected : p.sfp ? PANEL.cageLine : PANEL.socketLine}
                          strokeWidth={picked ? 2 : 0.8}
                        />
                        {p.sfp ? (
                          <rect x={p.x + 2.5} y={p.y + 2.5} width={PORT_W - 5} height={PORT_H - 5} fill="none" stroke={PANEL.socketLine} strokeWidth={0.6} />
                        ) : (
                          <rect x={p.x + 4} y={p.bottom ? p.y + PORT_H - 2.5 : p.y} width={5} height={2.5} fill={PANEL.body} />
                        )}
                        <rect x={p.x + PORT_W / 2 - 2} y={ledY} width={4} height={1.8} rx={0.6} fill={on ? PANEL.ledOn : PANEL.ledOff} />
                      </g>
                    );
                  })}
                  {mark && <circle cx={w - 6} cy={-6} r={5} fill={MARK_COLOR[mark]} stroke={P.paper} strokeWidth={1.5} />}
                </>
              ) : (
                <>
                  <rect width={w} height={h} rx={7} fill={P.node} stroke={n.id === selected ? P.selected : P.nodeLine} strokeWidth={n.id === selected ? 2.5 : 1} />
                  <rect width={w} height={view === "wiring" ? 3 : 5} rx={2} fill={ROLE_COLOR[role] ?? ROLE_COLOR.Other} />
                  {mark ? (
                    <circle cx={w - 12} cy={view === "wiring" ? h / 2 : 17} r={5} fill={MARK_COLOR[mark]} />
                  ) : (
                    n.root && !n.core && view !== "wiring" && <circle cx={w - 12} cy={17} r={5} fill={rootColor(layout, n.root)} />
                  )}
                  <path
                    transform={view === "wiring" ? `translate(7,${h / 2 - 9}) scale(.75)` : "translate(8,11) scale(.85)"}
                    d={glyphs[kind] ?? glyphs.Other}
                    stroke={P.selected}
                    fill="none"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <text x={view === "wiring" ? 29 : 33} y={view === "wiring" ? h / 2 + 4.5 : 25} fontSize={view === "wiring" ? 12.5 : 14} fontWeight={700} fill={P.text}>
                    {name.length > (view === "wiring" ? 15 : 21) ? name.slice(0, view === "wiring" ? 14 : 20) + "…" : name}
                  </text>
                  {view !== "wiring" && detail && (
                    <text x={10} y={42} fontSize={11} fill={P.sub}>
                      {[n.sw.model, n.sw.mgmtIp || n.sw.ip].filter(Boolean).join("  ·  ").slice(0, 34)}
                    </text>
                  )}
                  {view !== "wiring" && (
                    <text x={10} y={56} fontSize={11} fill={P.sub2}>
                      {detail ? [n.sw.type || role, n.sw.vlan && `VLAN ${n.sw.vlan}`].filter(Boolean).join(" · ") : ""}
                    </text>
                  )}
                </>
              )}
              <title>
                {name} · {kind}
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
              transform={e.la.vertical ? `rotate(90 ${e.la.x} ${e.la.y})` : undefined}
              fontSize={10}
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
      {/* Legend */}
      <g transform={`translate(${PAD},${H - LEGEND_H + 6})`} fontSize={12} fill={P.sub2}>
        {layout.roots.map((r, i) => {
          const name = layout.nodes.find((n) => n.id === r)?.sw.name ?? r;
          return (
            <g key={r} transform={`translate(${i * 150},0)`}>
              <line x1={0} y1={8} x2={26} y2={8} stroke={rootColor(layout, r)} strokeWidth={3} />
              <text x={32} y={12}>
                {String(name)} links
              </text>
            </g>
          );
        })}
        <g transform={`translate(${layout.roots.length * 150},0)`}>
          <line x1={0} y1={8} x2={26} y2={8} stroke={P.neutral} strokeWidth={2} />
          <text x={32} y={12}>
            fiber
          </text>
          <line x1={80} y1={8} x2={106} y2={8} stroke={P.neutral} strokeWidth={2} strokeDasharray={copperDash} />
          <text x={112} y={12}>
            copper / other
          </text>
          {view === "panel" && (
            <g transform="translate(220,0)">
              <rect x={0} y={7} width={6} height={2.5} rx={0.8} fill={PANEL.ledOn} />
              <text x={12} y={12}>
                port cabled
              </text>
            </g>
          )}
          {marks && marks.size > 0 && (
            <g transform={`translate(${view === "panel" ? 330 : 220},0)`}>
              {(["connected", "chosen", "same"] as const).map((m, i) => (
                <g key={m} transform={`translate(${i * 130},0)`}>
                  <circle cx={5} cy={8} r={5} fill={MARK_COLOR[m]} />
                  <text x={15} y={12}>
                    {m === "connected" ? "connected" : m === "chosen" ? "chosen in Connect" : "same model"}
                  </text>
                </g>
              ))}
            </g>
          )}
        </g>
      </g>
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
