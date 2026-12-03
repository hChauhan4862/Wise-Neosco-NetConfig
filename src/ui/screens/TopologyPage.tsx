import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { diagramLayout, endpointId, lineOf, removeDevice, vlanMembers, type DeviceStyle, type WireSpacing } from "../../core/diagram";
import { DiagramInspector } from "../components/DiagramInspector";
import { CableDialog } from "../components/CableDialog";
import { Popover } from "../components/Popover";
import { MarkFilter } from "../components/MarkDot";
import { RowEditor } from "../components/RowEditor";
import { useSuggestions } from "../components/suggest";
import { NODE_H, NODE_W, type Layout } from "../../core/topoLayout";
import { ENDPOINT_TYPES, TABLE, blankRow, normKey, rowKey, type Row } from "../../core/schema";
import { saveFile } from "../../platform/native";
import { fileStamp, safeName, useApp } from "../state";
import { setParams, useFlag, useParam } from "../url";
import { LegendSwatch, PAD, ROLE_COLOR, TOPO_DARK, TOPO_LIGHT, TopologySvg, legendItems, svgToPng, type TopoPalette } from "../components/TopologySvg";
import { useDark } from "../theme";
import { MOD, dialogOpen, typing } from "../shortcuts";
import { svgToPdf, topologySvg } from "../topoImage";
import { markOf, useConnected, type Mark } from "../connection";
import { confirmDialog } from "../dialog";

/** How devices are drawn. */
const DEVICE_STYLES: { id: DeviceStyle; label: string; help: string }[] = [
  { id: "compact", label: "Compact", help: "Icon and name only: the most devices on screen" },
  { id: "detailed", label: "Detailed", help: "Name, model, IP and VLAN" },
  { id: "panel", label: "Panel", help: "Switches as their real front panel: each cable ends at its port, LEDs show cabled ports" },
  { id: "full", label: "Panel + details", help: "Front panel with the switch details beside it" },
];
const SPACINGS: { id: WireSpacing; label: string; help: string }[] = [
  { id: "tight", label: "Tight", help: "Least room: fits more on screen" },
  { id: "normal", label: "Normal", help: "Room between parallel cables" },
  { id: "wide", label: "Wide", help: "Most room between devices and cables: easiest to follow, best for printing" },
];

const LEGEND_KEY = "wise-neosco-netconfig.diagram-legend";
function useLegendOpen(): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(LEGEND_KEY) !== "0";
    } catch {
      return true;
    }
  });
  return [
    open,
    (v: boolean) => {
      setOpen(v);
      try {
        localStorage.setItem(LEGEND_KEY, v ? "1" : "0");
      } catch {
        /* private mode */
      }
    },
  ];
}

interface View {
  x: number;
  y: number;
  k: number;
}

const MIN_K = 0.05;
const MAX_K = 5;
const PANEL_W = 440;
const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));

/**
 * A wheel event from a trackpad (two-finger swipe or pinch) rather than a mouse wheel.
 * Mouse wheels send whole "ticks" (deltaMode lines/pages, or ±100/120 px, legacy wheelDelta ±120);
 * trackpads send small pixel deltas, often fractional, often with a sideways part.
 */
function fromTrackpad(e: WheelEvent): boolean {
  if (e.deltaMode !== 0) return false;
  if (e.deltaX !== 0) return true;
  if (!Number.isInteger(e.deltaY)) return true;
  const legacy = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  if (legacy) return Math.abs(legacy) % 120 !== 0 && Math.abs(e.deltaY) < 50;
  return Math.abs(e.deltaY) < 50;
}

export function TopologyPage() {
  const app = useApp();
  const site = app.site!;
  const [location, setLocation] = useParam("loc", "");
  const [selParam, setSelParam] = useParam("sel", "");
  const [noLabels, setNoLabels] = useFlag("nolabels", false);
  const labels = !noLabels;
  const [hover, setHover] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [full, setFull] = useState(false);
  const selected = selParam ? normKey(selParam) : null;
  const palette = useDark() ? TOPO_DARK : TOPO_LIGHT;

  const t = site.tables;
  const [size, setSize] = useState({ w: 0, h: 0 });
  // How it is drawn, and what is shown (kept in the URL, like the other pages).
  const [viewParam, setViewParam] = useParam("dev", "detailed");
  const device: DeviceStyle = DEVICE_STYLES.some((v) => v.id === viewParam) ? (viewParam as DeviceStyle) : "detailed";
  const [spacingParam, setSpacing] = useParam("wires", "normal");
  const spacing: WireSpacing = SPACINGS.some((v) => v.id === spacingParam) ? (spacingParam as WireSpacing) : "normal";
  const [legendOpen, setLegendOpen] = useLegendOpen();
  const [hideEndpoints, setHideEndpoints] = useFlag("noep", false);
  const [hiddenParam, setHidden] = useParam("hide", "");
  const hiddenKinds = useMemo(() => new Set(hiddenParam.split(",").filter(Boolean)), [hiddenParam]);
  const [vlanParam, setVlan] = useParam("vlan", "");
  const [onlyConn, setOnlyConn] = useFlag("conn", false);
  const [lineParam, setLine] = useParam("line", "");
  const conn = useConnected(site.id);
  const [editing, setEditing] = useState(false);
  const arrange = editing;
  /**
   * Edit mode: where devices were dragged to, not saved yet. "Done" saves every move as one
   * History version; each step of the draft can be undone with Ctrl/⌘ Z while editing.
   */
  const [draft, setDraft] = useState<{ positions: NonNullable<typeof site.diagramPositions>; moved: Set<string>; steps: NonNullable<typeof site.diagramPositions>[] } | null>(null);
  const positions = draft?.positions ?? site.diagramPositions;
  /** Edit mode: a device type picked from "Add", waiting for a click where it goes. */
  const [placing, setPlacing] = useState<{ table: "switches" | "endpoints"; type: string } | null>(null);
  const [adding, setAdding] = useState<{ table: "switches" | "endpoints" | "locations"; row: Row; at?: { x: number; y: number } } | null>(null);
  const [cable, setCable] = useState<{ a: string; aPort: string; b: string; bPort: string } | null>(null);
  const suggest = useSuggestions(t);

  // Every device once (for the filter lists and the counts), whatever is filtered out.
  const all = useMemo(() => diagramLayout(t), [t]);
  const kinds = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of all.nodes) m.set(n.kind ?? "Switch", (m.get(n.kind ?? "Switch") ?? 0) + 1);
    return [...m].sort((a, b) => (a[0] === "Switch" ? -1 : b[0] === "Switch" ? 1 : a[0].localeCompare(b[0])));
  }, [all]);
  const line = lineParam && all.nodes.some((n) => n.id === lineParam) ? lineParam : "";
  const only = useMemo(() => {
    if (!line && !hiddenKinds.size && !(onlyConn && conn)) return null;
    const family = line ? lineOf(t, line) : null;
    return new Set(
      all.nodes
        .filter((n) => (!family || family.has(n.id)) && !hiddenKinds.has(n.kind ?? "Switch") && (!(onlyConn && conn) || (!n.id.startsWith("endpoint:") && markOf(conn, n.sw))))
        .map((n) => n.id),
    );
  }, [all, t, line, hiddenKinds, onlyConn, conn]);
  const opts = useMemo(() => ({ device, spacing, hideEndpoints, only, emptyAreas: true }), [device, spacing, hideEndpoints, only]);
  const layout = useMemo(() => diagramLayout(t, positions, location, opts), [t, positions, location, opts]);
  const marks = useMemo(() => {
    const m = new Map<string, Mark>();
    if (conn) for (const n of layout.nodes) if (!n.id.startsWith("endpoint:")) {
      const k = markOf(conn, n.sw);
      if (k) m.set(n.id, k);
    }
    return m;
  }, [layout, conn]);
  const vlans = useMemo(() => [...new Set(t.vlans.map((v) => Number(v.vlan)).filter(Boolean))].sort((a, b) => a - b), [t.vlans]);
  const vlan = Number(vlanParam) || 0;
  const highlight = useMemo(() => (vlan ? vlanMembers(t, vlan) : null), [t, vlan]);
  const locations = useMemo(
    () => [...new Set([...t.locations.map((l) => String(l.name ?? "")), ...[...t.switches, ...t.endpoints].map((r) => String(r.location || "(no location)"))].filter(Boolean))],
    [t],
  );
  const [port, setPort] = useState("");
  const moving = useRef<{ id: string; x: number; y: number; dx: number; dy: number; elements: SVGGElement[] } | null>(null);
  /** A change of layout in the draft (a move, or the automatic layout). */
  const draftMove = (next: NonNullable<typeof site.diagramPositions>, ids: string[]) =>
    setDraft((d) => ({
      positions: next,
      moved: new Set([...(d?.moved ?? []), ...ids]),
      steps: [...(d?.steps ?? []), d?.positions ?? site.diagramPositions ?? {}],
    }));
  /** Save the draft as one History version. Returns the saved site (or the current one). */
  const commitDraft = async () => {
    if (!draft) return site;
    const n = draft.moved.size;
    const auto = !Object.keys(draft.positions).length;
    setDraft(null);
    try {
      return await app.saveSite(
        { ...site, diagramPositions: draft.positions },
        auto ? "Before going back to the automatic layout" : `Before moving ${n} device${n === 1 ? "" : "s"} in the diagram`,
      );
    } catch (e) {
      app.toast((e as Error).message, "error");
      return site;
    }
  };
  // Leaving the page keeps the moves.
  const commitRef = useRef(commitDraft);
  commitRef.current = commitDraft;
  useEffect(() => () => void commitRef.current(), []);
  // While editing, Ctrl/⌘ Z steps back through the unsaved moves first (before the app's undo).
  useEffect(() => {
    if (!draft) return;
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "z" || typing(e) || dialogOpen()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setDraft((d) => {
        if (!d || !d.steps.length) return null;
        const positions = d.steps[d.steps.length - 1];
        const steps = d.steps.slice(0, -1);
        return steps.length ? { ...d, positions, steps } : null;
      });
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [draft]);
  const W = layout.width + PAD * 2;
  const H = layout.height + PAD * 2;

  // ------------------------------------------------------------ view state
  // The transform is written straight to the DOM on every event (smooth at 60+ fps);
  // React state follows once per frame, only for the zoom %, the minimap and the buttons.
  const wrap = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  /** The pan / zoom group inside the screen-sized SVG (only what is on screen gets painted). */
  const stage = useRef<SVGGElement | null>(null);
  const viewRef = useRef<View>({ x: 0, y: 0, k: 1 });
  const [view, setView] = useState<View>(viewRef.current);
  const frame = useRef(0);
  const anim = useRef(0);
  /** True until the user moves or zooms: a resize then fits again. */
  const fitted = useRef(true);
  const gestureStart = useRef(1);

  const paint = (v: View) => {
    stage.current?.setAttribute("transform", `translate(${v.x} ${v.y}) scale(${v.k})`);
  };
  const apply = useCallback((v: View) => {
    viewRef.current = v;
    paint(v);
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        setView(viewRef.current);
      });
  }, []);
  const stopAnim = () => {
    cancelAnimationFrame(anim.current);
    anim.current = 0;
  };
  /** A change made by the user: stops any animation and the automatic fit. */
  const user = (v: View) => {
    stopAnim();
    fitted.current = false;
    apply(v);
  };
  const animateTo = useCallback(
    (t: View, ms = 320) => {
      cancelAnimationFrame(anim.current);
      const from = viewRef.current;
      const t0 = performance.now();
      const step = (now: number) => {
        const p = Math.min(1, (now - t0) / ms);
        const e = 1 - Math.pow(1 - p, 3);
        apply({ k: from.k * Math.pow(t.k / from.k, e), x: from.x + (t.x - from.x) * e, y: from.y + (t.y - from.y) * e });
        anim.current = p < 1 ? requestAnimationFrame(step) : 0;
      };
      anim.current = requestAnimationFrame(step);
    },
    [apply],
  );

  const fitView = useCallback((): View => {
    const el = box.current;
    if (!el) return viewRef.current;
    // Room at the bottom for the zoom bar, so it never covers the legend.
    const h = el.clientHeight - 64;
    const k = Math.max(Number.EPSILON, Math.min(1.2, (el.clientWidth - 24) / W, (h - 12) / H));
    return { k, x: (el.clientWidth - W * k) / 2, y: Math.max(12, (h - H * k) / 2) };
  }, [W, H]);
  const fit = useCallback(
    (animated = true) => {
      fitted.current = true;
      if (animated) animateTo(fitView());
      else {
        stopAnim();
        apply(fitView());
      }
    },
    [animateTo, apply, fitView],
  );

  useLayoutEffect(() => {
    if (fitted.current) fit(false);
  }, [fit]);

  const zoomAt = (factor: number, cx: number, cy: number, animated = false) => {
    const v = viewRef.current;
    const k = clampK(v.k * factor);
    const f = k / v.k;
    const t = { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
    fitted.current = false;
    if (animated) animateTo(t, 180);
    else user(t);
  };
  const center = () => [(box.current?.clientWidth ?? 0) / 2, (box.current?.clientHeight ?? 0) / 2] as const;

  /** Zoom to one switch, centred in the free part of the canvas (left of the details panel). */
  const focusNode = (id: string) => {
    const n = layout.nodes.find((x) => x.id === id);
    const el = box.current;
    if (!n || !el) return;
    const k = clampK(Math.max(viewRef.current.k, 1));
    const free = el.clientWidth > PANEL_W * 1.8 ? el.clientWidth - PANEL_W : el.clientWidth;
    fitted.current = false;
    animateTo({
      k,
      x: free / 2 - (PAD + n.x + (n.w ?? NODE_W) / 2) * k,
      y: el.clientHeight * (el.clientWidth < 760 ? 0.26 : 0.5) - (PAD + n.y + (n.h ?? NODE_H) / 2) * k,
    });
  };

  const pendingFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (pendingFocus.current && layout.nodes.some((n) => n.id === pendingFocus.current)) {
      focusNode(pendingFocus.current);
      pendingFocus.current = null;
    }
  }, [layout]);

  // Callback refs: listeners are (re)attached whenever the canvas mounts.
  const stageRef = useCallback((el: SVGGElement | null) => {
    stage.current = el;
    if (el) paint(viewRef.current);
  }, []);
  const handlers = useRef({ wheel: (_: WheelEvent) => {}, gesture: (_: Event, _phase: string) => {} });
  const detach = useRef<(() => void) | null>(null);
  const canvasRef = useCallback((el: HTMLDivElement | null) => {
    detach.current?.();
    detach.current = null;
    box.current = el;
    if (!el) return;
    const wheel = (e: WheelEvent) => handlers.current.wheel(e);
    const gs = (e: Event) => handlers.current.gesture(e, "start");
    const gc = (e: Event) => handlers.current.gesture(e, "change");
    const ge = (e: Event) => handlers.current.gesture(e, "end");
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    // passive: false, so preventDefault stops the browser zooming or scrolling the page.
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", gs, { passive: false });
    el.addEventListener("gesturechange", gc, { passive: false });
    el.addEventListener("gestureend", ge, { passive: false });
    detach.current = () => {
      ro.disconnect();
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", gs);
      el.removeEventListener("gesturechange", gc);
      el.removeEventListener("gestureend", ge);
    };
  }, []);

  useEffect(() => {
    if (fitted.current && size.w) fit(false);
  }, [size, fit]);

  const local = (x: number, y: number) => {
    const r = box.current!.getBoundingClientRect();
    return [x - r.left, y - r.top] as const;
  };

  // Mouse wheel: zoom at the pointer. Trackpad: two-finger swipe pans, pinch zooms
  // (Chrome, Edge and Firefox send a pinch as wheel + ctrlKey). Ctrl/⌘ + wheel always zooms.
  handlers.current.wheel = (e: WheelEvent) => {
    e.preventDefault();
    const px = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? (box.current?.clientHeight ?? 800) : 1;
    const dx = e.deltaX * px;
    const dy = e.deltaY * px;
    const pad = fromTrackpad(e);
    const [cx, cy] = local(e.clientX, e.clientY);
    if (e.ctrlKey || e.metaKey) {
      // Pinch: deltas are small and follow the fingers; ctrl + mouse wheel: one step per tick.
      const step = pad ? Math.max(-60, Math.min(60, dy)) * 0.011 : Math.sign(dy) * 0.18;
      zoomAt(Math.exp(-step), cx, cy);
      return;
    }
    if (pad) {
      if (e.shiftKey && dx === 0) user({ ...viewRef.current, x: viewRef.current.x - dy });
      else user({ ...viewRef.current, x: viewRef.current.x - dx, y: viewRef.current.y - dy });
      return;
    }
    if (e.shiftKey) {
      user({ ...viewRef.current, x: viewRef.current.x - (dx || dy) });
      return;
    }
    zoomAt(Math.exp(-Math.sign(dy) * Math.min(0.35, Math.max(0.12, Math.abs(dy) * 0.0016))), cx, cy);
  };
  // Safari and the macOS desktop app: pinch arrives as WebKit gesture events
  // (scale is relative to the zoom when the pinch started).
  handlers.current.gesture = (e: Event, phase: string) => {
    e.preventDefault();
    const g = e as Event & { scale: number; clientX: number; clientY: number };
    if (phase === "start") {
      stopAnim();
      gestureStart.current = viewRef.current.k;
      return;
    }
    if (phase === "end") return;
    const [px, py] = local(g.clientX, g.clientY);
    const v = viewRef.current;
    const k = clampK(gestureStart.current * g.scale);
    const f = k / v.k;
    user({ k, x: px - (px - v.x) * f, y: py - (py - v.y) * f });
  };

  // One pointer drags (pans); two pointers pinch-zoom and pan (touchscreens, tablets).
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; mx: number; my: number } | null>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const pinchState = () => {
    const [a, b] = [...pointers.current.values()];
    const [mx, my] = local((a.x + b.x) / 2, (a.y + b.y) / 2);
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx, my };
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    stopAnim();
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const element = (e.target as Element).closest<SVGGElement>("[data-node]");
    // Edit mode: from a device's + handle, or from a port on a front panel, drag a new cable.
    const handle = (e.target as Element).closest("[data-handle]");
    const fromPort = editing && (device === "panel" || device === "full") ? (e.target as Element).closest("[data-port]")?.getAttribute("data-port") : null;
    if (editing && element && (handle || fromPort) && pointers.current.size === 1) {
      const [x, y] = toDrawing(e.clientX, e.clientY);
      wiring.current = { from: element.dataset.node!, port: fromPort ?? "" };
      setRubber({ x1: x, y1: y, x2: x, y2: y });
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }
    if (arrange && element && pointers.current.size === 1) {
      // End devices hanging under a switch move with it: dragging one of them drags the switch.
      const id = layout.nodes.find((n) => n.id === element.dataset.node)?.anchor ?? element.dataset.node!;
      const svg = element.ownerSVGElement;
      const ids = [id, ...layout.nodes.filter((n) => n.anchor === id).map((n) => n.id)];
      const elements = ids.map((k) => svg?.querySelector<SVGGElement>(`[data-node="${CSS.escape(k)}"]`)).filter((x): x is SVGGElement => !!x);
      moving.current = { id, x: e.clientX, y: e.clientY, dx: 0, dy: 0, elements };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (pointers.current.size === 2) {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      for (const el of moving.current?.elements ?? []) el.style.removeProperty("translate");
      moving.current = null;
      pinch.current = pinchState();
      drag.current = null;
      return;
    }
    drag.current = { x: e.clientX, y: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size >= 2) {
      const now = pinchState();
      const prev = pinch.current;
      pinch.current = now;
      const v = viewRef.current;
      const k = clampK(v.k * (now.dist / prev.dist));
      const f = k / v.k;
      // Zoom around the previous midpoint, then follow the midpoint (two-finger pan).
      user({ k, x: now.mx - (prev.mx - v.x) * f, y: now.my - (prev.my - v.y) * f });
      return;
    }
    if (wiring.current) {
      const [x, y] = toDrawing(e.clientX, e.clientY);
      setRubber((r) => r && { ...r, x2: x, y2: y });
      return;
    }
    const move = moving.current;
    if (move) {
      move.dx = (e.clientX - move.x) / viewRef.current.k;
      move.dy = (e.clientY - move.y) / viewRef.current.k;
      for (const el of move.elements) el.style.translate = move.dx + "px " + move.dy + "px";
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    d.moved = true;
    user({ ...viewRef.current, x: d.vx + dx, y: d.vy + dy });
  };
  const endPointer = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const wasPinch = pinch.current !== null || pointers.current.size > 1;
    endPointer(e);
    const d = drag.current;
    drag.current = null;
    if (wiring.current) {
      const w = wiring.current;
      wiring.current = null;
      setRubber(null);
      // What is under the pointer (the captured canvas is the event target).
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const to = under?.closest("[data-node]")?.getAttribute("data-node");
      const toPort = under?.closest("[data-port]")?.getAttribute("data-port") ?? "";
      if (to && to !== w.from) setCable({ a: w.from, aPort: w.port, b: to, bPort: toPort });
      else if (to !== w.from) app.toast("Drop the cable on another device.");
      return;
    }
    const move = moving.current;
    if (move) {
      moving.current = null;
      for (const el of move.elements) el.style.removeProperty("translate");
      const n = layout.nodes.find((n) => n.id === move.id)!;
      const c = layout.cards[n.card];
      if (Math.hypot(move.dx, move.dy) * viewRef.current.k > 4) {
        fitted.current = false;
        draftMove({ ...positions, [n.id]: { x: Math.max(30, n.x - c.x + move.dx), y: Math.max(30, n.y - c.y + move.dy) } }, [n.id]);
      } else select(n.id);
      return;
    }
    if (wasPinch || d?.moved || !d) return;
    if (placing) {
      const [x, y] = toDrawing(e.clientX, e.clientY);
      const card = layout.cards.find((c) => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
      const row: Row = { ...blankRow(TABLE[placing.table]), location: card && card.name !== "(no location)" ? card.name : null };
      if (placing.table === "endpoints") row.type = placing.type;
      else row.role = placing.type === "Core L3" ? "Core L3" : "Access";
      setAdding({ table: placing.table, row, at: card ? { x: x - card.x - 20, y: y - card.y - 14 } : undefined });
      setPlacing(null);
      return;
    }
    // A plain click: on a switch selects it, on the background clears the selection.
    const node = (e.target as Element).closest?.("[data-node]")?.getAttribute("data-node");
    const wire = (e.target as Element).closest("[data-edge]")?.getAttribute("data-edge");
    const edge = wire && layout.edges.find((edge) => edge.id === wire);
    if (edge) {
      select(edge.a, edge.link.aPort);
      focusNode(edge.a);
    } else {
      select(node ?? null, (node && (e.target as Element).closest("[data-port]")?.getAttribute("data-port")) || "");
      if (node && size.w < 760) focusNode(node);
    }
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    const node = (e.target as Element).closest?.("[data-node]")?.getAttribute("data-node");
    if (node) focusNode(node);
    else fit();
  };

  // Keys work on the whole page (not only once the drawing has focus), never while typing.
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e) || dialogOpen()) return;
    const v = viewRef.current;
    const step = e.shiftKey ? 240 : 80;
    const keys: Record<string, () => void> = {
      "+": () => zoomAt(1.25, ...center(), true),
      "=": () => zoomAt(1.25, ...center(), true),
      "-": () => zoomAt(0.8, ...center(), true),
      "0": () => fit(),
      f: () => selected && focusNode(selected),
      F: () => selected && focusNode(selected),
      Escape: () => (placing ? setPlacing(null) : select(null)),
      e: () => toggleEdit(),
      E: () => toggleEdit(),
      l: () => selected && toggleLine(selected),
      L: () => selected && toggleLine(selected),
      c: () => selected && !selected.startsWith("endpoint:") && connectTo(selected),
      C: () => selected && !selected.startsWith("endpoint:") && connectTo(selected),
      Delete: () => editing && selected && void deleteDevice(selected),
      Backspace: () => editing && selected && void deleteDevice(selected),
      "1": () => setDevice("compact"),
      "2": () => setDevice("detailed"),
      "3": () => setDevice("panel"),
      "4": () => setDevice("full"),
      p: () => setNoLabels(labels),
      P: () => setNoLabels(labels),
      ArrowLeft: () => animateTo({ ...v, x: v.x + step }, 140),
      ArrowRight: () => animateTo({ ...v, x: v.x - step }, 140),
      ArrowUp: () => animateTo({ ...v, y: v.y + step }, 140),
      ArrowDown: () => animateTo({ ...v, y: v.y - step }, 140),
    };
    const run = keys[e.key];
    if (!run || (!box.current && e.key.toLowerCase() !== "e")) return;
    // Digits and P change the drawing; arrows, zoom and selection need it on screen.
    e.preventDefault();
    fitted.current = false;
    run();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  /** Screen point → drawing coordinates (the space the layout uses). */
  const toDrawing = (cx: number, cy: number) => {
    const [x, y] = local(cx, cy);
    const v = viewRef.current;
    return [(x - v.x) / v.k - PAD, (y - v.y) / v.k - PAD] as const;
  };
  const wiring = useRef<{ from: string; port: string } | null>(null);
  const [rubber, setRubber] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const toggleEdit = () => {
    if (editing) void commitDraft();
    setEditing((v) => !v);
    setPlacing(null);
  };
  const setDevice = (d: DeviceStyle) => {
    fitted.current = true;
    setViewParam(d === "detailed" ? "" : d);
  };
  const toggleLine = (id: string) => {
    fitted.current = true;
    setLine(line === id ? "" : id);
  };
  const connectTo = (id: string) => {
    const row = rowOf(id);
    if (row) setParams({ page: "connect", sw: String(row.name), sel: null }, { push: true });
  };
  const rowOf = (id: string) => all.nodes.find((n) => n.id === id)?.sw;
  /** Save a data change. Unsaved moves are saved first, as their own version. */
  const save = async (tables: typeof t, reason: string, nextPositions?: NonNullable<typeof site.diagramPositions>) => {
    try {
      const base = await commitDraft();
      await app.saveSite({ ...base, tables, diagramPositions: nextPositions ?? base.diagramPositions }, reason);
      return true;
    } catch (e) {
      app.toast((e as Error).message, "error");
      return false;
    }
  };
  const addRow = async (r: Row) => {
    if (!adding) return;
    const { table, at } = adding;
    const id = table === "endpoints" ? endpointId(r.name) : normKey(r.name);
    const next = at && table !== "locations" ? { ...positions, [id]: { x: Math.max(30, at.x), y: Math.max(30, at.y) } } : positions;
    if (await save({ ...t, [table]: [...t[table], r] }, `Before adding ${table === "locations" ? "area" : ""} ${String(r.name)} in the diagram`.replace("  ", " "), next)) {
      setAdding(null);
      if (table !== "locations") select(id);
    }
  };
  const deleteDevice = async (id: string) => {
    const row = rowOf(id);
    if (!row) return;
    const endpoint = id.startsWith("endpoint:");
    const cables = all.edges.filter((e) => e.a === id || e.b === id).length;
    const ok = await confirmDialog(
      `Delete ${String(row.name)}?${!endpoint ? " Its port rows go with it." : ""}${cables ? ` ${cables} cable(s) to it are unplugged at the other end.` : ""} Undo (Ctrl/⌘ Z) brings it back.`,
      { title: "Delete device", okText: "Delete", danger: true },
    );
    if (!ok) return;
    const next = { ...positions };
    delete next[id];
    if (await save(removeDevice(t, row, endpoint), `Before deleting ${String(row.name)} in the diagram`, next)) select(null);
  };

  const select = (id: string | null, chosenPort = "") => {
    setSelParam(id ?? "");
    setPort(chosenPort);
  };
  const find = (q: string, exact: boolean) => {
    const k = normKey(q);
    if (!k) return null;
    return (
      layout.nodes.find((n) => normKey(n.sw.name) === k) ??
      (exact ? null : layout.nodes.find((n) => [n.sw.name, n.sw.model, n.sw.ip, n.sw.mgmtIp, n.sw.location].some((v) => normKey(v).includes(k))))
    );
  };
  const goTo = (q: string, exact: boolean) => {
    const n = find(q, exact);
    if (!n) return false;
    select(n.id);
    focusNode(n.id);
    return true;
  };

  // Fullscreen for the drawing only.
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === wrap.current && !!wrap.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen?.().catch(() => app.toast("Full screen is not available here.", "error"));
  };

  /** Export what is on screen: the same view, density, location and filters. */
  const exportAs = async (format: "png" | "pdf") => {
    const svg = topologySvg(t, `${site.info.name} – diagram${location ? ` – ${location}` : ""}`, positions, { ...opts, location, labels, emptyAreas: false });
    if (!svg) return app.toast("Nothing to export in this view.", "error");
    const name = `${safeName(site.info.name)}_diagram_${fileStamp()}.${format}`;
    try {
      if (format === "png") await saveFile(name, await svgToPng(svg, 2), "image/png");
      else await saveFile(name, await svgToPdf(svg), "application/pdf");
    } catch (e) {
      app.toast((e as Error).message, "error");
    }
  };

  const sel = layout.nodes.find((n) => n.id === selected);
  const linkCount = layout.edges.length;
  const linked = new Set(layout.edges.flatMap((e) => [e.a, e.b]));
  const unlinked = layout.nodes.filter((n) => !linked.has(n.id)).length;
  const canFull = typeof document !== "undefined" && !!document.fullscreenEnabled;

  return (
    <section className="page topo-page fill">
      <div className="toolbar topo-toolbar">
        <div className="seg-group">
          <span className="seg-label">Devices</span>
          <div className="seg" role="radiogroup" aria-label="How devices are drawn">
            {DEVICE_STYLES.map((v, i) => (
              <button key={v.id} role="radio" aria-checked={device === v.id} className={device === v.id ? "active" : ""} title={`${v.help} (${i + 1})`} onClick={() => setDevice(v.id)}>
                {v.label}
              </button>
            ))}
          </div>
        </div>
        <Popover label="Cables" title="Port names on cables and room between cables" active={!labels || spacing !== "normal"}>
          {() => (
            <div className="filter-pop">
              <label className="check" title="Port names at both ends of every cable (P)">
                <input type="checkbox" checked={labels} onChange={(e) => setNoLabels(!e.target.checked)} /> Port names on cables <kbd>P</kbd>
              </label>
              <b className="small">Spacing</b>
              <div className="seg" role="radiogroup" aria-label="Room between cables">
                {SPACINGS.map((v) => (
                  <button
                    key={v.id}
                    role="radio"
                    aria-checked={spacing === v.id}
                    className={spacing === v.id ? "active" : ""}
                    title={v.help}
                    onClick={() => {
                      fitted.current = true;
                      setSpacing(v.id === "normal" ? "" : v.id);
                    }}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
              <span className="muted small">Wide leaves the most room between cables: easiest to follow on paper.</span>
            </div>
          )}
        </Popover>
        <select
          value={location}
          onChange={(e) => {
            fitted.current = true;
            select(null);
            setLocation(e.target.value);
          }}
          aria-label="Location"
        >
          <option value="">All locations</option>
          {locations.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <input
          className="search"
          list="diagram-devices"
          placeholder="Find device, model, IP or location…"
          aria-label="Find device"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            // Picking from the suggestion list jumps straight to it.
            if (find(e.target.value, true)) goTo(e.target.value, true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !goTo(search, false)) app.toast(`No device matches “${search}”.`, "error");
          }}
        />
        <datalist id="diagram-devices">
          {layout.nodes.map((n) => (
            <option key={n.id} value={String(n.sw.name)} />
          ))}
        </datalist>
        <Popover label="Show" title="Which devices, and a VLAN to highlight" active={hiddenKinds.size > 0 || hideEndpoints || !!vlan}>
          {() => (
            <div className="filter-pop">
              <b className="small">Devices</b>
              {kinds.map(([k, n]) => (
                <label key={k} className="check">
                  <input
                    type="checkbox"
                    checked={!hiddenKinds.has(k)}
                    onChange={(e) => {
                      const next = new Set(hiddenKinds);
                      if (e.target.checked) next.delete(k);
                      else next.add(k);
                      fitted.current = true;
                      setHidden([...next].join(","));
                    }}
                  />
                  {k} <span className="muted">{n}</span>
                </label>
              ))}
              <label className="check" title="Endpoints are left out; each switch shows how many it has">
                <input type="checkbox" checked={hideEndpoints} onChange={(e) => ((fitted.current = true), setHideEndpoints(e.target.checked))} /> Switches only (count endpoints)
              </label>
              <hr />
              <label>
                <b className="small">Highlight a VLAN</b>
                <select value={vlanParam} onChange={(e) => setVlan(e.target.value)}>
                  <option value="">None</option>
                  {vlans.map((v) => (
                    <option key={v} value={v}>
                      {v} {String(t.vlans.find((x) => Number(x.vlan) === v)?.name ?? "")}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </Popover>
        <MarkFilter c={conn} on={onlyConn} set={(v) => ((fitted.current = true), setOnlyConn(v))} count={all.nodes.filter((n) => !n.id.startsWith("endpoint:") && markOf(conn, n.sw)).length} />
        <span className="grow" />
        <span className="muted small topo-stats">
          {layout.nodes.length} devices · {linkCount} links{unlinked ? ` · ${unlinked} without a link` : ""}
        </span>
        <Popover label="Export" title="Save this view as a picture or PDF">
          {(close) => (
            <>
              <button role="menuitem" onClick={() => (close(), void exportAs("png"))}>
                <b>PNG picture</b>
                <span className="muted small">For chat and documents</span>
              </button>
              <button role="menuitem" onClick={() => (close(), void exportAs("pdf"))}>
                <b>PDF</b>
                <span className="muted small">Sharp at any zoom, for printing</span>
              </button>
            </>
          )}
        </Popover>
        <button className={editing ? "primary" : ""} aria-pressed={editing} onClick={toggleEdit} title={editing ? "Save the moves and leave edit mode (E)" : "Edit mode: add, move, connect and delete devices (E)"}>
          {editing ? (draft ? "Done · save moves" : "Done editing") : "Edit"}
        </button>
      </div>
      {editing && (
        <div className="topo-editbar">
          <b>Editing</b>
          <span className="muted small">
            {placing
              ? `Click inside an area to place the new ${placing.type.toLowerCase()} (Esc cancels).`
              : draft
                ? `${draft.moved.size} device${draft.moved.size === 1 ? "" : "s"} moved, not saved yet · ${MOD} Z steps back · Done saves them as one History version`
                : "Drag devices to move them · drag from ⊕ (or a port on a front panel) to another device to add a cable · select a device to edit or delete it"}
          </span>
          <span className="grow" />
          {draft && (
            <button onClick={() => setDraft(null)} title="Put the moved devices back where they were">
              Discard moves
            </button>
          )}
          <Popover label="+ Device" title="Add a device, then click where it goes">
            {(close) => (
              <>
                <button role="menuitem" onClick={() => (close(), setPlacing({ table: "switches", type: "Switch" }))}>
                  <b>Switch</b>
                </button>
                <hr />
                {ENDPOINT_TYPES.map((ty) => (
                  <button key={ty} role="menuitem" onClick={() => (close(), setPlacing({ table: "endpoints", type: ty }))}>
                    {ty}
                  </button>
                ))}
              </>
            )}
          </Popover>
          <button onClick={() => setAdding({ table: "locations", row: blankRow(TABLE.locations) })}>+ Area</button>
          {!!Object.keys(positions ?? {}).length && (
            <button onClick={() => draftMove({}, Object.keys(positions ?? {}))} title="Forget where devices were dragged to">
              Automatic layout
            </button>
          )}
        </div>
      )}
      {line && (
        <div className="banner info topo-line">
          <span>
            Showing <b>{String(rowOf(line)?.name ?? "")}</b> with its parents and children ({layout.nodes.length} devices).
          </span>
          <button onClick={() => setLine("")}>Show everything</button>
        </div>
      )}
      <div className={`topo-wrap${full ? " is-full" : ""}`} ref={wrap}>
        <div className="topo-view">
        {layout.nodes.length === 0 ? (
          <div className="empty">
            {only ? "No device matches the filters." : "No devices in this view."}{" "}
            {!editing && <button onClick={toggleEdit}>Edit the diagram</button>}
          </div>
        ) : (
          <div
            ref={canvasRef}
            className={`topo-canvas${placing ? " placing" : ""}${editing ? " editing" : ""}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={(e) => {
              for (const el of moving.current?.elements ?? []) el.style.removeProperty("translate");
              moving.current = null;
              endPointer(e);
              drag.current = null;
            }}
            onDoubleClick={onDoubleClick}
            tabIndex={0}
          >
            {/* A screen-sized SVG with the drawing in a transformed group: the browser paints only
                the visible part. (A drawing-sized element scaled with CSS is one huge layer, which
                browsers paint in tiles and leave partly blank on large sites.) */}
            <svg className="topo-screen" width="100%" height="100%">
              <g ref={stageRef}>
              <rect className="topo-sheet" width={W} height={H} rx={6} />
              <TopologySvg
                layout={layout}
                hover={selected || rubber ? null : hover}
                selected={selected}
                port={port}
                detail={view.k >= 0.52}
                labels={labels}
                onHover={setHover}
                palette={palette}
                device={device}
                marks={marks}
                highlight={highlight}
                editing={editing}
                legend={false}
              />
              {rubber && (
                <g className="topo-rubber">
                  <line x1={PAD + rubber.x1} y1={PAD + rubber.y1} x2={PAD + rubber.x2} y2={PAD + rubber.y2} />
                </g>
              )}
              </g>
            </svg>
          </div>
        )}
        {layout.nodes.length > 0 && (
          <>
            <div className="topo-hint muted small">
              Pinch or scroll to zoom · drag or two-finger swipe to move · double-click a device to zoom to it · <kbd>?</kbd> keys
            </div>
            <div className="topo-zoom">
              <button onClick={() => zoomAt(0.8, ...center(), true)} aria-label="Zoom out" title="Zoom out (−)">
                −
              </button>
              <input
                type="range"
                aria-label="Zoom"
                min={Math.log(Math.min(view.k, MIN_K))}
                max={Math.log(MAX_K)}
                step={0.01}
                value={Math.log(view.k)}
                onChange={(e) => zoomAt(Math.exp(Number(e.target.value)) / viewRef.current.k, ...center())}
              />
              <button onClick={() => zoomAt(1.25, ...center(), true)} aria-label="Zoom in" title="Zoom in (+)">
                +
              </button>
              <button className="topo-pct" onClick={() => zoomAt(1 / viewRef.current.k, ...center(), true)} title="Actual size">
                {Math.round(view.k * 100)}%
              </button>
              <button
                onClick={() => {
                  select(null);
                  setLocation("");
                  fit();
                }}
                title="Fit everything (0)"
              >
                Fit site
              </button>
              {canFull && (
                <button
                  onClick={toggleFull}
                  aria-label={full ? "Exit full screen" : "Full screen"}
                  title={full ? "Exit full screen" : "Full screen"}
                >
                  {full ? "⤡" : "⤢"}
                </button>
              )}
            </div>
            <Minimap layout={layout} W={W} H={H} view={view} size={size} palette={palette} onMove={(v) => user(v)} />
          </>
        )}
        {sel && (
          <DiagramInspector
            key={site.id + sel.id}
            device={sel.sw}
            endpoint={sel.id.startsWith("endpoint:")}
            port={port}
            onPort={setPort}
            onClose={() => select(null)}
            onFocus={() => focusNode(sel.id)}
            editing={editing}
            line={line === sel.id}
            onLine={() => toggleLine(sel.id)}
            onConnect={() => connectTo(sel.id)}
            onDelete={() => void deleteDevice(sel.id)}
            onSelect={(id, p) => {
              select(id, p);
              if (layout.nodes.some((n) => n.id === id)) focusNode(id);
              else {
                pendingFocus.current = id;
                setLocation("");
              }
            }}
          />
        )}
        </div>
        <DiagramLegend layout={layout} device={device} marks={marks} palette={palette} open={legendOpen} onToggle={() => setLegendOpen(!legendOpen)} />
      </div>
      {adding && (
        <RowEditor
          def={TABLE[adding.table]}
          row={adding.row}
          adding
          existing={new Set(t[adding.table].map((r) => rowKey(TABLE[adding.table], r)))}
          suggest={suggest}
          onClose={() => setAdding(null)}
          onSave={(r) => void addRow(r)}
        />
      )}
      {cable && rowOf(cable.a) && rowOf(cable.b) && (
        <CableDialog
          tables={t}
          a={{ row: rowOf(cable.a)!, endpoint: cable.a.startsWith("endpoint:"), port: cable.aPort }}
          b={{ row: rowOf(cable.b)!, endpoint: cable.b.startsWith("endpoint:"), port: cable.bPort }}
          onClose={() => setCable(null)}
          onSave={async (tables, what) => {
            if (await save(tables, `Before connecting ${what}`)) setCable(null);
          }}
        />
      )}
    </section>
  );
}

/** What the colours, lines, LEDs and icons mean, under the drawing. */
function DiagramLegend({
  layout,
  device,
  marks,
  palette: P,
  open,
  onToggle,
}: {
  layout: Layout;
  device: DeviceStyle;
  marks: ReadonlyMap<string, Mark>;
  palette: TopoPalette;
  open: boolean;
  onToggle: () => void;
}) {
  const groups = useMemo(() => legendItems(layout, device, marks), [layout, device, marks]);
  return (
    <div className={`topo-legend${open ? "" : " closed"}`}>
      <button className="topo-legend-toggle" aria-expanded={open} onClick={onToggle} title={open ? "Hide the legend" : "Show what the colours and icons mean"}>
        Legend {open ? "▾" : "▸"}
      </button>
      {open &&
        groups.map((g) => (
          <div key={g.title} className="topo-legend-group">
            <b>{g.title}</b>
            {g.items.map((it, i) => (
              <span key={i} className="topo-legend-item">
                <svg width={26} height={14} aria-hidden style={{ background: it.type === "icon" ? undefined : P.paper }}>
                  <LegendSwatch item={it} color={P.selected} />
                </svg>
                {it.label}
              </span>
            ))}
          </div>
        ))}
    </div>
  );
}

/** Overview of the whole drawing with the visible area; click or drag to move there. */
function Minimap({
  layout,
  W,
  H,
  view,
  size,
  palette: P,
  onMove,
}: {
  layout: Layout;
  W: number;
  H: number;
  view: View;
  size: { w: number; h: number };
  palette: TopoPalette;
  onMove: (v: View) => void;
}) {
  const m = Math.min(190 / W, 130 / H);
  const mw = W * m;
  const mh = H * m;
  const vx = (-view.x / view.k) * m;
  const vy = (-view.y / view.k) * m;
  const vw = (size.w / view.k) * m;
  const vh = (size.h / view.k) * m;
  // Everything visible already: the map adds nothing.
  if (!size.w || (vx <= 0 && vy <= 0 && vx + vw >= mw && vy + vh >= mh)) return null;
  const go = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const wx = (e.clientX - r.left) / m;
    const wy = (e.clientY - r.top) / m;
    onMove({ k: view.k, x: size.w / 2 - wx * view.k, y: size.h / 2 - wy * view.k });
  };
  return (
    <div className="topo-mini" onPointerDown={(e) => e.stopPropagation()}>
      <svg
        width={mw}
        height={mh}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          go(e);
        }}
        onPointerMove={(e) => e.buttons & 1 && go(e)}
      >
        <rect width={mw} height={mh} fill={P.paper} />
        {layout.cards.map((c) => (
          <rect
            key={c.name}
            x={(PAD + c.x) * m}
            y={(PAD + c.y) * m}
            width={c.w * m}
            height={c.h * m}
            rx={2}
            fill={c.core ? P.coreCard : P.card}
            stroke={P.cardLine}
            strokeWidth={0.5}
          />
        ))}
        {layout.nodes.map((n) => (
          <rect
            key={n.id}
            x={(PAD + n.x) * m}
            y={(PAD + n.y) * m}
            width={Math.max(2, (n.w ?? NODE_W) * m)}
            height={Math.max(1.5, (n.h ?? NODE_H) * m)}
            fill={ROLE_COLOR[String(n.sw.role ?? "Other")] ?? ROLE_COLOR.Other}
          />
        ))}
        <rect x={vx} y={vy} width={vw} height={vh} fill={P.selected} fillOpacity={0.1} stroke={P.selected} strokeWidth={1.5} />
      </svg>
    </div>
  );
}
