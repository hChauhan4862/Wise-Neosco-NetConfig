/** IPv4 helpers and cell parsing. */
import type { CellValue, Column } from "./schema";

export function ipToInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export function intToIp(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}

export interface Cidr {
  network: number;
  prefix: number;
  mask: number;
}

export function parseCidr(s: string): Cidr | null {
  const m = /^([\d.]+)\/(\d{1,2})$/.exec(s.trim());
  if (!m) return null;
  const ip = ipToInt(m[1]);
  const prefix = Number(m[2]);
  if (ip === null || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return { network: (ip & mask) >>> 0, prefix, mask };
}

export function inCidr(ip: string, c: Cidr): boolean {
  const n = ipToInt(ip);
  return n !== null && ((n & c.mask) >>> 0) === c.network;
}

export function cidrOverlap(a: Cidr, b: Cidr): boolean {
  const mask = a.prefix < b.prefix ? a.mask : b.mask;
  return ((a.network & mask) >>> 0) === ((b.network & mask) >>> 0);
}

/** "10,20,30-35" → set of VLAN ids, or an error message. */
export function parseVlanList(s: string): number[] | string {
  const out: number[] = [];
  for (const part of s.split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!m) return `“${part}” is not a VLAN number or range`;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b > 4094 || a > b) return `“${part}” is outside 1–4094`;
    if (b - a > 4094) return `“${part}” is too large`;
    for (let v = a; v <= b; v++) out.push(v);
  }
  return out;
}

export const MAC_RE = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$|^([0-9a-f]{4}\.){2}[0-9a-f]{4}$/i;

const YES = ["yes", "y", "true", "1", "x", "✓"];
const NO = ["no", "n", "false", "0", ""];

/**
 * Turn raw input (Excel cell or form text) into the column's value.
 * Returns the value plus a problem message when the input does not fit.
 */
export function parseCell(col: Column, raw: unknown): { value: CellValue; problem?: string } {
  if (raw === null || raw === undefined) return { value: col.type === "bool" ? false : null };
  if (typeof raw === "object" && raw !== null) {
    // ExcelJS rich text / hyperlink / formula result
    const o = raw as { text?: unknown; result?: unknown; richText?: { text: string }[] };
    if (o.richText) raw = o.richText.map((r) => r.text).join("");
    else if (o.result !== undefined) raw = o.result;
    else if (o.text !== undefined) raw = o.text;
    else raw = String(raw);
  }
  const text = String(raw).trim();
  switch (col.type) {
    case "bool": {
      if (typeof raw === "boolean") return { value: raw };
      const t = text.toLowerCase();
      if (YES.includes(t)) return { value: true };
      if (NO.includes(t)) return { value: false };
      return { value: false, problem: `${col.header}: “${text}” is not Yes or No` };
    }
    case "int": {
      if (text === "") return { value: null };
      const n = Number(text);
      if (!Number.isInteger(n)) return { value: text, problem: `${col.header}: “${text}” is not a whole number` };
      if (col.key.toLowerCase().includes("vlan") && (n < 1 || n > 4094))
        return { value: n, problem: `${col.header}: VLAN ${n} is outside 1–4094` };
      return { value: n };
    }
    case "number": {
      if (text === "") return { value: null };
      const n = Number(text);
      if (!Number.isFinite(n) || n < 0) return { value: text, problem: `${col.header}: “${text}” is not a number` };
      return { value: n };
    }
    case "enum": {
      if (text === "") return { value: null };
      const hit = col.options?.find((o) => o.toLowerCase() === text.toLowerCase());
      if (hit) return { value: hit };
      return { value: text, problem: `${col.header}: “${text}” is not one of ${col.options?.join(", ")}` };
    }
    case "ip":
      if (text === "") return { value: null };
      return ipToInt(text) === null
        ? { value: text, problem: `${col.header}: “${text}” is not an IPv4 address` }
        : { value: text };
    case "cidr":
      if (text === "") return { value: null };
      return parseCidr(text) === null
        ? { value: text, problem: `${col.header}: “${text}” is not a subnet like 10.1.10.0/24` }
        : { value: text };
    case "vlanlist": {
      if (text === "") return { value: null };
      const r = parseVlanList(text);
      return typeof r === "string" ? { value: text, problem: `${col.header}: ${r}` } : { value: text.replace(/\s+/g, "") };
    }
    case "password":
      // Keep exactly what was typed, but numbers from Excel come back as numbers.
      return { value: raw === "" ? null : String(raw) };
    default:
      return { value: text === "" ? null : text };
  }
}
