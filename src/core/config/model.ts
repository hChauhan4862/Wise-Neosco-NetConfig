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

