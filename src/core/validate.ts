/** Checks over a whole site: types, references, duplicates, IP plan. */
import { inCidr, ipToInt, parseCell, parseCidr, parseVlanList, cidrOverlap, MAC_RE, type Cidr } from "./net";
import { resetCredentialProblems } from "./rules";
import { describeLayout, groupOf, parseLayout, type PortGroup } from "./catalog";
import { TABLES, isDefaultCredentialName, rowKey, normKey, type Row, type TableId, type Tables } from "./schema";

export type Severity = "error" | "warning";

export interface Issue {
  severity: Severity;
  table: TableId;
  /** rowKey of the affected row */
  row: string;
  /** The row's key as typed, for display. */
  label?: string;
  column?: string;
  message: string;
}

const PORT_RE = /^(gi|te|twe|fa|tw|fo|hu|po|mg|xe|ge|ap|tengigabitethernet|gigabitethernet|fastethernet|twentyfivegige|fortygigabitethernet|hundredgige|port-channel)\s?\d+(\/\d+){0,2}$/i;
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

export function validate(t: Tables): Issue[] {
  const out: Issue[] = [];
  const push = (severity: Severity, table: TableId, row: Row, message: string, column?: string) =>
    out.push({
      severity,
      table,
      row: rowKey(TABLE_BY_ID[table], row),
      label: TABLE_BY_ID[table].key.map((k) => String(row[k] ?? "")).join(" "),
      message,
      column,
    });

  // Per-cell type checks and required fields, duplicate keys.
  for (const def of TABLES) {
    const seen = new Map<string, number>();
    for (const row of t[def.id]) {
      for (const col of def.columns) {
        const v = row[col.key];
        if (col.required && (v === null || v === "" || v === undefined)) {
          push("error", def.id, row, `${col.header} is required.`, col.key);
          continue;
        }
        if (v === null || v === undefined || v === "") continue;
        const p = parseCell(col, v).problem;
        if (p) push("error", def.id, row, p, col.key);
      }
      const k = rowKey(def, row);
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    for (const [k, n] of seen) {
      if (n > 1)
        out.push({
          severity: "error",
          table: def.id,
          row: k,
          message: `${def.key.map((c) => def.columns.find((x) => x.key === c)!.header).join(" + ")} “${k.replace("|", " ")}” appears ${n} times.`,
        });
    }
  }

  // VLANs
  const vlans = new Map<number, { row: Row; cidr: Cidr | null }>();
  for (const r of t.vlans) {
    const id = Number(r.vlan);
    const cidr = typeof r.subnet === "string" ? parseCidr(r.subnet) : null;
    if (Number.isInteger(id)) vlans.set(id, { row: r, cidr });
    if (cidr) {
      for (const f of ["gateway", "dhcpStart", "dhcpEnd"] as const) {
        const ip = r[f];
        if (typeof ip === "string" && ipToInt(ip) !== null && !inCidr(ip, cidr))
          push("error", "vlans", r, `${label("vlans", f)} ${ip} is outside the subnet ${r.subnet}.`, f);
      }
    }
    const a = typeof r.dhcpStart === "string" ? ipToInt(r.dhcpStart) : null;
    const b = typeof r.dhcpEnd === "string" ? ipToInt(r.dhcpEnd) : null;
    if ((a === null) !== (b === null)) push("warning", "vlans", r, "Fill in both DHCP Start and DHCP End, or neither.", a === null ? "dhcpStart" : "dhcpEnd");
    if (a !== null && b !== null && a > b) push("error", "vlans", r, "DHCP Start is after DHCP End.", "dhcpStart");
    const gw = typeof r.gateway === "string" ? ipToInt(r.gateway) : null;
    if (gw !== null && a !== null && b !== null && gw >= a && gw <= b)
      push("error", "vlans", r, "The gateway is inside the DHCP range.", "gateway");
    if (typeof r.name === "string" && /\s/.test(r.name)) push("warning", "vlans", r, "VLAN names with spaces must be quoted on some switches; prefer _ or -.", "name");
  }
  const vlanList = [...vlans.values()].filter((v) => v.cidr);
  for (let i = 0; i < vlanList.length; i++)
    for (let j = i + 1; j < vlanList.length; j++)
      if (cidrOverlap(vlanList[i].cidr!, vlanList[j].cidr!))
        push("error", "vlans", vlanList[j].row, `Subnet ${vlanList[j].row.subnet} overlaps VLAN ${vlanList[i].row.vlan} (${vlanList[i].row.subnet}).`, "subnet");

  const checkVlan = (table: TableId, row: Row, col: string, ip?: string) => {
    const v = row[col];
    if (v === null || v === undefined || v === "") return;
    const id = Number(v);
    const known = vlans.get(id);
    if (!known) {
      if (id === 1) return; // default VLAN, exists on every switch
      if (t.vlans.length) push("warning", table, row, `VLAN ${id} is not in the VLANs sheet.`, col);
      return;
    }
    if (ip && ipToInt(ip) !== null && known.cidr && !inCidr(ip, known.cidr))
      push("error", table, row, `IP ${ip} is outside VLAN ${id} (${known.row.subnet}).`, col === "mgmtVlan" ? "mgmtIp" : "ip");
  };

  // Switches
  const switches = new Set(t.switches.map((s) => normKey(s.name)));
  for (const s of t.switches) {
    if (typeof s.name === "string" && !HOST_RE.test(s.name))
      push("error", "switches", s, "Name must be a valid hostname: letters, digits, “-”, “_”, “.”, starting with a letter or digit.", "name");
    checkVlan("switches", s, "mgmtVlan", typeof s.mgmtIp === "string" ? s.mgmtIp : undefined);
    if (s.mgmtIp && (s.mgmtVlan === null || s.mgmtVlan === undefined))
      push("warning", "switches", s, "Mgmt IP is set but Mgmt VLAN is empty.", "mgmtVlan");
  }

  // Ports
  for (const p of t.ports) {
    if (p.switch && !switches.has(normKey(p.switch)))
      push("error", "ports", p, `Switch “${p.switch}” is not in the Switches sheet.`, "switch");
    if (typeof p.port === "string" && !PORT_RE.test(p.port))
      push("warning", "ports", p, `“${p.port}” does not look like a Cisco port name (e.g. gi1/0/1, te1/0/13, Po1).`, "port");
    const mode = p.mode;
    if (mode === "access") {
      if (p.accessVlan === null) push("warning", "ports", p, "Access port without an Access VLAN (it stays in VLAN 1).", "accessVlan");
      if (p.allowedVlans || p.nativeVlan !== null)
        push("warning", "ports", p, "Native/Allowed VLANs are ignored on an access port.", p.allowedVlans ? "allowedVlans" : "nativeVlan");
    }
    if (mode === "trunk" && p.accessVlan !== null)
      push("warning", "ports", p, "Access VLAN is ignored on a trunk port.", "accessVlan");
    checkVlan("ports", p, "accessVlan");
    checkVlan("ports", p, "nativeVlan");
    if (typeof p.allowedVlans === "string" && t.vlans.length) {
      const list = parseVlanList(p.allowedVlans);
      if (Array.isArray(list)) {
        const missing = [...new Set(list)].filter((v) => !vlans.has(v) && v !== 1);
        if (missing.length && missing.length <= 20)
          push("warning", "ports", p, `Allowed VLANs not in the VLANs sheet: ${missing.join(", ")}.`, "allowedVlans");
      }
    }
  }

  // Endpoints
  const portUse = new Map<string, Row>();
  for (const e of t.endpoints) {
    checkVlan("endpoints", e, "vlan", typeof e.ip === "string" ? e.ip : undefined);
    if (e.switch && !switches.has(normKey(e.switch)))
      push("warning", "endpoints", e, `Switch “${e.switch}” is not in the Switches sheet.`, "switch");
    if (e.port && !e.switch) push("warning", "endpoints", e, "Port is set but Switch is empty.", "switch");
    if (typeof e.mac === "string" && e.mac && !MAC_RE.test(e.mac))
      push("warning", "endpoints", e, `“${e.mac}” is not a MAC address (aa:bb:cc:dd:ee:ff or aabb.ccdd.eeff).`, "mac");
    if (e.switch && e.port) {
      const k = `${normKey(e.switch)}|${normKey(e.port)}`;
      const other = portUse.get(k);
      if (other) push("warning", "endpoints", e, `${e.switch} ${e.port} is also used by ${other.name}.`, "port");
      else portUse.set(k, e);
    }
  }

  // Reference lists: every location, network and model must be listed.
  const listed = (rows: Row[], key: string) => new Set(rows.map((r) => normKey(r[key])));
  const locs = listed(t.locations, "name");
  const nets = listed(t.networks, "name");
  const models = new Map(t.models.map((m) => [normKey(m.model), m]));
  const needListed = (table: TableId, row: Row, key: string, set: Set<string> | Map<string, Row>, sheet: string) => {
    const v = row[key];
    if (v !== null && v !== undefined && v !== "" && !set.has(normKey(v)))
      push("error", table, row, `“${v}” is not in the ${sheet} sheet. Add it there first.`, key);
  };
  for (const v of t.vlans) needListed("vlans", v, "network", nets, "Networks");
  for (const sw of t.switches) {
    needListed("switches", sw, "location", locs, "Locations");
    needListed("switches", sw, "model", models, "Models");
  }
  for (const e of t.endpoints) {
    needListed("endpoints", e, "location", locs, "Locations");
    needListed("endpoints", e, "model", models, "Models");
  }

  // Models: port layout format.
  const layouts = new Map<string, PortGroup[]>();
  for (const m of t.models) {
    const l = parseLayout(m.ports);
    if (typeof l === "string") push("error", "models", m, `Port Layout: ${l}.`, "ports");
    else layouts.set(normKey(m.model), l);
  }

  // Ports against the switch model: port exists, SFP cage for fiber, PoE.
  const switchModel = new Map(t.switches.map((sw) => [normKey(sw.name), normKey(sw.model)]));
  const FIBER = /\b(fib(er|re)|sfp\+?|lr|lx|lh|sx|zx|sm|mm|dac|optic(al)?)\b/i;
  for (const p of t.ports) {
    const layout = layouts.get(switchModel.get(normKey(p.switch)) ?? "");
    const name = String(p.port ?? "");
    if (!layout?.length || /^(po|port-channel|vl|vlan)/i.test(name)) continue;
    const g = groupOf(layout, name);
    const model = t.switches.find((sw) => normKey(sw.name) === normKey(p.switch))?.model;
    if (!g) {
      push("error", "ports", p, `${name} does not exist on a ${model} (ports: ${describeLayout(layout)}).`, "port");
      continue;
    }
    if (!g.sfp && FIBER.test(`${p.description ?? ""} ${p.notes ?? ""}`))
      push("error", "ports", p, `${name} is a copper (RJ45) port on a ${model}, but this link is fiber/SFP. Use an SFP port: ${describeLayout(layout.filter((x) => x.sfp)) || "none on this model"}.`, "port");
    if (p.poe === true && !g.poe) push("warning", "ports", p, `${name} has no PoE on a ${model}.`, "poe");
  }

  // Switch-to-switch links: the peer exists and points back.
  const portRows = new Map(t.ports.map((p) => [`${normKey(p.switch)}|${normKey(p.port)}`, p]));
  const devicePorts = new Map<string, Row>();
  for (const e of t.endpoints) if (e.switch && e.port) devicePorts.set(`${normKey(e.switch)}|${normKey(e.port)}`, e);
  for (const p of t.ports) {
    if (!p.peerSwitch) {
      if (p.peerPort) push("warning", "ports", p, "Peer Port is set but Peer Switch is empty.", "peerSwitch");
      continue;
    }
    if (!switches.has(normKey(p.peerSwitch))) {
      push("error", "ports", p, `Peer Switch “${p.peerSwitch}” is not in the Switches sheet.`, "peerSwitch");
      continue;
    }
    if (normKey(p.peerSwitch) === normKey(p.switch)) push("error", "ports", p, "A port cannot link to its own switch.", "peerSwitch");
    const dev = devicePorts.get(`${normKey(p.switch)}|${normKey(p.port)}`);
    if (dev) push("error", "ports", p, `This port links to ${p.peerSwitch}, but device ${dev.name} is also connected to it (Endpoints).`, "peerSwitch");
    if (!p.peerPort) {
      push("warning", "ports", p, "Peer Port is empty.", "peerPort");
      continue;
    }
    const back = portRows.get(`${normKey(p.peerSwitch)}|${normKey(p.peerPort)}`);
    if (!back) push("warning", "ports", p, `${p.peerSwitch} ${p.peerPort} is not in the Ports sheet.`, "peerPort");
    else if (normKey(back.peerSwitch) !== normKey(p.switch) || normKey(back.peerPort) !== normKey(p.port))
      push(
        "warning",
        "ports",
        p,
        `${p.peerSwitch} ${p.peerPort} points to ${back.peerSwitch ? `${back.peerSwitch} ${back.peerPort ?? ""}`.trim() : "nothing"}, not back to ${p.switch} ${p.port}.`,
        "peerPort",
      );
  }

  // Spanning-tree priority: multiple of 4096 from 0 to 61440.
  for (const sw of t.switches) {
    const v = sw.stpPriority;
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 61440 || n % 4096 !== 0)
      push("error", "switches", sw, `STP Priority ${v} must be a multiple of 4096 between 0 and 61440 (e.g. 4096 for the root).`, "stpPriority");
  }

  // Port-channels: members agree on mode and VLANs; a member's peer is a member too.
  const lagKey = (p: Row) => `${normKey(p.switch)}|${p.lag}`;
  const lags = new Map<string, Row[]>();
  for (const p of t.ports) {
    if (p.lag === null || p.lag === undefined || p.lag === "") continue;
    const n = Number(p.lag);
    if (!Number.isInteger(n) || n < 1 || n > 128) {
      push("error", "ports", p, `Port-channel ${p.lag} must be a number from 1 to 128.`, "lag");
      continue;
    }
    lags.set(lagKey(p), [...(lags.get(lagKey(p)) ?? []), p]);
  }
  for (const members of lags.values()) {
    const first = members[0];
    const sig = (p: Row) => [p.mode, p.accessVlan, p.nativeVlan, String(p.allowedVlans ?? "").replace(/\s/g, "")].join("/");
    for (const m of members.slice(1))
      if (sig(m) !== sig(first))
        push("error", "ports", m, `Port-channel ${m.lag} members must have the same mode and VLANs as ${first.switch} ${first.port}.`, "lag");
    if (members.length === 1) push("warning", "ports", first, `Port-channel ${first.lag} has only one member port.`, "lag");
  }
  for (const p of t.ports) {
    if (!p.lag || !p.peerSwitch || !p.peerPort) continue;
    const back = portRows.get(`${normKey(p.peerSwitch)}|${normKey(p.peerPort)}`);
    if (back && (back.lag === null || back.lag === undefined || back.lag === ""))
      push("warning", "ports", p, `${p.peerSwitch} ${p.peerPort} is not in a port-channel, but this end is (Po${p.lag}).`, "lag");
  }

  // Policies: on a known switch; open items are listed.
  for (const pol of t.policies) {
    if (pol.switch && !switches.has(normKey(pol.switch)))
      push("error", "policies", pol, `Switch “${pol.switch}” is not in the Switches sheet.`, "switch");
    if (pol.status === "TODO") push("warning", "policies", pol, `Open: ${pol.name} on ${pol.switch} still needs information.`, "status");
  }

  // Duplicate IPs across switches, endpoints and gateways.
  // owner = device allowed to share the address (the switch that holds a gateway).
  const ips = new Map<string, { what: string; owner: string }>();
  const claim = (table: TableId, row: Row, col: string, what: string, owner = "") => {
    const ip = row[col];
    if (typeof ip !== "string" || ipToInt(ip) === null) return;
    const prev = ips.get(ip);
    if (prev && !(owner && normKey(prev.owner) === normKey(owner))) push("error", table, row, `IP ${ip} is also used by ${prev.what}.`, col);
    else if (!prev) ips.set(ip, { what, owner });
  };
  for (const v of t.vlans) claim("vlans", v, "gateway", `the gateway of VLAN ${v.vlan}`, String(v.gatewayDevice ?? ""));
  // A Layer-3 switch may be managed on the gateway address it routes.
  for (const s of t.switches) claim("switches", s, "mgmtIp", `switch ${s.name}`, String(s.name ?? ""));
  for (const e of t.endpoints) claim("endpoints", e, "ip", `${e.name}`);

  // DHCP ranges must not hand out fixed addresses.
  for (const v of t.vlans) {
    const a = typeof v.dhcpStart === "string" ? ipToInt(v.dhcpStart) : null;
    const b = typeof v.dhcpEnd === "string" ? ipToInt(v.dhcpEnd) : null;
    if (a === null || b === null) continue;
    for (const [table, rows, col] of [
      ["switches", t.switches, "mgmtIp"],
      ["endpoints", t.endpoints, "ip"],
    ] as const) {
      for (const r of rows) {
        const n = typeof r[col] === "string" ? ipToInt(r[col] as string) : null;
        if (n !== null && n >= a && n <= b)
          push("warning", table, r, `Fixed IP ${r[col]} is inside the DHCP range of VLAN ${v.vlan}.`, col);
      }
    }
  }

  // Credentials
  const resets = t.credentials.filter((c) => c.reset === true);
  if (t.credentials.length && resets.length === 0)
    out.push({ severity: "warning", table: "credentials", row: "", message: "No credential is marked “Use for Reset”: new switches that force a password change cannot be set up." });
  if (resets.length > 1)
    for (const r of resets.slice(1)) push("error", "credentials", r, "Only one credential can be marked “Use for Reset”.", "reset");
  for (const r of resets) {
    for (const p of resetCredentialProblems(String(r.username ?? ""), String(r.password ?? "")))
      push("error", "credentials", r, `Reset credential: ${p}`, /^Username/.test(p) ? "username" : "password");
  }
  for (const r of t.credentials) {
    if (isDefaultCredentialName(r.name)) push("error", "credentials", r, "“default” is the built-in cisco/cisco login; use another name.", "name");
    const pw = String(r.password ?? "");
    if (/[\s?]/.test(pw)) push("error", "credentials", r, "Password cannot contain spaces or “?” (the switch CLI cannot receive them).", "password");
  }
  return out;
}

const TABLE_BY_ID = Object.fromEntries(TABLES.map((t) => [t.id, t])) as Record<TableId, (typeof TABLES)[number]>;

function label(table: TableId, key: string): string {
  return TABLE_BY_ID[table].columns.find((c) => c.key === key)?.header ?? key;
}
