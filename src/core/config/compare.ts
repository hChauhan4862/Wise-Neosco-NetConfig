/**
 * Switch config vs inventory: a list of differences, each with the commands
 * (configure-terminal mode) that make the switch match the inventory.
 * Only what the inventory defines is compared; extra settings on the switch
 * are listed as "extra" and never removed unless chosen.
 */
import { emptyIf, ifCommandName, lenToMask, vlanRange, type DeviceConfig, type Family, type IfConfig } from "./model";
import { ifLines } from "./intended";

export type DiffKind = "missing" | "different" | "extra";
export type DiffArea = "Global" | "VLAN" | "SVI" | "Port" | "Spanning tree" | "Routing" | "DHCP";

export interface Diff {
  id: string;
  area: DiffArea;
  item: string;
  intended: string;
  actual: string;
  kind: DiffKind;
  fix: string[];
}

const AREA_ORDER: DiffArea[] = ["Global", "VLAN", "SVI", "Port", "Spanning tree", "Routing", "DHCP"];

const ipMask = (cidr: string) => {
  const [ip, len] = cidr.split("/");
  return `${ip} ${lenToMask(Number(len ?? 32))}`;
};
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));
const sameSet = (a: number[] | null, b: number[] | null) => (a === null || b === null ? a === b : a.length === b.length && a.every((x, i) => x === b[i]));

/** Factory defaults where the running-config shows nothing. */
function withDefaults(i: IfConfig | undefined, name: string, f: Family): IfConfig {
  const x = { ...(i ?? emptyIf(name)) };
  if (x.mode === null && f === "c1300") x.mode = "access";
  if (x.mode === "access" && x.accessVlan === null) x.accessVlan = 1;
  if (x.mode === "trunk" && x.nativeVlan === null) x.nativeVlan = 1;
  return x;
}

export function compareConfig(want: DeviceConfig, have: DeviceConfig): Diff[] {
  const f = want.family;
  const out: Diff[] = [];
  const add = (d: Omit<Diff, "id">) => out.push({ ...d, id: `${d.area}:${d.item}` });
  const exitL = f === "c1300" ? "exit" : "exit";

  // Global
  if (want.hostname && want.hostname !== have.hostname)
    add({ area: "Global", item: "Hostname", intended: want.hostname, actual: show(have.hostname), kind: have.hostname ? "different" : "missing", fix: [`hostname ${want.hostname}`] });
  if (want.domain && want.domain !== have.domain)
    add({ area: "Global", item: "Domain name", intended: want.domain, actual: show(have.domain), kind: have.domain ? "different" : "missing", fix: [`ip domain name ${want.domain}`] });
  const missingDns = want.dns.filter((d) => !have.dns.includes(d));
  if (missingDns.length)
    add({ area: "Global", item: "DNS servers", intended: want.dns.join(", "), actual: show(have.dns.join(", ")), kind: have.dns.length ? "different" : "missing", fix: [`ip name-server ${missingDns.join(" ")}`] });
  const missingNtp = want.ntp.filter((d) => !have.ntp.includes(d));
  if (missingNtp.length)
    add({ area: "Global", item: "NTP servers", intended: want.ntp.join(", "), actual: show(have.ntp.join(", ")), kind: have.ntp.length ? "different" : "missing", fix: missingNtp.map((n) => (f === "iosxe" ? `ntp server ${n}` : `sntp server ${n}`)) });

  // VLANs
  for (const [v, name] of [...want.vlans].sort((a, b) => a[0] - b[0])) {
    if (!have.vlans.has(v)) {
      const fix = f === "iosxe" ? [`vlan ${v}`, ...(name ? [` name ${name}`] : []), exitL] : ["vlan database", `vlan ${v}`, "exit", ...(name ? [`interface vlan ${v}`, ` name ${name}`, "exit"] : [])];
      add({ area: "VLAN", item: `VLAN ${v}`, intended: name ?? "(no name)", actual: "not on the switch", kind: "missing", fix });
    } else if (name && have.vlans.get(v) !== name) {
      const fix = f === "iosxe" ? [`vlan ${v}`, ` name ${name}`, exitL] : [`interface vlan ${v}`, ` name ${name}`, "exit"];
      add({ area: "VLAN", item: `VLAN ${v}`, intended: name, actual: have.vlans.get(v) ?? "(no name)", kind: "different", fix });
    }
  }
  for (const v of [...have.vlans.keys()].sort((a, b) => a - b))
    if (!want.vlans.has(v))
      add({
        area: "VLAN",
        item: `VLAN ${v}`,
        intended: "not in the inventory",
        actual: show(have.vlans.get(v)) === "—" ? "exists" : String(have.vlans.get(v)),
        kind: "extra",
        fix: f === "iosxe" ? [`no vlan ${v}`] : ["vlan database", `no vlan ${v}`, "exit"],
      });

  // SVIs
  for (const s of [...want.svis.values()].sort((a, b) => a.vlan - b.vlan)) {
    const h = have.svis.get(s.vlan);
    if (s.ip && h?.ip !== s.ip) {
      const head = f === "iosxe" ? `interface Vlan${s.vlan}` : `interface vlan ${s.vlan}`;
      add({
        area: "SVI",
        item: `Vlan${s.vlan} address`,
        intended: s.ip,
        actual: show(h?.ip),
        kind: h?.ip ? "different" : "missing",
        fix: [head, ` ip address ${ipMask(s.ip)}`, ...(f === "iosxe" ? [" no shutdown"] : []), exitL],
      });
    }
  }
  if (f === "c1300" && want.svis.size && have.svis.get(1)?.ip)
    add({ area: "SVI", item: "Vlan1 address", intended: "none (factory DHCP off)", actual: show(have.svis.get(1)?.ip), kind: "extra", fix: ["interface vlan 1", " no ip address dhcp", "exit"] });

  // Ports
  const ports = [...want.interfaces.values()].sort((a, b) => Number(a.name.startsWith("po")) - Number(b.name.startsWith("po")) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const w of ports) {
    const h = withDefaults(have.interfaces.get(w.name), w.name, f);
    const ww = withDefaults(w, w.name, f);
    const changes: string[] = [];
    if (ww.mode !== null && ww.mode !== h.mode) changes.push(`mode ${show(h.mode)} → ${ww.mode}`);
    if (ww.mode === "access" && ww.accessVlan !== h.accessVlan) changes.push(`VLAN ${show(h.accessVlan)} → ${ww.accessVlan}`);
    if (ww.mode === "trunk") {
      if (ww.nativeVlan !== h.nativeVlan) changes.push(`native ${show(h.nativeVlan)} → ${ww.nativeVlan}`);
      if (!sameSet(ww.allowed, h.allowed)) changes.push(`allowed ${h.allowed === null ? "all" : vlanRange(h.allowed) || "none"} → ${ww.allowed === null ? "all" : vlanRange(ww.allowed)}`);
    }
    if (ww.description && ww.description !== h.description) changes.push(`description “${show(h.description)}” → “${ww.description}”`);
    if (ww.shutdown !== h.shutdown) changes.push(ww.shutdown ? "should be shut down" : "is shut down");
    if (ww.channelGroup !== h.channelGroup && !w.name.startsWith("po")) changes.push(`port-channel ${show(h.channelGroup)} → ${show(ww.channelGroup)}`);
    if (ww.portfast && !h.portfast) changes.push("PortFast off");
    if (ww.bpduguard && !h.bpduguard) changes.push("BPDU guard off");
    if (!changes.length) continue;
    const fix = [`interface ${ifCommandName(w.name, f)}`, ...ifLines(w, f).map((l) => ` ${l}`)];
    fix.push(exitL);
    add({
      area: "Port",
      item: w.name,
      intended: describeIf(ww),
      actual: have.interfaces.has(w.name) || f === "c1300" ? describeIf(h) : "not configured",
      kind: have.interfaces.has(w.name) ? "different" : "missing",
      fix,
    });
    out[out.length - 1].actual += ` (${changes.join("; ")})`;
  }

  // Spanning tree
  if (want.stpMode && have.stpMode && want.stpMode !== have.stpMode)
    add({ area: "Spanning tree", item: "Mode", intended: want.stpMode, actual: have.stpMode, kind: "different", fix: [`spanning-tree mode ${want.stpMode}`] });
  if (want.stpPriority !== null && want.stpPriority !== have.stpPriority)
    add({
      area: "Spanning tree",
      item: "Priority",
      intended: String(want.stpPriority),
      actual: have.stpPriority === null ? "default (32768)" : String(have.stpPriority),
      kind: "different",
      fix: [f === "iosxe" ? `spanning-tree vlan 1-4094 priority ${want.stpPriority}` : `spanning-tree priority ${want.stpPriority}`],
    });

  // Routing
  if (want.ipRouting && !have.ipRouting && f === "iosxe")
    add({ area: "Routing", item: "IP routing", intended: "on", actual: "off", kind: "missing", fix: ["ip routing"] });
  if (want.defaultGateway && want.defaultGateway !== have.defaultGateway)
    add({ area: "Routing", item: "Default gateway", intended: want.defaultGateway, actual: show(have.defaultGateway), kind: have.defaultGateway ? "different" : "missing", fix: [`ip default-gateway ${want.defaultGateway}`] });

  // DHCP (IOS-XE pools)
  if (f === "iosxe")
    for (const p of want.dhcpPools)
      if (p.network && !have.dhcpPools.some((h) => h.network === p.network))
        add({
          area: "DHCP",
          item: `Pool ${p.name}`,
          intended: `${p.network} via ${p.router ?? "?"}${p.start ? ` (${p.start}–${p.end})` : ""}`,
          actual: "not on the switch",
          kind: "missing",
          fix: [`ip dhcp pool ${p.name}`, ` network ${ipMask(p.network)}`, ...(p.router ? [` default-router ${p.router}`] : []), ...(want.dns.length ? [` dns-server ${want.dns.join(" ")}`] : []), "exit"],
        });

  return out.sort((a, b) => AREA_ORDER.indexOf(a.area) - AREA_ORDER.indexOf(b.area));
}

export function describeIf(i: IfConfig): string {
  const parts: string[] = [];
  if (i.mode === "access") parts.push(`access ${i.accessVlan ?? 1}`);
  else if (i.mode === "trunk") parts.push(`trunk native ${i.nativeVlan ?? 1}, allowed ${i.allowed === null ? "all" : vlanRange(i.allowed) || "none"}`);
  else if (i.mode) parts.push(i.mode);
  else parts.push("default");
  if (i.channelGroup) parts.push(`Po${i.channelGroup}`);
  if (i.shutdown) parts.push("shutdown");
  return parts.join(", ");
}

/** The commands for the chosen differences, in a safe order (VLANs before ports). */
export function deltaCommands(diffs: Diff[]): string[] {
  return mergeBlocks([...diffs].sort((a, b) => AREA_ORDER.indexOf(a.area) - AREA_ORDER.indexOf(b.area)).flatMap((d) => d.fix));
}

/**
 * One block per context: all "vlan database" VLANs in one list, and the lines for
 * the same interface (e.g. its name and its IP address) under one header.
 * Blocks keep the position where they first appear.
 */
export function mergeBlocks(lines: string[]): string[] {
  type Block = { head: string | null; body: string[] };
  const blocks: Block[] = [];
  const byHead = new Map<string, Block>();
  let cur: Block | null = null;
  const isOpener = (l: string) => /^(interface |vlan database$|vlan \d+$|ip dhcp pool )/.test(l);
  for (const raw of lines) {
    const l = raw.replace(/\s+$/, "");
    if (cur && cur.head === "vlan database") {
      if (l === "exit") cur = null;
      else cur.body.push(l.trim());
      continue;
    }
    if (cur && /^\s/.test(l)) {
      if (!cur.body.includes(l)) cur.body.push(l);
      continue;
    }
    if (cur && (l === "exit" || l === "!")) {
      cur = null;
      continue;
    }
    cur = null;
    if (isOpener(l)) {
      let b = byHead.get(l);
      if (!b) {
        b = { head: l, body: [] };
        byHead.set(l, b);
        blocks.push(b);
      }
      cur = b;
    } else blocks.push({ head: null, body: [l] });
  }
  const out: string[] = [];
  for (const b of blocks) {
    if (b.head === null) out.push(...b.body);
    else if (b.head === "vlan database") {
      const add = b.body.filter((x) => /^vlan [\d,-]+$/.test(x)).flatMap((x) => x.slice(5).split(","));
      const other = b.body.filter((x) => !/^vlan [\d,-]+$/.test(x));
      out.push("vlan database", ...(add.length ? [`vlan ${add.join(",")}`] : []), ...other, "exit");
    } else out.push(b.head, ...b.body, "exit");
  }
  return out;
}

export interface Summary {
  hostname: string | null;
  vlans: number;
  svis: string[];
  ports: number;
  trunks: number;
  access: number;
  shutdown: number;
  lags: number[];
  gateway: string | null;
  stp: string;
}

export function summarize(c: DeviceConfig): Summary {
  const ifs = [...c.interfaces.values()].filter((i) => !i.name.startsWith("po"));
  return {
    hostname: c.hostname,
    vlans: c.vlans.size,
    svis: [...c.svis.values()].filter((s) => s.ip).map((s) => `Vlan${s.vlan} ${s.ip}`),
    ports: ifs.length,
    trunks: ifs.filter((i) => i.mode === "trunk").length,
    access: ifs.filter((i) => i.mode === "access").length,
    shutdown: ifs.filter((i) => i.shutdown).length,
    lags: [...new Set(ifs.map((i) => i.channelGroup).filter((x): x is number => x !== null))],
    gateway: c.defaultGateway,
    stp: `${c.stpMode ?? "default"}${c.stpPriority !== null ? `, priority ${c.stpPriority}` : ""}`,
  };
}

export type { Family };

// ------------------------------------------------------------------ identity

export const sameModel = (a: string, b: string) => {
  const x = a.trim().toUpperCase();
  const y = b.trim().toUpperCase();
  // Licence suffixes: C9300X-24Y-E is a C9300X-24Y.
  return x === y || x.startsWith(`${y}-`) || y.startsWith(`${x}-`);
};

export interface IdentityCheck {
  /** False = this is not the inventory switch: never apply. */
  ok: boolean;
  problems: string[];
  warnings: string[];
  /** Inventory switches with the model the switch reports. */
  candidates: string[];
}

/**
 * Is the connected switch really the inventory switch? Compares the model and
 * serial the switch reports, and its command family, with the inventory row.
 */
export function checkIdentity(
  sw: { name?: unknown; model?: unknown; serial?: unknown },
  have: { family: Family; hostname: string | null },
  identity: { model: string | null; serial: string | null },
  inventory: { name?: unknown; model?: unknown }[],
  intendedFamily: Family,
): IdentityCheck {
  const problems: string[] = [];
  const warnings: string[] = [];
  const name = String(sw.name);
  const invModel = sw.model ? String(sw.model) : "";
  if (identity.model && invModel && !sameModel(identity.model, invModel))
    problems.push(`This switch is a ${identity.model}, but ${name} in the inventory is a ${invModel}.`);
  if (have.family !== intendedFamily)
    problems.push(
      `This switch uses ${have.family === "c1300" ? "Catalyst 1300" : "IOS-XE"} commands, but ${name} is planned as ${intendedFamily === "c1300" ? "a Catalyst 1300" : "an IOS-XE (Catalyst 9300)"} switch.`,
    );
  if (identity.serial && sw.serial && String(sw.serial).trim() && identity.serial.trim().toUpperCase() !== String(sw.serial).trim().toUpperCase())
    problems.push(`Serial number ${identity.serial} differs from ${name}'s serial ${String(sw.serial)} in the inventory (a different unit?).`);
  if (have.hostname && have.hostname.toLowerCase() !== name.toLowerCase() && !/^switch[0-9a-f]{6}$/i.test(have.hostname))
    warnings.push(`The switch is named “${have.hostname}”, the inventory switch is “${name}”. Applying renames it.`);
  const candidates = identity.model
    ? inventory.filter((s) => s.model && sameModel(identity.model!, String(s.model))).map((s) => String(s.name))
    : [];
  return { ok: problems.length === 0, problems, warnings, candidates };
}
