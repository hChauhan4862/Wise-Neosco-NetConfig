/**
 * Keeping the reference lists (Locations, Networks, Models) complete, and
 * upgrading data saved by earlier versions of the app.
 */
import { catalogModel } from "./catalog";
import { isDefaultCredentialName, normKey, type CellValue, type Row, type Tables } from "./schema";

export interface ListAdditions {
  locations: string[];
  networks: string[];
  models: string[];
}

/** Names used in the data but missing from the lists. */
export function missingListEntries(t: Tables): ListAdditions {
  const have = (rows: Row[], key: string) => new Set(rows.map((r) => normKey(r[key])));
  const collect = (values: unknown[], known: Set<string>) => {
    const seen = new Map<string, string>();
    for (const v of values) {
      if (v === null || v === undefined || String(v).trim() === "") continue;
      const k = normKey(v);
      if (!known.has(k) && !seen.has(k)) seen.set(k, String(v).trim());
    }
    return [...seen.values()];
  };
  return {
    locations: collect([...t.switches.map((s) => s.location), ...t.endpoints.map((e) => e.location)], have(t.locations, "name")),
    networks: collect(t.vlans.map((v) => v.network), have(t.networks, "name")),
    models: collect([...t.switches.map((s) => s.model), ...t.endpoints.map((e) => e.model)], have(t.models, "model")),
  };
}

