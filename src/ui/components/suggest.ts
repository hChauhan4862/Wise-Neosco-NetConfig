import { useMemo } from "react";
import { normKey, type Row, type TableId, type Tables } from "../../core/schema";
import { portOrder } from "../../core/tree";

/** Values offered in a form field, given the row being edited (linkage between tables). */
export type Suggest = (table: TableId, key: string, row: Record<string, string>) => string[] | null;

export function useSuggestions(t: Tables): Suggest {
  return useMemo(() => {
    const uniq = (xs: unknown[]) => [...new Set(xs.filter((x) => x !== null && x !== undefined && x !== "").map(String))];
    const switches = uniq(t.switches.map((s) => s.name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const vlans = uniq(t.vlans.map((v) => v.vlan)).sort((a, b) => Number(a) - Number(b));
    const locations = uniq(t.locations.map((l) => l.name));
    const networks = uniq(t.networks.map((n) => n.name));
    const switchModels = uniq(t.models.filter((m) => m.kind === "Switch").map((m) => m.model));
    const allModels = uniq(t.models.map((m) => m.model));
    const devices = uniq([...switches, ...t.endpoints.map((e) => e.name)]);
    const portsOf = (sw: string) =>
      t.ports
        .filter((p: Row) => normKey(p.switch) === normKey(sw))
        .map((p) => String(p.port))
        .sort(portOrder);
    return (table, key, row) => {
      if (key === "location") return locations;
      if (key === "kind" || key === "console") return null;
      if (key === "mgmtVlan" || key === "accessVlan" || key === "nativeVlan" || key === "vlan") return vlans;
      if (key === "network" && table === "vlans") return networks;
      if (key === "gatewayDevice") return devices;
      if (key === "model" && table === "switches") return switchModels;
      if (key === "model" && table === "endpoints") return allModels;
      if (key === "switch" || key === "peerSwitch") return switches;
      if (key === "port" && table === "endpoints") return row.switch ? portsOf(row.switch) : [];
      if (key === "peerPort") return row.peerSwitch ? portsOf(row.peerSwitch) : [];
      return null;
    };
  }, [t]);
}

/** VLAN id → name, for labels next to VLAN numbers. */
export function vlanNames(t: Tables): Map<string, string> {
  return new Map(t.vlans.map((v) => [String(v.vlan), String(v.name ?? "")]));
}
