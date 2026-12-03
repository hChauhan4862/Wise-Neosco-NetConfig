import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { devicePorts, diagramLayout, relatedDevices } from "../../core/diagram";
import { DiagramInspector } from "../components/DiagramInspector";
import { NODE_H, NODE_W, type Layout } from "../../core/topoLayout";
import { TABLE, normKey, rowKey, type Row } from "../../core/schema";
import { saveFile } from "../../platform/native";
import { fileStamp, safeName, useApp } from "../state";
import { useFlag, useParam } from "../url";
import { PAD, ROLE_COLOR, TOPO_DARK, TOPO_LIGHT, TopologySvg, svgToPng, type TopoPalette, type DiagramView } from "../components/TopologySvg";
import { useDark } from "../theme";
import { dialogOpen, typing } from "../shortcuts";
import { connectionMark, useInventoryConnection } from "../connection";
import { RowEditor } from "../components/RowEditor";
import { useSuggestions } from "../components/suggest";
import { cascadeRename } from "../../core/lists";
import { topologySvg } from "../topoImage";

interface View {
  x: number;
  y: number;
  k: number;
}

const MIN_K = 0.05;
const MAX_K = 5;
const LEGEND = 34;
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
  const [labels, setLabels] = useFlag("labels", false);
  const [hover, setHover] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [full, setFull] = useState(false);
  const selected = selParam ? normKey(selParam) : null;
  const palette = useDark() ? TOPO_DARK : TOPO_LIGHT;

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [port, setPort] = useState("");
  const [arrange, setArrange] = useState(false);
  const [mode, setMode] = useState<DiagramView>("details");
  const [compact, setCompact] = useState(false);
  const [relation, setRelation] = useState(false);
  const [kind, setKind] = useState("");
  const [model, setModel] = useState("");
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [editor, setEditor] = useState<{ table: "switches" | "endpoints" | "locations"; row: Row | null } | null>(null);
  const suggestions = useSuggestions(site.tables);
  const connection = useInventoryConnection(site.id);
  const baseLayout = useMemo(() => diagramLayout(site.tables, site.diagramPositions, "", { compact, showAreas: true }), [site.tables, site.diagramPositions, compact]);
  const connectionMarks = useMemo(() => new Map(baseLayout.nodes.flatMap(node => {
    const mark = node.id.startsWith("endpoint:") ? null : connectionMark(connection, node.sw);
    return mark ? [[node.id, mark] as const] : [];
  })), [baseLayout, connection]);
  const layout = useMemo(() => {
    const family = relation && selected ? relatedDevices(baseLayout, selected) : null;
    const nodes = baseLayout.nodes.filter(node =>
      (!family || family.has(node.id)) &&
      (!location || baseLayout.cards[node.card].name === location) &&
      (!kind || node.kind === kind) && (!model || normKey(node.sw.model) === model) &&
      (!onlyConnected || !connection || connectionMarks.has(node.id)));
    const ids = new Set(nodes.map(node => node.id));
    const usedCards = new Set(nodes.map(node => node.card));
    const cards = baseLayout.cards.filter((card,index) =>
      (!location || card.name === location) && (usedCards.has(index) || (!family && !kind && !model && (!onlyConnected || !connection))));
    const edges = baseLayout.edges.filter(edge => ids.has(edge.a) && ids.has(edge.b));
    if (cards.length === baseLayout.cards.length) return { ...baseLayout, nodes, edges };
    // Preserve card indices for drag and inspector. Pan and fit use the visible bounds.
    return { ...baseLayout, nodes, edges, cards };
  }, [baseLayout, relation, selected, location, kind, model, onlyConnected, connection, connectionMarks]);
  const locations = baseLayout.cards.map(card => card.name);
  const kinds = [...new Set(baseLayout.nodes.map(node => node.kind).filter(Boolean))].sort();
  const models = [...new Map(baseLayout.nodes.filter(n => n.sw.model).map(n => [normKey(n.sw.model), String(n.sw.model)])).entries()].sort((a,b) => a[1].localeCompare(b[1]));
  const portsByDevice = useMemo(() => mode === "equipment" ? new Map(baseLayout.nodes
    .filter(n => !n.id.startsWith("endpoint:"))
    .map(n => [n.id, devicePorts(site.tables, n.sw.name).map(port => port.name)])) : undefined, [mode, baseLayout, site.tables]);
  const saveEditor = async (row: Row) => {
    if (!arrange || !editor) return;
    const {table, row: original} = editor;
    const change = original ? site.tables[table].map(r => r === original ? row : r) : [...site.tables[table], row];
    const tables = { ...site.tables, [table]: change };
    try {
      await app.saveSite({ ...site, tables: original ? cascadeRename(tables, table, original, row) : tables }, original ? "Before editing an area" : `Before adding to ${TABLE[table].title}`);
      if (table === "locations" && original && location === original.name) setLocation(String(row.name));
      setEditor(null);
    } catch (e) {
      app.toast((e as Error).message, "error");
    }
  };
  const moving = useRef<{ id: string; x: number; y: number; dx: number; dy: number; element: SVGGElement } | null>(null);
  const savePositions = async (diagramPositions: NonNullable<typeof site.diagramPositions>) => {
    try {
      await app.saveSite({ ...site, diagramPositions }, "Before arranging diagram");
    } catch (e) {
      app.toast((e as Error).message, "error");
    }
  };
  const bounds = useMemo(() => {
    if (!layout.cards.length || layout.cards.length === baseLayout.cards.length) return null;
    return layout.cards.reduce((r, card) => ({
      left: Math.min(r.left, card.x), top: Math.min(r.top, card.y),
      right: Math.max(r.right, card.x + card.w), bottom: Math.max(r.bottom, card.y + card.h),
    }), { left: Infinity, top: Infinity, right: 0, bottom: 0 });
  }, [layout.cards, baseLayout.cards]);
  const W = layout.width + PAD * 2;
  const H = layout.height + PAD * 2 + LEGEND;

  // ------------------------------------------------------------ view state
  // The transform is written straight to the DOM on every event (smooth at 60+ fps);
  // React state follows once per frame, only for the zoom %, the minimap and the buttons.
  const wrap = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<View>({ x: 0, y: 0, k: 1 });
  const [view, setView] = useState<View>(viewRef.current);
  const frame = useRef(0);
  const anim = useRef(0);
  /** True until the user moves or zooms: a resize then fits again. */
  const fitted = useRef(true);
  const gestureStart = useRef(1);

  const paint = (v: View) => {
    if (stage.current) stage.current.style.transform = `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.k})`;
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
    const width = bounds ? bounds.right - bounds.left + PAD * 2 : W;
    const height = bounds ? bounds.bottom - bounds.top + PAD * 2 : H;
    const k = Math.max(Number.EPSILON, Math.min(1.2, (el.clientWidth - 24) / width, (h - 12) / height));
    return { k, x: (el.clientWidth - width * k) / 2 - (bounds?.left ?? 0) * k,
      y: Math.max(12, (h - height * k) / 2) - (bounds?.top ?? 0) * k };
  }, [W, H, bounds]);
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
      x: free / 2 - (PAD + n.x + NODE_W / 2) * k,
      y: el.clientHeight * (el.clientWidth < 760 ? 0.26 : 0.5) - (PAD + n.y + NODE_H / 2) * k,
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
  const stageRef = useCallback((el: HTMLDivElement | null) => {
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
    if (arrange && element && pointers.current.size === 1) {
      moving.current = { id: element.dataset.node!, x: e.clientX, y: e.clientY, dx: 0, dy: 0, element };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (pointers.current.size === 2) {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      moving.current?.element.style.removeProperty("translate");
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
    const move = moving.current;
    if (move) {
      move.dx = (e.clientX - move.x) / viewRef.current.k;
      move.dy = (e.clientY - move.y) / viewRef.current.k;
      move.element.style.translate = move.dx + "px " + move.dy + "px";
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
    const move = moving.current;
    if (move) {
      moving.current = null;
      move.element.style.removeProperty("translate");
      const n = layout.nodes.find((n) => n.id === move.id)!;
      const c = baseLayout.cards[n.card];
      if (Math.hypot(move.dx, move.dy) * viewRef.current.k > 4) {
        fitted.current = false;
        void savePositions({ ...site.diagramPositions, [n.id]: { x: Math.max(36, n.x - c.x + move.dx), y: Math.max(36, n.y - c.y + move.dy) } });
      } else select(n.id);
      return;
    }
    if (wasPinch || d?.moved || !d) return;
    // A plain click: on a switch selects it, on the background clears the selection.
    const node = (e.target as Element).closest?.("[data-node]")?.getAttribute("data-node");
    const wire = (e.target as Element).closest("[data-edge]")?.getAttribute("data-edge");
    const edge = wire && layout.edges.find((edge) => edge.id === wire);
    if (edge) {
      select(edge.a, edge.link.aPort);
      focusNode(edge.a);
    } else {
      const pickedPort = (e.target as Element).closest("[data-port]")?.getAttribute("data-port") ?? "";
      select(node ?? null, pickedPort);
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
      Escape: () => select(null),
      ArrowLeft: () => animateTo({ ...v, x: v.x + step }, 140),
      ArrowRight: () => animateTo({ ...v, x: v.x - step }, 140),
      ArrowUp: () => animateTo({ ...v, y: v.y + step }, 140),
      ArrowDown: () => animateTo({ ...v, y: v.y - step }, 140),
    };
    const run = keys[e.key];
    if (!run || !box.current) return;
    e.preventDefault();
    fitted.current = false;
    run();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const select = (id: string | null, chosenPort = "") => {
    if (!id) setRelation(false);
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

  const exportDiagram = async (format: "png" | "pdf") => {
    const svg = topologySvg(site.tables, `${site.info.name} – diagram`, site.diagramPositions, { mode, compact });
    if (!svg) return;
    try {
      const png = await svgToPng(svg, 2);
      const name = `${safeName(site.info.name)}_diagram_${fileStamp()}.${format}`;
      if (format === "png") await saveFile(name, png, "image/png");
      else {
        const { jsPDF } = await import("jspdf");
        const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
        const width = header.getUint32(16);
        const height = header.getUint32(20);
        const scale = Math.min(1120 / width, 790 / height);
        const pdf = new jsPDF({ orientation: width >= height ? "landscape" : "portrait", unit: "pt",
          format: [width * scale + 32, height * scale + 32], compress: true });
        pdf.addImage(png, "PNG", 16, 16, width * scale, height * scale);
        await saveFile(name, new Uint8Array(pdf.output("arraybuffer")), "application/pdf");
      }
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
      <div className="toolbar">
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
        <select aria-label="Device type" value={kind} onChange={e => { select(null); fitted.current = true; setKind(e.target.value); }}>
          <option value="">All types</option>{kinds.map(option => <option key={option}>{option}</option>)}
        </select>
        <select aria-label="Device model" value={model} onChange={e => { select(null); fitted.current = true; setModel(e.target.value); }}>
          <option value="">All models</option>{models.map(([key,name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        {connection && <label className="check"><input type="checkbox" checked={onlyConnected} onChange={e => { select(null); setOnlyConnected(e.target.checked); }} /> Connected model</label>}
        <select aria-label="Diagram view" value={mode} onChange={e => setMode(e.target.value as DiagramView)}>
          <option value="details">Full information</option><option value="wiring">Wiring</option><option value="equipment">Equipment (3D style)</option>
        </select>
        <label className="check"><input type="checkbox" checked={compact} onChange={e => { fitted.current = true; setCompact(e.target.checked); }} /> Compact</label>
        {selected && <button aria-pressed={relation} onClick={() => {
          fitted.current = true;
          if (!relation) { setLocation(""); setKind(""); setModel(""); setOnlyConnected(false); }
          setRelation(!relation);
        }}>{relation ? "Show whole site" : "Show related devices"}</button>}
        <label className="check">
          <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Port names on all links
        </label>
        <span className="grow" />
        <span className="muted small topo-stats">
          {layout.nodes.length} devices · {linkCount} links{unlinked ? ` · ${unlinked} without a link` : ""}
        </span>
        <button aria-pressed={arrange} onClick={() => {setArrange(!arrange); setEditor(null);}}>
          {arrange ? "Done editing" : "Edit diagram"}
        </button>
        {arrange && !!Object.keys(site.diagramPositions ?? {}).length && (
          <button onClick={() => void savePositions({})}>Restore automatic layout</button>
        )}
        {arrange && <>
          <select aria-label="Add to diagram" value="" onChange={e => {
            const table = e.target.value as "switches" | "endpoints" | "locations";
            if (table) setEditor({table, row:null});
          }}>
            <option value="">Add…</option><option value="switches">Managed device</option><option value="endpoints">Endpoint</option><option value="locations">Area</option>
          </select>
          {site.tables.locations.some(row => row.name === location) && <button onClick={() => setEditor({table:"locations",row:site.tables.locations.find(row => row.name === location)!})}>Edit area</button>}
        </>}
        <button onClick={() => void exportDiagram("png")}>Export PNG</button>
        <button onClick={() => void exportDiagram("pdf")}>Export PDF</button>
      </div>
      <div className={`topo-wrap${full ? " is-full" : ""}`} ref={wrap}>
        {layout.cards.length === 0 ? (
          <div className="empty">No areas or devices match this view.</div>
        ) : (
          <div
            ref={canvasRef}
            className="topo-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={(e) => {
              moving.current?.element.style.removeProperty("translate");
              moving.current = null;
              endPointer(e);
              drag.current = null;
            }}
            onDoubleClick={onDoubleClick}
            tabIndex={0}
          >
            <div ref={stageRef} className="topo-stage" style={{ width: W, height: H }}>
              <TopologySvg
                layout={layout}
                mode={mode}
                portsByDevice={portsByDevice}
                connectionMarks={connectionMarks}
                hover={selected ? null : hover}
                selected={selected}
                port={port}
                detail={view.k >= 0.52}
                labels={labels || view.k >= 1.6}
                onHover={setHover}
                palette={palette}
              />
            </div>
          </div>
        )}
        {layout.cards.length > 0 && (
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
                  setLocation(""); setKind(""); setModel(""); setOnlyConnected(false);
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
            editable={arrange}
            device={sel.sw}
            endpoint={sel.id.startsWith("endpoint:")}
            port={port}
            onPort={setPort}
            onClose={() => select(null)}
            onFocus={() => focusNode(sel.id)}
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
      {arrange && editor && <RowEditor key={editor.table} def={TABLE[editor.table]} row={editor.row}
        existing={new Set(site.tables[editor.table].filter(row => row !== editor.row).map(row => rowKey(TABLE[editor.table], row)))}
        suggest={suggestions} onClose={() => setEditor(null)} onSave={row => void saveEditor(row)} />}
    </section>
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
            width={Math.max(2, NODE_W * m)}
            height={Math.max(1.5, NODE_H * m)}
            fill={ROLE_COLOR[String(n.sw.role ?? "Other")] ?? ROLE_COLOR.Other}
          />
        ))}
        <rect x={vx} y={vy} width={vw} height={vh} fill={P.selected} fillOpacity={0.1} stroke={P.selected} strokeWidth={1.5} />
      </svg>
    </div>
  );
}
