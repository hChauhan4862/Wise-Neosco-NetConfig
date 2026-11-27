/** The topology drawing (plain SVG with fixed colours, so it also exports as a picture). */
import { memo } from "react";
import { NODE_H, NODE_W, rootColor, type Layout } from "../../core/topoLayout";

export const ROLE_COLOR: Record<string, string> = {
  "Core L3": "#c62828",
  Distribution: "#6a1b9a",
  Access: "#1565c0",
  Field: "#2e7d32",
  Other: "#546e7a",
};
const SHORT: Record<string, string> = {
  Camera: "Cam",
  "Access Reader": "Reader",
  "IP Phone": "Phone",
  "Wi-Fi AP": "AP",
  "Unmanaged Switch": "Unmgd SW",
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

/** Memoised: panning and zooming never re-render the drawing. */
export const TopologySvg = memo(function TopologySvg({
  layout,
  title,
  hover = null,
  selected = null,
  labels = false,
  onNode,
  onHover,
  palette: P = TOPO_LIGHT,
}: {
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
  const touches = (e: Layout["edges"][number]) => !focus || e.a === focus || e.b === focus;
  const linked = new Set<string>();
  if (focus) for (const e of layout.edges) if (e.a === focus || e.b === focus) linked.add(e.a).add(e.b);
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
            <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={10} fill={c.core ? P.coreCard : P.card} stroke={P.cardLine} strokeDasharray={c.core ? undefined : "5 4"} />
            <text x={c.x + 12} y={c.y + 19} fontSize={13} fontWeight={700} fill={P.cardTitle}>
              {c.name}
            </text>
          </g>
        ))}
        {/* Dimmed links first, highlighted ones on top. */}
        {[...layout.edges]
          .sort((a, b) => Number(touches(a)) - Number(touches(b)))
          .map((e) => (
            <path
              key={e.id}
              d={e.d}
              fill="none"
              stroke={rootColor(layout, e.root)}
              strokeWidth={focus && touches(e) ? 3.2 : 2}
              strokeDasharray={e.fiber ? fiberDash : copperDash}
              strokeLinejoin="round"
              opacity={touches(e) ? 1 : 0.15}
            />
          ))}
        {layout.nodes.map((n) => {
          const role = String(n.sw.role ?? "Other");
          const dim = focus && n.id !== focus && !linked.has(n.id);
          const sum = n.summary
            .slice(0, 3)
            .map((s) => `${s.count} ${SHORT[s.type] ?? s.type}`)
            .join(" · ");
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
              <rect width={NODE_W} height={NODE_H} rx={7} fill={P.node} stroke={n.id === selected ? P.selected : P.nodeLine} strokeWidth={n.id === selected ? 2.5 : 1} />
              <rect width={NODE_W} height={5} rx={2} fill={ROLE_COLOR[role] ?? ROLE_COLOR.Other} />
              {n.root && !n.core && <circle cx={NODE_W - 12} cy={17} r={5} fill={rootColor(layout, n.root)} />}
              <text x={10} y={23} fontSize={14} fontWeight={700} fill={P.text}>
                {String(n.sw.name)}
              </text>
              <text x={10} y={39} fontSize={11} fill={P.sub}>
                {[n.sw.model, n.sw.mgmtIp].filter(Boolean).join("  ·  ")}
              </text>
              <text x={10} y={54} fontSize={11} fill={P.sub2}>
                {sum || " "}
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
              paintOrder="stroke"
            >
              {e.la.text}
            </text>,
            <text key={`${e.id}b`} x={e.lb.x} y={e.lb.y} fontSize={10} fill={P.text} stroke={P.halo} strokeWidth={3} paintOrder="stroke" textAnchor="end">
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
            fiber / SFP
          </text>
          <line x1={110} y1={8} x2={136} y2={8} stroke={P.neutral} strokeWidth={2} strokeDasharray={copperDash} />
          <text x={142} y={12}>
            copper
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
    const k = Math.min(scale, 12000 / w, 12000 / h);
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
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
