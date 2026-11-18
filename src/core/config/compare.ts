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

