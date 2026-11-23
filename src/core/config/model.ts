/**
 * A switch configuration in a comparable form: what the switch runs (parsed
 * from `show running-config`) and what the inventory says it should run.
 */

export type Family = "c1300" | "iosxe";

export interface IfConfig {
  /** Short lower-case name: gi1/0/5, te1/0/13, twe1/0/1, po1. */
  name: string;
  description: string | null;
  /** null = not set on the switch (factory default). */
  mode: "access" | "trunk" | "routed" | null;
  accessVlan: number | null;
  nativeVlan: number | null;
  /** Allowed VLANs on a trunk; null = all. */
  allowed: number[] | null;
  shutdown: boolean;
  channelGroup: number | null;
  portfast: boolean;
  bpduguard: boolean;
  /** a.b.c.d/len for routed ports. */
  ip: string | null;
}

export interface SviConfig {
  vlan: number;
  /** a.b.c.d/len */
  ip: string | null;
  shutdown: boolean;
}

export interface DhcpPool {
  name: string;
  /** a.b.c.d/len */
  network: string | null;
  router: string | null;
  /** Range handed out (inventory only); the rest of the subnet is excluded. */
  start?: string | null;
  end?: string | null;
}

export interface DeviceConfig {
  family: Family;
  hostname: string | null;
  domain: string | null;
  /** VLAN id → name (null = no name). VLAN 1 is left out. */
  vlans: Map<number, string | null>;
  svis: Map<number, SviConfig>;
  interfaces: Map<string, IfConfig>;
  defaultGateway: string | null;
  routes: { prefix: string; nextHop: string }[];
  stpMode: string | null;
  stpPriority: number | null;
  ipRouting: boolean;
  dns: string[];
  ntp: string[];
  dhcpPools: DhcpPool[];
  users: string[];
}

export function emptyConfig(family: Family): DeviceConfig {
  return {
    family,
    hostname: null,
    domain: null,
    vlans: new Map(),
    svis: new Map(),
    interfaces: new Map(),
    defaultGateway: null,
    routes: [],
    stpMode: null,
    stpPriority: null,
    ipRouting: false,
    dns: [],
    ntp: [],
    dhcpPools: [],
    users: [],
  };
}

export function emptyIf(name: string): IfConfig {
  return {
    name,
    description: null,
    mode: null,
    accessVlan: null,
    nativeVlan: null,
    allowed: null,
    shutdown: false,
    channelGroup: null,
    portfast: false,
    bpduguard: false,
    ip: null,
  };
}

// ------------------------------------------------------------------ names

const PREFIXES: [RegExp, string][] = [
  [/^(twentyfivegig(abit)?e(thernet)?|twe|tw)$/i, "twe"],
  [/^(tengig(abit)?e(thernet)?|te)$/i, "te"],
  [/^(gig(abit)?e(thernet)?|gi|g)$/i, "gi"],
  [/^(fastethernet|fa|f)$/i, "fa"],
  [/^(fortygig(abit)?e(thernet)?|fo)$/i, "fo"],
  [/^(hundredgig(abit)?e(thernet)?|hu)$/i, "hu"],
  [/^(port-channel|po)$/i, "po"],
  [/^(vlan|vl)$/i, "vlan"],
];

/** Any Cisco interface name → short form: "TenGigabitEthernet1/0/1" → "te1/0/1", "Port-channel 1" → "po1". */
export function shortIf(name: string): string | null {
  const m = /^([a-z-]+?)\s*(\d+(?:\/\d+)*)$/i.exec(name.trim());
  if (!m) return null;
  const p = PREFIXES.find(([re]) => re.test(m[1]));
  return p ? `${p[1]}${m[2]}` : null;
}

const LONG: Record<string, string> = {
  gi: "GigabitEthernet",
  te: "TenGigabitEthernet",
  twe: "TwentyFiveGigE",
  fa: "FastEthernet",
  fo: "FortyGigabitEthernet",
  hu: "HundredGigE",
  po: "Port-channel",
};

/** The name to type after `interface` on this family. */
export function ifCommandName(short: string, family: Family): string {
  const m = /^([a-z]+)(.*)$/.exec(short)!;
  if (m[1] === "po") return family === "c1300" ? `port-channel ${m[2]}` : `Port-channel${m[2]}`;
  if (family === "c1300") return short;
  return `${LONG[m[1]] ?? m[1]}${m[2]}`;
}

/** "10,20,30-32" → [10,20,30,31,32]. */
export function vlanIds(s: string | null | undefined): number[] {
  const out = new Set<number>();
  for (const part of String(s ?? "").replace(/\s/g, "").split(",")) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let v = a; v <= b && v <= 4094; v++) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

/** [10,11,12,20] → "10-12,20". */
export function vlanRange(ids: number[]): string {
  const s = [...new Set(ids)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > i ? `${s[i]}-${s[j]}` : `${s[i]}`);
    i = j;
  }
  return out.join(",");
}

export function maskToLen(mask: string): number | null {
  const parts = mask.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !(p >= 0 && p <= 255))) return null;
  const bits = parts.map((p) => p.toString(2).padStart(8, "0")).join("");
  return /^1*0*$/.test(bits) ? bits.indexOf("0") < 0 ? 32 : bits.indexOf("0") : null;
}

export function lenToMask(len: number): string {
  const n = len === 0 ? 0 : (0xffffffff << (32 - len)) >>> 0;
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}
