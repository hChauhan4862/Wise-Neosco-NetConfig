/**
 * `show running-config` → DeviceConfig, for Catalyst 1300 (CBS-style CLI) and
 * IOS-XE (Catalyst 9300X). Unknown lines are ignored; nothing is executed.
 */
import { emptyConfig, emptyIf, maskToLen, shortIf, vlanIds, type DeviceConfig, type Family, type IfConfig } from "./model";

export function detectFamily(text: string): Family {
  if (/config-file-header|^vlan database/m.test(text)) return "c1300";
  if (/^version \d+\.\d+|Building configuration|^\s*interface (TwentyFiveGigE|AppGigabitEthernet)/m.test(text)) return "iosxe";
  return /^interface (gi|te)\d/im.test(text) ? "c1300" : "iosxe";
}

const ipLen = (ip: string, mask: string) => {
  const len = /^\d+$/.test(mask) ? Number(mask) : maskToLen(mask);
  return len === null ? ip : `${ip}/${len}`;
};

export function parseRunningConfig(text: string, family: Family = detectFamily(text)): DeviceConfig {
  const cfg = emptyConfig(family);
  type Ctx = { kind: "if"; ifc: IfConfig } | { kind: "svi"; vlan: number } | { kind: "vlan"; ids: number[] } | { kind: "vlandb" } | { kind: "pool"; i: number } | null;
  let ctx: Ctx = null;
  // Trunks that list their VLANs ("allowed vlan …").
  const trunkAdds = new Set<string>();

  const sviOf = (vlan: number) => {
    let s = cfg.svis.get(vlan);
    if (!s) cfg.svis.set(vlan, (s = { vlan, ip: null, shutdown: false }));
    return s;
  };

  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim() || line.trim().startsWith("!")) {
      if (line.trim() === "!" && ctx?.kind !== "vlandb") ctx = null;
      continue;
    }
    const indented = /^\s/.test(line);
    const t = line.trim();
    let m: RegExpExecArray | null;

    if (ctx?.kind === "vlandb") {
      if (t === "exit") ctx = null;
      else if ((m = /^vlan ([\d,\s-]+)$/.exec(t))) for (const v of vlanIds(m[1])) if (v !== 1) cfg.vlans.set(v, cfg.vlans.get(v) ?? null);
      continue;
    }
    if (!indented && t === "exit") {
      ctx = null;
      continue;
    }
    if (indented && ctx) {
      if (ctx.kind === "if") parseIfLine(ctx.ifc, t, family, trunkAdds);
      else if (ctx.kind === "svi") {
        const s = sviOf(ctx.vlan);
        if ((m = /^ip address (\S+) (\S+)/.exec(t))) s.ip = ipLen(m[1], m[2]);
        else if (t === "shutdown") s.shutdown = true;
        else if ((m = /^name (.+)$/.exec(t))) cfg.vlans.set(ctx.vlan, unquote(m[1]));
      } else if (ctx.kind === "vlan") {
        if ((m = /^name (.+)$/.exec(t))) for (const v of ctx.ids) cfg.vlans.set(v, unquote(m[1]));
      } else if (ctx.kind === "pool") {
        const p = cfg.dhcpPools[ctx.i];
        if ((m = /^network (\S+) (\S+)/.exec(t))) p.network = ipLen(m[1], m[2]);
        else if ((m = /^default-router (\S+)/.exec(t))) p.router = m[1];
      }
      continue;
    }
    ctx = null;

    if ((m = /^interface (.+)$/i.exec(t))) {
      const name = shortIf(m[1].replace(/\s+/g, " ").replace(/^vlan\s+/i, "vlan"));
      if (!name) continue;
      if (name.startsWith("vlan")) {
        const v = Number(name.slice(4));
        sviOf(v);
        if (v !== 1 && !cfg.vlans.has(v) && family === "c1300") cfg.vlans.set(v, null);
        ctx = { kind: "svi", vlan: v };
      } else {
        let ifc = cfg.interfaces.get(name);
        if (!ifc) cfg.interfaces.set(name, (ifc = emptyIf(name)));
        ctx = { kind: "if", ifc };
      }
    } else if ((m = /^vlan database$/.exec(t))) ctx = { kind: "vlandb" };
    else if ((m = /^vlan ([\d,-]+)$/.exec(t))) {
      const ids = vlanIds(m[1]).filter((v) => v !== 1);
      for (const v of ids) cfg.vlans.set(v, cfg.vlans.get(v) ?? null);
      ctx = { kind: "vlan", ids };
    } else if ((m = /^hostname (\S+)/.exec(t))) cfg.hostname = unquote(m[1]);
    else if ((m = /^ip domain[- ]name (\S+)/.exec(t))) cfg.domain = m[1];
    else if ((m = /^ip default-gateway (\S+)/.exec(t))) cfg.defaultGateway = m[1];
    else if ((m = /^ip route (\S+) (\S+) (\S+)/.exec(t))) cfg.routes.push({ prefix: ipLen(m[1], m[2]), nextHop: m[3] });
    else if (t === "ip routing") cfg.ipRouting = true;
    else if ((m = /^spanning-tree mode (\S+)/.exec(t))) cfg.stpMode = m[1];
    else if ((m = /^spanning-tree (?:vlan \S+ )?priority (\d+)/.exec(t))) cfg.stpPriority = Number(m[1]);
    else if ((m = /^ip name-server (.+)$/.exec(t))) cfg.dns.push(...m[1].split(/\s+/).filter((x) => /^\d/.test(x)));
    else if ((m = /^(?:ntp|sntp) server (\S+)/.exec(t))) cfg.ntp.push(m[1]);
    else if ((m = /^username (\S+)/.exec(t))) cfg.users.push(m[1]);
    else if ((m = /^ip dhcp pool (?:network )?(\S+)/.exec(t))) {
      cfg.dhcpPools.push({ name: m[1], network: null, router: null });
      ctx = { kind: "pool", i: cfg.dhcpPools.length - 1 };
    }
  }
  // C1300 VLAN 1 SVI exists on every switch; keep it only when it has an address.
  const v1 = cfg.svis.get(1);
  if (v1 && !v1.ip) cfg.svis.delete(1);
  // Catalyst 1300 (firmware 4.x): a trunk without "allowed vlan" lines carries all
  // VLANs (seen on a real C1300-24T-4X), so allowed stays null = all.
  void trunkAdds;
  return cfg;
}

function parseIfLine(ifc: IfConfig, t: string, _family: Family, trunkAdds: Set<string>) {
  let m: RegExpExecArray | null;
  if ((m = /^description (.+)$/.exec(t))) ifc.description = unquote(m[1]);
  else if ((m = /^switchport mode (\S+)/.exec(t))) ifc.mode = m[1] === "trunk" ? "trunk" : m[1] === "access" ? "access" : ifc.mode;
  else if ((m = /^switchport access vlan (\d+)/.exec(t))) ifc.accessVlan = Number(m[1]);
  else if ((m = /^switchport trunk native vlan (\d+)/.exec(t))) ifc.nativeVlan = Number(m[1]);
  else if ((m = /^switchport trunk allowed vlan (add |remove |except )?(.+)$/.exec(t))) {
    const op = (m[1] ?? "").trim();
    const list = m[2].trim();
    trunkAdds.add(ifc.name);
    if (list === "all") ifc.allowed = null;
    else if (list === "none") ifc.allowed = [];
    else if (op === "add") ifc.allowed = [...new Set([...(ifc.allowed ?? []), ...vlanIds(list)])].sort((a, b) => a - b);
    else if (op === "remove") ifc.allowed = (ifc.allowed ?? []).filter((v) => !vlanIds(list).includes(v));
    else if (op === "except") ifc.allowed = null;
    else ifc.allowed = vlanIds(list);
  } else if (t === "shutdown") ifc.shutdown = true;
  else if (t === "no shutdown") ifc.shutdown = false;
  else if ((m = /^channel-group (\d+)/.exec(t))) ifc.channelGroup = Number(m[1]);
  else if (/^spanning-tree portfast(?! disable)/.test(t)) ifc.portfast = true;
  else if (/^spanning-tree bpduguard enable/.test(t)) ifc.bpduguard = true;
  else if (t === "no switchport") ifc.mode = "routed";
  else if ((m = /^ip address (\S+) (\S+)/.exec(t))) ifc.ip = ipLen(m[1], m[2]);
}

function unquote(s: string): string {
  return s.trim().replace(/^"(.*)"$/, "$1");
}

/** Model, serial and version from `show version` / `show inventory`. */
export function parseIdentity(version: string, inventory = ""): { model: string | null; serial: string | null; version: string | null } {
  const pick = (re: RegExp, s: string) => re.exec(s)?.[1]?.trim() ?? null;
  return {
    model: pick(/Model Number\s*:\s*(\S+)/i, version) ?? pick(/PID:\s*(\S+)/, inventory) ?? pick(/^cisco (C\d\S+)/im, version),
    serial: pick(/System Serial Number\s*:\s*(\S+)/i, version) ?? pick(/SN:\s*(\S+)/, inventory) ?? pick(/Serial Number\s*:\s*(\S+)/i, version),
    version: pick(/Cisco IOS XE Software, Version (\S+)/, version) ?? pick(/^\s*(?:SW )?version\s*:?\s*(\S+)/im, version) ?? pick(/Version (\S+?),/, version),
  };
}
