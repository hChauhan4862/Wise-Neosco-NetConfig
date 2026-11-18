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

