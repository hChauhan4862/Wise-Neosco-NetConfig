/** The topology drawing (plain SVG with fixed colours, so it also exports as a picture). */
import { samePort } from "../../core/diagram";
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

export type DiagramView = "wiring" | "details" | "equipment";

export const PAD = 40;
const LEGEND_H = 34;

/** Memoised: panning and zooming never re-render the drawing. */
export const TopologySvg = memo(function TopologySvg({
  layout,
  title,
  hover = null,
  selected = null,
  labels = false,
  detail = true,
  mode = "details",
  portsByDevice,
  connectionMarks,
  port = "",
  onNode,
  onHover,
  palette: P = TOPO_LIGHT,
}: {
  detail?: boolean;
  mode?: DiagramView;
  portsByDevice?: ReadonlyMap<string, string[]>;
  connectionMarks?: ReadonlyMap<string, string>;
  port?: string;
  palette?: TopoPalette;
  layout: Layout;
  title?: string;
  hover?: string | null;
  selected?: string | null;
  /** Port names on every link (otherwise only for the hovered / selected switch). */
  labels?: boolean;
  onNode?: (id: string) => void;
  onHover?: (id: string | null) => void;
}) {
  const focus = hover ?? selected;
  const touches = (e: Layout["edges"][number]) =>
    !focus || (e.a === focus && (!port || samePort(e.link.aPort, port))) || (e.b === focus && (!port || samePort(e.link.bPort, port)));
  const linked = new Set<string>();
  if (focus) for (const e of layout.edges) if (touches(e)) linked.add(e.a).add(e.b);
  const W = layout.width + PAD * 2;
  const H = layout.height + PAD * 2 + LEGEND_H + (title ? 30 : 0);
  const top = PAD + (title ? 30 : 0);
  const fiberDash = undefined;
  const copperDash = "7 4";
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
          <g key={c.name}>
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
          </g>
        ))}
        {/* Dimmed links first, highlighted ones on top. */}
        {[...layout.edges]
          .sort((a, b) => Number(touches(a)) - Number(touches(b)))
          .map((e) => (
            <g key={e.id} data-edge={e.id}>
              <path d={e.d} fill="none" stroke="transparent" strokeWidth={13} />
              <path
                d={e.d}
                fill="none"
                stroke={rootColor(layout, e.root)}
                strokeWidth={focus && touches(e) ? 3.5 : mode === "wiring" ? 2.6 : 2}
                strokeDasharray={e.fiber ? fiberDash : copperDash}
                strokeLinejoin="round"
                opacity={touches(e) ? 1 : 0.2}
              />
            </g>
          ))}
        {layout.nodes.map((n) => {
          const role = String(n.sw.role ?? "Other");
          const dim = focus && n.id !== focus && !linked.has(n.id);
          const kind = n.kind ?? "Switch";
          const mark = connectionMarks?.get(n.id);
          const ports = portsByDevice?.get(n.id) ?? [];
          const equipment = mode === "equipment" && ports.length > 0;
          const markColor = mark === "connected" ? "#32b875" : mark === "comparison" ? "#555e6c" : "#a0a7b1";
          return (
            <g
              key={n.id}
              transform={`translate(${n.x},${n.y})`}
              opacity={dim ? 0.35 : 1}
              style={onNode ? { cursor: "pointer" } : undefined}
              onClick={onNode ? (ev) => (ev.stopPropagation(), onNode(n.id)) : undefined}
              onPointerEnter={onHover ? () => onHover(n.id) : undefined}
              onPointerLeave={onHover ? () => onHover(null) : undefined}
              data-node={n.id}
            >
              {mode === "equipment" && <path d={`M0 6l9-8h${NODE_W-2}v${NODE_H-2}l-7 8z`} fill={P.cardLine} stroke={P.nodeLine} />}
              <rect
                width={NODE_W}
                height={NODE_H}
                rx={7}
                fill={P.node}
                stroke={n.id === selected ? P.selected : P.nodeLine}
                strokeWidth={n.id === selected ? 2.5 : 1}
              />
              <rect width={NODE_W} height={5} rx={2} fill={ROLE_COLOR[role] ?? ROLE_COLOR.Other} />
              {mark && <circle cx={NODE_W - 12} cy={17} r={5} fill={markColor} stroke={P.node} aria-label={mark} />}
              {!mark && n.root && !n.core && <circle cx={NODE_W - 12} cy={17} r={5} fill={rootColor(layout, n.root)} />}
              <path
                transform="translate(8,11) scale(.85)"
                d={glyphs[kind] ?? glyphs.Other}
                stroke={P.selected}
                fill="none"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {equipment && ports.slice(0, 52).map((port, index) => (
                <rect key={port} x={10 + (index % 26) * 7.3} y={45 + Math.floor(index / 26) * 7} width={5.5} height={5} rx={.8}
                  fill={P.card} stroke={P.sub} data-port={port}><title>{port}</title></rect>
              ))}
              <title>
                {String(n.sw.name)} · {kind}
              </title>
              <text x={33} y={25} fontSize={14} fontWeight={700} fill={P.text}>
                {String(n.sw.name).length > 21 ? String(n.sw.name).slice(0, 20) + "…" : String(n.sw.name)}
              </text>
              {detail && mode !== "wiring" && (
                <text x={10} y={42} fontSize={11} fill={P.sub}>
                  {[n.sw.model, n.sw.mgmtIp || n.sw.ip].filter(Boolean).join("  ·  ").slice(0, 34)}
                </text>
              )}
              <text x={10} y={56} fontSize={11} fill={P.sub2}>
                {detail && mode === "details" ? [n.sw.type || role, n.sw.vlan && `VLAN ${n.sw.vlan}`].filter(Boolean).join(" · ") : ""}
              </text>
            </g>
          );
        })}
        {layout.edges
          .filter((e) => labels || (focus && touches(e)))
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
            fiber noted
          </text>
          <line x1={110} y1={8} x2={136} y2={8} stroke={P.neutral} strokeWidth={2} strokeDasharray={copperDash} />
          <text x={142} y={12}>
            other link
          </text>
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
