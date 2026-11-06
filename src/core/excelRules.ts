/**
 * Excel-side checks for the exported workbook:
 *  - data validation (drop-downs linked across sheets, input rules) that stops
 *    wrong values while typing, and
 *  - conditional formatting that colours problems Excel cannot block, such as
 *    an IP outside its VLAN's subnet (red = error, amber = please check).
 * Cross-sheet references always go through workbook names: the portable way
 * that Excel, LibreOffice and Google Sheets all accept.
 */
import { TABLE, type TableId } from "./schema";

export const MAX_ROWS = 2000;
const R = MAX_ROWS;

export function colLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Column letter of a field. */
export function L(t: TableId, key: string): string {
  const i = TABLE[t].columns.findIndex((c) => c.key === key);
  if (i < 0) throw new Error(`no column ${t}.${key}`);
  return colLetter(i + 1);
}
/** Cell of the first data row, column fixed, row relative: `$F2`. */
const c = (t: TableId, key: string) => `$${L(t, key)}2`;
/** Whole column of this sheet: `$A$2:$A$2000`. */
const col = (t: TableId, key: string) => `$${L(t, key)}$2:$${L(t, key)}$${R}`;
const abs = (t: TableId, key: string) => `${TABLE[t].sheet}!${col(t, key)}`;

/** Workbook names for everything that is referenced from another sheet. */
export function definedNames(): [string, string][] {
  return [
    ["VlanIds", abs("vlans", "vlan")],
    ["VlanTable", `VLANs!$A$2:$${L("vlans", "subnet")}$${R}`],
    ["VlanGateways", abs("vlans", "gateway")],
    ["SwitchNames", abs("switches", "name")],
    ["SwitchIps", abs("switches", "mgmtIp")],
    ["EndpointNames", abs("endpoints", "name")],
    ["EndpointIps", abs("endpoints", "ip")],
    ["CredentialNames", abs("credentials", "name")],
    ["PortSwitches", abs("ports", "switch")],
    ["PortNames", abs("ports", "port")],
    ["PortPeerSwitches", abs("ports", "peerSwitch")],
    ["PortPeerPorts", abs("ports", "peerPort")],
    ["EndpointSwitches", abs("endpoints", "switch")],
    ["EndpointPorts", abs("endpoints", "port")],
    ["LocationNames", abs("locations", "name")],
    ["NetworkNames", abs("networks", "name")],
    ["ModelNames", abs("models", "model")],
  ];
}

// ------------------------------------------------------------ formula pieces

/** a.b.c.d shape: 3 dots, digits only, no empty part. Octet ranges are checked by the colouring. */
const ipShape = (x: string) =>
  `AND(LEN(${x})<=15,LEN(${x})-LEN(SUBSTITUTE(${x},".",""))=3,ISNUMBER(--SUBSTITUTE(${x},".","")),LEFT(${x},1)<>".",RIGHT(${x},1)<>".",ISERROR(FIND("..",${x})))`;
const oct = (x: string, n: number) => `(--TRIM(MID(SUBSTITUTE(${x},".",REPT(" ",20)),${(n - 1) * 20 + 1},20)))`;
const ipNum = (x: string) => `(${oct(x, 1)}*16777216+${oct(x, 2)}*65536+${oct(x, 3)}*256+${oct(x, 4)})`;
const ipBadCore = (x: string) => `IFERROR(OR(NOT(${ipShape(x)}),${[1, 2, 3, 4].map((n) => `${oct(x, n)}>255`).join(",")}),TRUE)`;
const ipBad = (x: string) => `AND(${x}<>"",${ipBadCore(x)})`;
const net = (sub: string) => `LEFT(${sub},FIND("/",${sub})-1)`;
const pref = (sub: string) => `(--MID(${sub},FIND("/",${sub})+1,2))`;
const outside = (ip: string, sub: string) =>
  `IFERROR(INT(${ipNum(ip)}/2^(32-${pref(sub)}))<>INT(${ipNum(net(sub))}/2^(32-${pref(sub)})),FALSE)`;
const subnetBad = (sub: string) =>
  `AND(${sub}<>"",IFERROR(OR(${ipBadCore(net(sub))},${pref(sub)}<8,${pref(sub)}>32,MOD(${ipNum(net(sub))},2^(32-${pref(sub)}))<>0),TRUE))`;
const vlanSubnet = (vlanCell: string) => `VLOOKUP(${vlanCell},VlanTable,4,FALSE)`;

// ------------------------------------------------------------ validation

export interface Dv {
  /** Field key the rule covers (whole column, rows 2–MAX). */
  key: string;
  type: "list" | "custom";
  formula: string;
  /** "stop" blocks the value; "warning" lets the user keep it. */
  style?: "stop" | "warning";
  error: string;
}

const list = (key: string, formula: string, error: string, style: Dv["style"] = "stop"): Dv => ({ key, type: "list", formula, error, style });
const custom = (key: string, formula: string, error: string, style: Dv["style"] = "stop"): Dv => ({ key, type: "custom", formula, error, style });
const inline = (values: string[]) => `"${values.join(",")}"`;

export function validations(t: TableId): Dv[] {
  const def = TABLE[t];
  const out: Dv[] = [];
  // Every enum / Yes-No column gets its drop-down.
  for (const co of def.columns) {
    if (co.type === "bool") out.push(list(co.key, inline(["Yes", "No"]), "Choose Yes or No."));
    if (co.type === "enum") out.push(list(co.key, inline(co.options!), `Choose one of: ${co.options!.join(", ")}.`));
  }
  const ip = (key: string, unique: boolean) =>
    custom(
      key,
      unique ? `AND(${ipShape(c(t, key))},COUNTIF(SwitchIps,${c(t, key)})+COUNTIF(EndpointIps,${c(t, key)})=1)` : ipShape(c(t, key)),
      unique ? "Enter an IPv4 address like 10.1.10.20 that no other switch or device uses." : "Enter an IPv4 address like 10.1.10.1.",
    );
  const uniqueName = (key: string, what: string, noSpaces = false) =>
    custom(
      key,
      noSpaces ? `AND(ISERROR(FIND(" ",${c(t, key)})),COUNTIF(${col(t, key)},${c(t, key)})=1)` : `COUNTIF(${col(t, key)},${c(t, key)})=1`,
      `Each ${what} once${noSpaces ? ", without spaces" : ""}.`,
    );
  switch (t) {
    case "locations":
      out.push(uniqueName("name", "location"));
      break;
    case "networks":
      out.push(uniqueName("name", "network name"));
      break;
    case "models":
      out.push(
        uniqueName("model", "model", true),
        custom("poeBudget", `AND(ISNUMBER(${c(t, "poeBudget")}),${c(t, "poeBudget")}>=0)`, "PoE budget in watts (a number), or empty."),
      );
      break;
    case "vlans":
      out.push(
        list("network", "NetworkNames", "Pick a network from the Networks sheet (add it there first)."),
        custom("vlan", `AND(ISNUMBER(${c(t, "vlan")}),${c(t, "vlan")}=INT(${c(t, "vlan")}),${c(t, "vlan")}>=1,${c(t, "vlan")}<=4094,COUNTIF(${col(t, "vlan")},${c(t, "vlan")})=1)`, "VLAN ID must be a whole number 1–4094 and appear only once."),
        custom("name", `AND(LEN(${c(t, "name")})<=32,ISERROR(FIND(" ",${c(t, "name")})),COUNTIF(${col(t, "name")},${c(t, "name")})=1)`, "VLAN name: up to 32 characters, no spaces (use _ or -), each name once."),
        custom("subnet", `AND(ISNUMBER(FIND("/",${c(t, "subnet")})),LEN(${c(t, "subnet")})<=18,ISNUMBER(--SUBSTITUTE(SUBSTITUTE(${c(t, "subnet")},".",""),"/","")))`, "Subnet like 10.1.10.0/24."),
        ip("gateway", false),
        ip("dhcpStart", false),
        ip("dhcpEnd", false),
      );
      break;
    case "switches":
      out.push(
        custom("name", `AND(LEN(${c(t, "name")})<=63,ISERROR(FIND(" ",${c(t, "name")})),COUNTIF(${col(t, "name")},${c(t, "name")})=1,COUNTIF(EndpointNames,${c(t, "name")})=0)`, "Hostname: no spaces, up to 63 characters, not used by another switch or device."),
        list("model", "ModelNames", "Pick a model from the Models sheet (add it there first)."),
        list("location", "LocationNames", "Pick a location from the Locations sheet (add it there first)."),
        list("mgmtVlan", "VlanIds", "Pick a VLAN from the VLANs sheet."),
        ip("mgmtIp", true),
        custom("stpPriority", `AND(ISNUMBER(${c(t, "stpPriority")}),MOD(${c(t, "stpPriority")},4096)=0,${c(t, "stpPriority")}>=0,${c(t, "stpPriority")}<=61440)`, "A multiple of 4096 from 0 to 61440 (4096 for the root)."),
      );
      break;
    case "ports":
      out.push(
        list("switch", "SwitchNames", "Pick a switch from the Switches sheet."),
        custom("port", `AND(LEN(${c(t, "port")})<=40,ISERROR(FIND(" ",${c(t, "port")})),COUNTIFS(${col(t, "switch")},${c(t, "switch")},${col(t, "port")},${c(t, "port")})=1)`, "Port name like gi1/0/5 with no spaces, listed once per switch."),
        list("accessVlan", "VlanIds", "Pick a VLAN from the VLANs sheet."),
        list("nativeVlan", "VlanIds", "This VLAN is not in the VLANs sheet (VLAN 1, the default, is fine).", "warning"),
        custom("allowedVlans", `ISNUMBER(--SUBSTITUTE(SUBSTITUTE(${c(t, "allowedVlans")},",",""),"-",""))`, "VLAN list like 10,20,30-35 (digits, commas and dashes only)."),
        custom("lag", `AND(ISNUMBER(${c(t, "lag")}),${c(t, "lag")}=INT(${c(t, "lag")}),${c(t, "lag")}>=1,${c(t, "lag")}<=128)`, "Port-channel number from 1 to 128."),
        list("peerSwitch", "SwitchNames", "Pick the switch at the other end from the Switches sheet."),
        list(
          "peerPort",
          `OFFSET(PortNames,MATCH(${c(t, "peerSwitch")},PortSwitches,0)-1,0,MAX(1,COUNTIF(PortSwitches,${c(t, "peerSwitch")})),1)`,
          "This port is not listed for the peer switch in this sheet. Keep it only if that is intended.",
          "warning",
        ),
      );
      break;
    case "endpoints":
      out.push(
        custom("name", `AND(COUNTIF(${col(t, "name")},${c(t, "name")})=1,COUNTIF(SwitchNames,${c(t, "name")})=0)`, "Each device name once, and not the name of a switch."),
        list("model", "ModelNames", "Pick a model from the Models sheet (add it there first)."),
        list("location", "LocationNames", "Pick a location from the Locations sheet (add it there first)."),
        list("vlan", "VlanIds", "Pick a VLAN from the VLANs sheet."),
        ip("ip", true),
        custom("mac", `OR(LEN(${c(t, "mac")})=17,LEN(${c(t, "mac")})=14)`, "MAC like aa:bb:cc:dd:ee:ff or aabb.ccdd.eeff.", "warning"),
        list("switch", "SwitchNames", "Pick a switch from the Switches sheet."),
        // Drop-down of the chosen switch's ports (Ports rows are grouped by switch).
        list(
          "port",
          `OFFSET(PortNames,MATCH(${c(t, "switch")},PortSwitches,0)-1,0,MAX(1,COUNTIF(PortSwitches,${c(t, "switch")})),1)`,
          "This port is not listed for the switch in the Ports sheet. Keep it only if that is intended.",
          "warning",
        ),
      );
      break;
    case "policies":
      out.push(
        list("switch", "SwitchNames", "Pick a switch from the Switches sheet."),
        custom("name", `AND(ISERROR(FIND(" ",${c(t, "name")})),COUNTIFS(${col(t, "switch")},${c(t, "switch")},${col(t, "name")},${c(t, "name")})=1)`, "Name without spaces, once per switch."),
      );
      break;
    case "credentials":
      out.push(
        custom("name", `COUNTIF(${col(t, "name")},${c(t, "name")})=1`, "Each credential name once."),
        custom("username", `AND(LEN(${c(t, "username")})<=32,ISERROR(FIND(" ",${c(t, "username")})))`, "Username: up to 32 characters, no spaces."),
        custom("password", `AND(LEN(${c(t, "password")})<=64,ISERROR(FIND(" ",${c(t, "password")})),ISERROR(FIND("?",${c(t, "password")})))`, "Password: no spaces and no “?” (the switch CLI cannot receive them)."),
      );
      break;
  }
  // Excel keeps one rule per cell: the specific rule wins over the generic drop-down.
  const seen = new Set<string>();
  return out.reverse().filter((d) => (seen.has(d.key) ? false : (seen.add(d.key), true))).reverse();
}

// ------------------------------------------------------------ colouring

export interface Cf {
  key: string;
  level: "error" | "warning";
  formula: string;
}

export function highlights(t: TableId): Cf[] {
  const e = (key: string, formula: string): Cf => ({ key, level: "error", formula });
  const w = (key: string, formula: string): Cf => ({ key, level: "warning", formula });
  const unknown = (cell: string, name: string) => `AND(${cell}<>"",COUNTIF(${name},${cell})=0)`;
  // VLAN 1 is the default VLAN on every switch and need not be listed.
  const unknownVlan = (cell: string) => `AND(${cell}<>"",${cell}<>1,COUNTIF(VlanIds,${cell})=0)`;
  const dup = (key: string) => `AND(${c(t, key)}<>"",COUNTIF(${col(t, key)},${c(t, key)})>1)`;
  switch (t) {
    case "locations":
    case "networks":
      return [e("name", dup("name"))];
    case "models":
      return [e("model", dup("model"))];
    case "vlans": {
      const sub = c(t, "subnet");
      const ipIn = (key: string) => [e(key, ipBad(c(t, key))), e(key, `AND(${c(t, key)}<>"",${sub}<>"",${outside(c(t, key), sub)})`)];
      return [
        e("vlan", dup("vlan")),
        e("name", dup("name")),
        e("network", unknown(c(t, "network"), "NetworkNames")),
        e("subnet", subnetBad(sub)),
        e("subnet", dup("subnet")),
        ...ipIn("gateway"),
        ...ipIn("dhcpStart"),
        ...ipIn("dhcpEnd"),
        e("dhcpStart", `AND(${c(t, "dhcpStart")}<>"",${c(t, "dhcpEnd")}<>"",IFERROR(${ipNum(c(t, "dhcpStart"))}>${ipNum(c(t, "dhcpEnd"))},FALSE))`),
        w("gatewayDevice", `AND(${c(t, "gatewayDevice")}<>"",COUNTIF(SwitchNames,${c(t, "gatewayDevice")})+COUNTIF(EndpointNames,${c(t, "gatewayDevice")})=0)`),
      ];
    }
    case "switches": {
      const ipc = c(t, "mgmtIp");
      return [
        e("name", dup("name")),
        e("model", unknown(c(t, "model"), "ModelNames")),
        e("location", unknown(c(t, "location"), "LocationNames")),
        e("mgmtVlan", unknownVlan(c(t, "mgmtVlan"))),
        e("mgmtIp", ipBad(ipc)),
        e("mgmtIp", `AND(${ipc}<>"",${c(t, "mgmtVlan")}<>"",${outside(ipc, vlanSubnet(c(t, "mgmtVlan")))})`),
        e("mgmtIp", `AND(${ipc}<>"",COUNTIF(SwitchIps,${ipc})+COUNTIF(EndpointIps,${ipc})>1)`),
        w("mgmtVlan", `AND(${ipc}<>"",${c(t, "mgmtVlan")}="")`),
      ];
    }
    case "ports":
      return [
        e("switch", unknown(c(t, "switch"), "SwitchNames")),
        e("port", `AND(${c(t, "port")}<>"",COUNTIFS(${col(t, "switch")},${c(t, "switch")},${col(t, "port")},${c(t, "port")})>1)`),
        e("accessVlan", unknownVlan(c(t, "accessVlan"))),
        w("accessVlan", `AND(${c(t, "mode")}="access",${c(t, "accessVlan")}="")`),
        e("nativeVlan", unknownVlan(c(t, "nativeVlan"))),
        e("peerSwitch", unknown(c(t, "peerSwitch"), "SwitchNames")),
        e("peerSwitch", `AND(${c(t, "peerSwitch")}<>"",${c(t, "peerSwitch")}=${c(t, "switch")})`),
        w("peerPort", `AND(${c(t, "peerPort")}<>"",${c(t, "peerSwitch")}="")`),
        // The peer port should point back to this port.
        w(
          "peerPort",
          `AND(${c(t, "peerSwitch")}<>"",${c(t, "peerPort")}<>"",COUNTIFS(PortSwitches,${c(t, "peerSwitch")},PortNames,${c(t, "peerPort")},PortPeerSwitches,${c(t, "switch")},PortPeerPorts,${c(t, "port")})=0)`,
        ),
        // A port is either a switch link or a device port.
        e("peerSwitch", `AND(${c(t, "peerSwitch")}<>"",COUNTIFS(EndpointSwitches,${c(t, "switch")},EndpointPorts,${c(t, "port")})>0)`),
      ];
    case "endpoints": {
      const ipc = c(t, "ip");
      return [
        e("name", dup("name")),
        e("name", `AND(${c(t, "name")}<>"",COUNTIF(SwitchNames,${c(t, "name")})>0)`),
        e("vlan", unknownVlan(c(t, "vlan"))),
        e("location", unknown(c(t, "location"), "LocationNames")),
        e("model", unknown(c(t, "model"), "ModelNames")),
        e("ip", ipBad(ipc)),
        e("ip", `AND(${ipc}<>"",${c(t, "vlan")}<>"",${outside(ipc, vlanSubnet(c(t, "vlan")))})`),
        e("ip", `AND(${ipc}<>"",COUNTIF(SwitchIps,${ipc})+COUNTIF(EndpointIps,${ipc})>1)`),
        e("ip", `AND(${ipc}<>"",COUNTIF(VlanGateways,${ipc})>0)`),
        e("switch", unknown(c(t, "switch"), "SwitchNames")),
        w("port", `AND(${c(t, "port")}<>"",${c(t, "switch")}<>"",COUNTIFS(PortSwitches,${c(t, "switch")},PortNames,${c(t, "port")})=0)`),
        w("port", `AND(${c(t, "port")}<>"",COUNTIFS(${col(t, "switch")},${c(t, "switch")},${col(t, "port")},${c(t, "port")})>1)`),
        w("port", `AND(${c(t, "port")}<>"",${c(t, "switch")}="")`),
        e("port", `AND(${c(t, "port")}<>"",COUNTIFS(PortSwitches,${c(t, "switch")},PortNames,${c(t, "port")},PortPeerSwitches,"<>")>0)`),
      ];
    }
    case "policies":
      return [
        e("switch", unknown(c(t, "switch"), "SwitchNames")),
        w("status", `${c(t, "status")}="TODO"`),
      ];
    case "credentials": {
      const pw = c(t, "password");
      const reset = `${c(t, "reset")}="Yes"`;
      return [
        e("name", dup("name")),
        e("reset", `AND(${reset},COUNTIF(${col(t, "reset")},"Yes")>1)`),
        e("username", `AND(${reset},LOWER(${c(t, "username")})="cisco")`),
        e(
          "password",
          `AND(${reset},OR(LEN(${pw})<8,ISNUMBER(SEARCH("cisco",${pw})),ISNUMBER(SEARCH("catalyst",${pw})),AND(${c(t, "username")}<>"",ISNUMBER(SEARCH(${c(t, "username")},${pw})))))`,
        ),
      ];
    }
  }
}
