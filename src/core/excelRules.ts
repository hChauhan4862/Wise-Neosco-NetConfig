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

