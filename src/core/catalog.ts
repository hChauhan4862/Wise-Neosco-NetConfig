/**
 * Built-in hardware models (port layouts from Cisco data sheets) and the
 * port-layout format used in the Models sheet:
 *   "gi1/0/1-24 poe; te1/0/1-4 sfp"
 * Each group: interface prefix + unit/slot + first-last, then optional flags
 * `sfp` (optical cage) and `poe`.
 */
import { normKey, type Row } from "./schema";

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

