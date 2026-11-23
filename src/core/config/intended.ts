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

