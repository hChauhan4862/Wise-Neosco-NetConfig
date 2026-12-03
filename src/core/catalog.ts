/**
 * Built-in hardware models (port layouts from Cisco data sheets) and the
 * port-layout format used in the Models sheet:
 *   "gi1/0/1-24 poe; te1/0/1-4 sfp"
 * Each group: interface prefix + unit/slot + first-last, then optional flags
 * `sfp` (optical cage) and `poe`.
 */
import { normKey, type Row } from "./schema";
import { MORE_MODELS, faceOf } from "./hardware";

export interface PortGroup {
  prefix: string;
  first: number;
  last: number;
  sfp: boolean;
  poe: boolean;
}

export function parseLayout(spec: unknown): PortGroup[] | string {
  if (typeof spec !== "string" || !spec.trim()) return [];
  const out: PortGroup[] = [];
  for (const part of spec.split(";").map((p) => p.trim()).filter(Boolean)) {
    const m = /^([a-z]+)\s*((?:\d+\/)*)(\d+)\s*-\s*(\d+)\s*(.*)$/i.exec(part) ?? /^([a-z]+)\s*((?:\d+\/)*)(\d+)()\s*(.*)$/i.exec(part);
    if (!m) return `“${part}” is not like gi1/0/1-24 poe`;
    const first = Number(m[3]);
    const last = m[4] ? Number(m[4]) : first;
    if (last < first) return `“${part}”: the range goes backwards`;
    const flags = m[5].toLowerCase().split(/[\s,]+/).filter(Boolean);
    const bad = flags.find((f) => f !== "sfp" && f !== "poe");
    if (bad) return `“${part}”: unknown flag “${bad}” (use sfp and/or poe)`;
    out.push({ prefix: m[1].toLowerCase(), first, last, sfp: flags.includes("sfp"), poe: flags.includes("poe") });
  }
  return out;
}

/** Short interface prefix: GigabitEthernet1/0/5 → gi, TenGigabitEthernet → te, TwentyFiveGigE → twe. */
export function splitPort(port: string): { prefix: string; index: number } | null {
  const m = /^([a-z-]+?)\s*((?:\d+\/)*)(\d+)$/i.exec(port.trim());
  if (!m) return null;
  const p = m[1].toLowerCase();
  const prefix =
    p.startsWith("twentyfive") || p === "twe" || p === "tw"
      ? "twe"
      : p.startsWith("ten") || p === "te"
        ? "te"
        : p.startsWith("gig") || p === "gi" || p === "g"
          ? "gi"
          : p.startsWith("fast") || p === "fa"
            ? "fa"
            : p.startsWith("forty") || p === "fo"
              ? "fo"
              : p.startsWith("hundred") || p === "hu"
                ? "hu"
                : p.startsWith("port-channel") || p === "po"
                  ? "po"
                  : p;
  return { prefix, index: Number(m[3]) };
}

export function groupOf(layout: PortGroup[], port: string): PortGroup | null {
  const s = splitPort(port);
  if (!s) return null;
  return layout.find((g) => g.prefix === s.prefix && s.index >= g.first && s.index <= g.last) ?? null;
}

export function describeLayout(layout: PortGroup[]): string {
  return layout.map((g) => `${g.prefix}${g.first}-${g.last}${g.sfp ? " (SFP)" : ""}`).join(", ");
}

// ------------------------------------------------------------------ catalog

const c1300 = (model: string, ports: string, poe: number | null): Row => ({
  model,
  kind: "Switch",
  vendor: "Cisco",
  ports,
  poeBudget: poe,
  console: "USB-C",
  notes: "Catalyst 1300",
});

export const CATALOG: Row[] = [
  { model: "C9300X-24Y", kind: "Switch", vendor: "Cisco", ports: "twe1/0/1-24 sfp", poeBudget: null, console: "RJ45", notes: "Catalyst 9300X, 24× 25G SFP28. Add network-module ports (e.g. te1/1/1-8 sfp) if fitted." },
  { model: "C9300X-48HX", kind: "Switch", vendor: "Cisco", ports: "te1/0/1-48 poe", poeBudget: null, console: "RJ45", notes: "Catalyst 9300X, 48× mGig UPoE+. Add network-module ports if fitted." },
  c1300("C1300-24XTS", "te1/0/1-12; te1/0/13-24 sfp", null),
  c1300("C1300-24XT", "te1/0/1-20; te1/0/21-24 sfp", null),
  c1300("C1300-24XS", "te1/0/1-24 sfp", null),
  c1300("C1300-12XS", "te1/0/1-12 sfp", null),
  c1300("C1300-48FP-4X", "gi1/0/1-48 poe; te1/0/1-4 sfp", 740),
  c1300("C1300-48P-4X", "gi1/0/1-48 poe; te1/0/1-4 sfp", 375),
  c1300("C1300-48T-4X", "gi1/0/1-48; te1/0/1-4 sfp", null),
  c1300("C1300-24FP-4X", "gi1/0/1-24 poe; te1/0/1-4 sfp", 370),
  c1300("C1300-24P-4X", "gi1/0/1-24 poe; te1/0/1-4 sfp", 195),
  c1300("C1300-24T-4X", "gi1/0/1-24; te1/0/1-4 sfp", null),
  c1300("C1300-48FP-4G", "gi1/0/1-48 poe; gi1/0/49-52 sfp", 740),
  c1300("C1300-48P-4G", "gi1/0/1-48 poe; gi1/0/49-52 sfp", 375),
  c1300("C1300-48T-4G", "gi1/0/1-48; gi1/0/49-52 sfp", null),
  c1300("C1300-24FP-4G", "gi1/0/1-24 poe; gi1/0/25-28 sfp", 370),
  c1300("C1300-24P-4G", "gi1/0/1-24 poe; gi1/0/25-28 sfp", 195),
  c1300("C1300-24T-4G", "gi1/0/1-24; gi1/0/25-28 sfp", null),
  c1300("C1300-16FP-2G", "gi1/0/1-16 poe; gi1/0/17-18 sfp", 240),
  c1300("C1300-16P-2G", "gi1/0/1-16 poe; gi1/0/17-18 sfp", 120),
  c1300("C1300-16T-2G", "gi1/0/1-16; gi1/0/17-18 sfp", null),
  c1300("C1300-8FP-2G", "gi1/0/1-8 poe; gi1/0/9-10 sfp", 120),
  c1300("C1300-8P-2G", "gi1/0/1-8 poe; gi1/0/9-10 sfp", 67),
  c1300("C1300-8T-2G", "gi1/0/1-8; gi1/0/9-10 sfp", null),
  // Other well-known Cisco switches (front panels in the diagram, port layouts for the inventory).
  ...MORE_MODELS.map((m) => ({
    model: m.model,
    kind: "Switch",
    vendor: "Cisco",
    ports: m.ports,
    poeBudget: m.poe,
    console: faceOf(m.model).console === "usbc" ? "USB-C" : "RJ45",
    notes: m.notes,
  })),
];

/** Known model, ignoring licence suffixes (C9300X-24Y-E → C9300X-24Y). */
export function catalogModel(model: unknown): Row | null {
  const k = normKey(model);
  if (!k) return null;
  return CATALOG.find((m) => normKey(m.model) === k) ?? CATALOG.find((m) => k.startsWith(normKey(m.model) + "-")) ?? null;
}
