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

/** Add the missing list entries (models get their port layout when known). */
export function fillLists(t: Tables): Tables {
  const m = missingListEntries(t);
  if (!m.locations.length && !m.networks.length && !m.models.length) return t;
  const kindOf = (model: string) => {
    if (t.switches.some((s) => normKey(s.model) === normKey(model))) return "Switch";
    const e = t.endpoints.find((x) => normKey(x.model) === normKey(model));
    return e?.type && e.type !== "Unmanaged Switch" ? String(e.type) : e?.type === "Unmanaged Switch" ? "Unmanaged Switch" : "Other";
  };
  return {
    ...t,
    locations: [...t.locations, ...m.locations.map((name) => ({ name, building: null, notes: null }))],
    networks: [...t.networks, ...m.networks.map((name) => ({ name, description: null, notes: null }))],
    models: [
      ...t.models,
      ...m.models.map((model) => {
        const known = catalogModel(model);
        const row: Row = known
          ? { ...known, model }
          : { model, kind: kindOf(model), vendor: null, ports: null, poeBudget: null, console: null, notes: null };
        return row;
      }),
    ],
  };
}

/**
 * Data from earlier versions: ports had a free-text "Connected To" (now Peer
 * Switch / Peer Port for switch links; devices are linked from Endpoints), and
 * switches had a Console column (now per model) and a Credential column (no longer
 * kept: the credential is chosen when connecting).
 */
export function upgradeTables(raw: Partial<Tables> & Record<string, Row[] | undefined>): Tables {
  const t = {
    locations: raw.locations,
    networks: raw.networks,
    models: raw.models,
    vlans: raw.vlans ?? [],
    switches: raw.switches ?? [],
    ports: raw.ports ?? [],
    endpoints: raw.endpoints ?? [],
    credentials: raw.credentials ?? [],
    policies: raw.policies ?? [],
  };
  const switches = new Map(t.switches.map((s) => [normKey(s.name), String(s.name)]));
  const ports = t.ports.map((p) => {
    if (!("connectedTo" in p)) return p;
    const { connectedTo, ...rest } = p;
    const peer = legacyPeer(connectedTo, switches);
    return { ...rest, peerSwitch: rest.peerSwitch ?? peer?.switch ?? null, peerPort: rest.peerPort ?? peer?.port ?? null };
  });
  const sw = t.switches.map((s) => {
    if (!("console" in s) && !("credential" in s)) return s;
    const { console: _c, credential: _k, ...rest } = s;
    void _c;
    void _k;
    return rest;
  });
  const out: Tables = {
    locations: t.locations ?? [],
    networks: t.networks ?? [],
    models: t.models ?? [],
    vlans: t.vlans,
    switches: sw,
    ports,
    endpoints: t.endpoints.map((e) => ("model" in e ? e : { ...e, model: null })),
    credentials: t.credentials,
    policies: t.policies,
  };
  // The lists did not exist before: build them from the data once.
  const filled = t.locations === undefined || t.networks === undefined || t.models === undefined ? fillLists(out) : out;
  return normalizeCredentials(filled);
}

/** "ACCESS-1 te1/0/1" → peer, when ACCESS-1 is a known switch. */
export function legacyPeer(text: unknown, switches: Map<string, string>): { switch: string; port: string | null } | null {
  if (typeof text !== "string" || !text.trim()) return null;
  const t = text.trim();
  const whole = switches.get(normKey(t));
  if (whole) return { switch: whole, port: null };
  const m = /^(\S+)\s+(.+)$/.exec(t);
  const sw = m ? switches.get(normKey(m[1])) : undefined;
  return sw ? { switch: sw, port: m![2].trim() } : null;
}

/**
 * Renaming a referenced row updates every reference, so a rename in the app
 * never leaves broken links (in Excel a rename is delete + add).
 */
export function cascadeRename(t: Tables, table: keyof Tables, before: Row, after: Row): Tables {
  const ren = (rows: Row[], key: string, from: CellValue, to: CellValue): Row[] =>
    rows.map((r) => (normKey(r[key]) === normKey(from) && normKey(from) !== "" ? { ...r, [key]: to } : r));
  const changed = (key: string) => normKey(before[key]) !== normKey(after[key]) || before[key] !== after[key];
  let out = t;
  if (table === "switches" && changed("name")) {
    const [a, b] = [before.name, after.name];
    out = {
      ...out,
      ports: ren(ren(out.ports, "switch", a, b), "peerSwitch", a, b),
      endpoints: ren(out.endpoints, "switch", a, b),
      vlans: ren(out.vlans, "gatewayDevice", a, b),
    };
  }
  if (table === "endpoints" && changed("name")) out = { ...out, vlans: ren(out.vlans, "gatewayDevice", before.name, after.name) };
  if (table === "locations" && changed("name"))
    out = { ...out, switches: ren(out.switches, "location", before.name, after.name), endpoints: ren(out.endpoints, "location", before.name, after.name) };
  if (table === "networks" && changed("name")) out = { ...out, vlans: ren(out.vlans, "network", before.name, after.name) };
  if (table === "models" && changed("model"))
    out = { ...out, switches: ren(out.switches, "model", before.model, after.model), endpoints: ren(out.endpoints, "model", before.model, after.model) };
  if (table === "ports" && changed("port") && normKey(before.switch) === normKey(after.switch)) {
    const match = (r: Row, swKey: string, portKey: string) => normKey(r[swKey]) === normKey(before.switch) && normKey(r[portKey]) === normKey(before.port);
    out = {
      ...out,
      ports: out.ports.map((r) => (match(r, "peerSwitch", "peerPort") ? { ...r, peerPort: after.port } : r)),
      endpoints: out.endpoints.map((r) => (match(r, "switch", "port") ? { ...r, port: after.port } : r)),
    };
  }
  return out;
}

/** How many rows refer to this row (shown before deleting). */
export function referencesTo(t: Tables, table: keyof Tables, row: Row): number {
  const n = (rows: Row[], key: string, v: unknown) => rows.filter((r) => normKey(r[key]) === normKey(v) && normKey(v) !== "").length;
  switch (table) {
    case "switches":
      return n(t.ports, "switch", row.name) + n(t.ports, "peerSwitch", row.name) + n(t.endpoints, "switch", row.name);
    case "locations":
      return n(t.switches, "location", row.name) + n(t.endpoints, "location", row.name);
    case "networks":
      return n(t.vlans, "network", row.name);
    case "models":
      return n(t.switches, "model", row.model) + n(t.endpoints, "model", row.model);
    case "vlans":
      return (
        t.switches.filter((s) => Number(s.mgmtVlan) === Number(row.vlan)).length +
        t.endpoints.filter((e) => Number(e.vlan) === Number(row.vlan)).length +
        t.ports.filter((p) => Number(p.accessVlan) === Number(row.vlan)).length
      );
    default:
      return 0;
  }
}

/**
 * Credentials: the built-in "default" (cisco/cisco) is never stored. Rows that are
 * just the factory login (any name, user cisco, password cisco, not the reset
 * credential) are folded into it.
 */
export function normalizeCredentials(t: Tables): Tables {
  const factory = (c: Row) => isDefaultCredentialName(c.name) || (normKey(c.username) === "cisco" && c.password === "cisco" && c.reset !== true);
  const drop = t.credentials.filter(factory);
  if (!drop.length) return t;
  return { ...t, credentials: t.credentials.filter((c) => !factory(c)) };
}
