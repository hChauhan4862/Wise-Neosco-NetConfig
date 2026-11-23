/**
 * What a switch should run, built from the inventory (the Excel data):
 * hostname, VLANs, SVIs / management IP, ports, port-channels, spanning tree,
 * DHCP pools for VLANs it routes, DNS / NTP / domain.
 * ACLs and routes are only described in Policies, so they are listed as notes.
 */
import { normKey, type Row, type SiteInfo, type Tables } from "../schema";
import { parseCidr, intToIp, ipToInt } from "../net";
import { emptyConfig, emptyIf, ifCommandName, lenToMask, shortIf, vlanIds, vlanRange, type DeviceConfig, type Family, type IfConfig } from "./model";

export interface Intended {
  sw: Row;
  config: DeviceConfig;
  /** Things the generator cannot do from the data (TODO policies, custom ports…). */
  notes: string[];
  /** By design this switch keeps its factory configuration (e.g. field ring switches). */
  factoryDefault: boolean;
}

export function familyOf(model: unknown): Family {
  return /^C9[23]\d\d/i.test(String(model ?? "")) ? "iosxe" : "c1300";
}

const toInt = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export function intendedFor(t: Tables, info: Partial<SiteInfo>, switchName: string): Intended | null {
  const sw = t.switches.find((s) => normKey(s.name) === normKey(switchName));
  if (!sw) return null;
  const family = familyOf(sw.model);
  const cfg = emptyConfig(family);
  const notes: string[] = [];
  const name = String(sw.name);
  cfg.hostname = name;
  // Field switches without a management IP run factory default by design: nothing to push.
  if (String(sw.role ?? "") === "Field" && !sw.mgmtIp)
    return { sw, config: cfg, notes: ["Factory default by design (field switch without a management IP): nothing to configure."], factoryDefault: true };
  cfg.domain = info.domain || null;
  cfg.dns = String(info.dns ?? "").split(/[\s,;]+/).filter(Boolean);
  cfg.ntp = String(info.ntp ?? "").split(/[\s,;]+/).filter(Boolean);
  cfg.stpMode = family === "iosxe" ? "rapid-pvst" : "rstp";
  cfg.stpPriority = toInt(sw.stpPriority);

  const vlanRow = new Map(t.vlans.map((v) => [Number(v.vlan), v]));
  const used = new Set<number>();
  const useVlan = (v: unknown) => {
    const n = toInt(v);
    if (n && n !== 1) used.add(n);
  };

  // Gateways this switch owns → SVIs (Layer 3).
  for (const v of t.vlans) {
    if (normKey(v.gatewayDevice) !== normKey(name)) continue;
    const c = typeof v.subnet === "string" ? parseCidr(v.subnet) : null;
    if (!c || !v.gateway) continue;
    cfg.svis.set(Number(v.vlan), { vlan: Number(v.vlan), ip: `${v.gateway}/${c.prefix}`, shutdown: false });
    useVlan(v.vlan);
    cfg.ipRouting = true;
    if (v.dhcpStart && v.dhcpEnd)
      cfg.dhcpPools.push({
        name: String(v.name ?? `VLAN${v.vlan}`),
        network: `${intToIp(c.network)}/${c.prefix}`,
        router: String(v.gateway),
        start: String(v.dhcpStart),
        end: String(v.dhcpEnd),
      });
  }
  // Management IP (when it is not already the gateway SVI) and default gateway.
  const mv = toInt(sw.mgmtVlan);
  if (mv && sw.mgmtIp) {
    useVlan(mv);
    const vr = vlanRow.get(mv);
    const c = vr && typeof vr.subnet === "string" ? parseCidr(vr.subnet) : null;
    if (!cfg.svis.has(mv)) cfg.svis.set(mv, { vlan: mv, ip: `${sw.mgmtIp}/${c?.prefix ?? 24}`, shutdown: false });
    if (!cfg.ipRouting && vr?.gateway) cfg.defaultGateway = String(vr.gateway);
  }

  // Ports.
  const endpointOn = new Map<string, Row>();
  for (const e of t.endpoints) if (normKey(e.switch) === normKey(name) && e.port) endpointOn.set(normKey(e.port), e);
  const lagMembers = new Map<number, IfConfig[]>();
  for (const p of t.ports) {
    if (normKey(p.switch) !== normKey(name)) continue;
    const short = shortIf(String(p.port ?? ""));
    if (!short) continue;
    const ifc = emptyIf(short);
    ifc.description = p.description ? String(p.description) : null;
    const dev = endpointOn.get(normKey(p.port));
    switch (p.mode) {
      case "access":
        ifc.mode = "access";
        ifc.accessVlan = toInt(p.accessVlan);
        useVlan(p.accessVlan);
        if (!p.peerSwitch) {
          ifc.portfast = true;
          // No BPDU guard where a switch sits behind the port (production-line switches).
          ifc.bpduguard = String(dev?.type ?? "") !== "Unmanaged Switch";
        }
        if (ifc.accessVlan === null) notes.push(`${short}: access port without a VLAN in the inventory (left in VLAN 1).`);
        break;
      case "trunk":
        ifc.mode = "trunk";
        ifc.nativeVlan = toInt(p.nativeVlan);
        ifc.allowed = p.allowedVlans ? vlanIds(String(p.allowedVlans)) : null;
        useVlan(p.nativeVlan);
        for (const v of ifc.allowed ?? []) useVlan(v);
        if (dev && String(dev.type) === "Wi-Fi AP") ifc.portfast = true;
        break;
      case "shutdown":
        ifc.shutdown = true;
        break;
      case "routed":
        ifc.mode = "routed";
        notes.push(`${short}: routed port; its IP address is not in the inventory (see Policies).`);
        break;
      default:
        notes.push(`${short}: no mode in the inventory${p.notes ? ` (${String(p.notes).slice(0, 80)})` : ""}; left as it is.`);
        continue;
    }
    const lag = toInt(p.lag);
    if (lag) {
      ifc.channelGroup = lag;
      lagMembers.set(lag, [...(lagMembers.get(lag) ?? []), ifc]);
    }
    cfg.interfaces.set(short, ifc);
  }
  for (const [n, members] of lagMembers) {
    const po = emptyIf(`po${n}`);
    po.mode = members[0].mode;
    po.accessVlan = members[0].accessVlan;
    po.nativeVlan = members[0].nativeVlan;
    po.allowed = members[0].allowed;
    po.description = members[0].description;
    cfg.interfaces.set(po.name, po);
  }

  for (const v of used) cfg.vlans.set(v, vlanRow.get(v)?.name ? String(vlanRow.get(v)!.name) : null);
  for (const v of used) if (!vlanRow.has(v)) notes.push(`VLAN ${v} is used here but not in the VLANs sheet.`);

  for (const pol of t.policies) {
    if (normKey(pol.switch) !== normKey(name)) continue;
    notes.push(`Policy ${pol.name} (${pol.type ?? "other"}, ${pol.status ?? "?"}): ${pol.rule} — not generated, apply by hand once ready.`);
  }
  if (!cfg.dns.length) notes.push("No DNS servers in the site settings.");
  return { sw, config: cfg, notes, factoryDefault: false };
}

// ------------------------------------------------------------------ text

const ipMask = (cidr: string) => {
  const [ip, len] = cidr.split("/");
  return `${ip} ${lenToMask(Number(len ?? 32))}`;
};

/** Interface body lines (without the `interface` line). */
export function ifLines(ifc: IfConfig, family: Family): string[] {
  const out: string[] = [];
  if (ifc.description) out.push(`description ${quoteIfNeeded(ifc.description, family)}`);
  if (ifc.mode === "access") {
    out.push("switchport mode access");
    if (ifc.accessVlan) out.push(`switchport access vlan ${ifc.accessVlan}`);
  } else if (ifc.mode === "trunk") {
    out.push("switchport mode trunk");
    if (ifc.nativeVlan) out.push(`switchport trunk native vlan ${ifc.nativeVlan}`);
    const allowed = ifc.allowed;
    if (family === "iosxe") {
      if (allowed) out.push(`switchport trunk allowed vlan ${vlanRange(allowed) || "none"}`);
      if (!ifc.name.startsWith("po")) out.push("switchport nonegotiate");
    } else if (allowed === null) out.push("switchport trunk allowed vlan all");
    else {
      // A C1300 trunk allows all VLANs by default: clear the list, then add the planned ones.
      out.push("switchport trunk allowed vlan none");
      if (allowed.length) out.push(`switchport trunk allowed vlan add ${vlanRange(allowed)}`);
    }
  } else if (ifc.mode === "routed") out.push("no switchport");
  if (ifc.channelGroup) out.push(`channel-group ${ifc.channelGroup} mode ${family === "iosxe" ? "active" : "auto"}`);
  if (ifc.portfast) out.push(family === "iosxe" && ifc.mode === "trunk" ? "spanning-tree portfast trunk" : "spanning-tree portfast");
  if (ifc.bpduguard) out.push("spanning-tree bpduguard enable");
  out.push(ifc.shutdown ? "shutdown" : "no shutdown");
  return out;
}

function quoteIfNeeded(s: string, family: Family) {
  return family === "c1300" && /\s/.test(s) ? `"${s}"` : s;
}

const portOrder = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** The complete configuration as CLI commands (configure-terminal mode). */
export function configText(cfg: DeviceConfig, notes: string[] = []): string {
  const f = cfg.family;
  const L: string[] = [];
  const block = (head: string, body: string[]) => {
    L.push(head, ...body.map((b) => ` ${b}`), f === "c1300" ? "exit" : "!");
  };
  L.push(`! ${f === "iosxe" ? "Catalyst 9300X (IOS-XE)" : "Catalyst 1300"} configuration for ${cfg.hostname}, generated from the inventory.`);
  L.push("! Review before applying. Lines starting with ! are notes.");
  for (const n of notes) L.push(`! NOTE: ${n}`);
  L.push("!", `hostname ${cfg.hostname}`);
  if (cfg.domain) L.push(f === "iosxe" ? `ip domain name ${cfg.domain}` : `ip domain name ${cfg.domain}`);
  if (f === "iosxe") L.push("no ip domain lookup", "vtp mode transparent");
  if (cfg.dns.length) L.push(`ip name-server ${cfg.dns.join(" ")}`);
  for (const n of cfg.ntp) L.push(f === "iosxe" ? `ntp server ${n}` : `sntp server ${n}`);
  if (cfg.ipRouting) L.push("ip routing");
  L.push(`spanning-tree mode ${cfg.stpMode ?? (f === "iosxe" ? "rapid-pvst" : "rstp")}`);
  if (cfg.stpPriority !== null) L.push(f === "iosxe" ? `spanning-tree vlan 1-4094 priority ${cfg.stpPriority}` : `spanning-tree priority ${cfg.stpPriority}`);
  L.push("!");
  const vlans = [...cfg.vlans.keys()].sort((a, b) => a - b);
  if (vlans.length) {
    if (f === "iosxe") for (const v of vlans) block(`vlan ${v}`, cfg.vlans.get(v) ? [`name ${cfg.vlans.get(v)}`] : []);
    else {
      L.push("vlan database", `vlan ${vlanRange(vlans)}`, "exit");
      for (const v of vlans) if (cfg.vlans.get(v) && !cfg.svis.has(v)) block(`interface vlan ${v}`, [`name ${cfg.vlans.get(v)}`]);
    }
  }
  for (const s of [...cfg.svis.values()].sort((a, b) => a.vlan - b.vlan)) {
    const body: string[] = [];
    if (f === "c1300" && cfg.vlans.get(s.vlan)) body.push(`name ${cfg.vlans.get(s.vlan)}`);
    if (s.ip) body.push(`ip address ${ipMask(s.ip)}`);
    if (f === "iosxe") body.push("no shutdown");
    block(f === "iosxe" ? `interface Vlan${s.vlan}` : `interface vlan ${s.vlan}`, body);
  }
  if (f === "c1300" && cfg.svis.size) block("interface vlan 1", ["no ip address dhcp"]);
  const ifs = [...cfg.interfaces.values()].sort((a, b) => Number(a.name.startsWith("po")) - Number(b.name.startsWith("po")) || portOrder(a.name, b.name));
  for (const ifc of ifs) block(`interface ${ifCommandName(ifc.name, f)}`, ifLines(ifc, f));
  if (cfg.defaultGateway) L.push(`ip default-gateway ${cfg.defaultGateway}`);
  for (const r of cfg.routes) L.push(`ip route ${ipMask(r.prefix)} ${r.nextHop}`);
  for (const p of cfg.dhcpPools) {
    if (f === "iosxe" && p.network && p.start && p.end) {
      // Hand out only start–end: exclude the rest of the subnet.
      const c = parseCidr(p.network)!;
      const first = c.network + 1;
      const last = c.network + 2 ** (32 - c.prefix) - 2;
      const s0 = ipToInt(p.start)!;
      const e0 = ipToInt(p.end)!;
      if (s0 > first) L.push(`ip dhcp excluded-address ${intToIp(first)} ${intToIp(s0 - 1)}`);
      if (e0 < last) L.push(`ip dhcp excluded-address ${intToIp(e0 + 1)} ${intToIp(last)}`);
    }
    if (f === "iosxe" && p.network) block(`ip dhcp pool ${p.name}`, [`network ${ipMask(p.network)}`, ...(p.router ? [`default-router ${p.router}`] : []), ...(cfg.dns.length ? [`dns-server ${cfg.dns.join(" ")}`] : [])]);
    else L.push(`! DHCP pool ${p.name} ${p.network ?? ""}: set up by hand (C1300 DHCP server syntax differs by firmware)`);
  }
  L.push("end");
  return L.join("\n") + "\n";
}
