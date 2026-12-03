import { ConnectionDot } from "./ConnectionDot";
import { connectionMark, useInventoryConnection } from "../connection";
import { useApp } from "../state";
import { useMemo, useState, type ReactNode } from "react";
import { buildTree, endpointSummary, type LocationNode } from "../../core/tree";
import { TABLE, rowKey, type Row, type TableId, type Tables } from "../../core/schema";
import type { Issue } from "../../core/validate";
import { vlanNames } from "./suggest";
import { setParams, useFlag, useParam } from "../url";

/** Location ▸ Switch ▸ Port ▸ Device, collapsible, searchable, click to edit. */
export function OverviewTree({ tables, issues, onEdit }: { tables: Tables; issues: Issue[]; onEdit: (t: TableId, r: Row) => void }) {
  const connection = useInventoryConnection(useApp().site!.id);
  const [filter, setFilter] = useState("all");
  const filtering = !!connection && filter !== "all";
  const tree = useMemo(() => buildTree(tables).map(location => filtering ? {
    ...location, loose: [], switches: location.switches.filter(({ sw }) => {
      const mark = connectionMark(connection, sw);
      return filter === "connected" ? mark === "connected" : Boolean(mark);
    }),
  } : location).filter(location => !filtering || location.switches.length), [tables, filtering, filter, connection]);
  const vnames = useMemo(() => vlanNames(tables), [tables]);
  const [open, setOpen] = useState<Set<string>>(() => new Set(tree.map((l) => `L:${l.name}`)));
  const [query, setQuery] = useParam("oq", "");
  const [hideEmptyPorts, setHideEmptyPorts] = useFlag("unused", false);

  const issueCount = useMemo(() => {
    const m = new Map<string, { e: number; w: number }>();
    for (const i of issues) {
      const k = `${i.table}:${i.row}`;
      const c = m.get(k) ?? { e: 0, w: 0 };
      if (i.severity === "error") c.e++;
      else c.w++;
      m.set(k, c);
    }
    return m;
  }, [issues]);
  const badge = (t: TableId, r: Row) => {
    const c = issueCount.get(`${t}:${rowKey(TABLE[t], r)}`);
    if (!c) return null;
    const msgs = issues.filter((i) => i.table === t && i.row === rowKey(TABLE[t], r)).map((i) => i.message).join("\n");
    return (
      <span className={`badge ${c.e ? "error" : "warn"}`} title={msgs}>
        {c.e ? `${c.e} error${c.e > 1 ? "s" : ""}` : `${c.w} warning${c.w > 1 ? "s" : ""}`}
      </span>
    );
  };

  const q = query.trim().toLowerCase();
  const hit = (...vals: unknown[]) => !q || vals.some((v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q));
  const vlanText = (v: unknown) => (v === null || v === undefined || v === "" ? "" : `${v}${vnames.get(String(v)) ? ` ${vnames.get(String(v))}` : ""}`);

  const toggle = (k: string) => setOpen((s) => (s.has(k) ? (s.delete(k), new Set(s)) : new Set(s).add(k)));
  const isOpen = (k: string) => !!q || open.has(k);
  const expandAll = () => {
    const all = new Set<string>();
    for (const l of tree) {
      all.add(`L:${l.name}`);
      for (const s of l.switches) {
        all.add(`S:${s.sw.name}`);
        for (const p of s.ports) if (p.endpoints.length) all.add(`P:${s.sw.name}|${p.port.port}`);
      }
    }
    setOpen(all);
  };

  const rows: ReactNode[] = [];
  const line = (key: string, level: number, cells: ReactNode[], opts: { toggleKey?: string; kind: string; onClick?: () => void }) =>
    rows.push(
      <tr key={key} className={`tree-${opts.kind}`}>
        <td style={{ paddingLeft: 10 + level * 22 }}>
          {opts.toggleKey ? (
            <button className="twisty" onClick={() => toggle(opts.toggleKey!)} aria-expanded={isOpen(opts.toggleKey)} aria-label="Expand">
              {isOpen(opts.toggleKey) ? "▾" : "▸"}
            </button>
          ) : (
            <span className="twisty-space" />
          )}
          {opts.onClick ? (
            <button className="linkish" onClick={opts.onClick}>
              {cells[0]}
            </button>
          ) : (
            cells[0]
          )}
        </td>
        {cells.slice(1).map((c, i) => (
          <td key={i}>{c}</td>
        ))}
      </tr>,
    );

  const renderLoc = (l: LocationNode) => {
    const swMatches = l.switches.filter(
      (s) =>
        hit(s.sw.name, s.sw.model, s.sw.mgmtIp, s.sw.role) ||
        s.ports.some((p) => hit(p.port.port, p.port.description, p.port.peerSwitch) || p.endpoints.some((e) => hit(e.name, e.ip, e.type))) ||
        s.otherEndpoints.some((e) => hit(e.name, e.ip, e.type)),
    );
    const looseMatches = l.loose.filter((e) => hit(e.name, e.ip, e.type));
    if (q && !hit(l.name) && swMatches.length === 0 && looseMatches.length === 0) return;
    const devCount = l.switches.reduce((n, s) => n + s.ports.reduce((m, p) => m + p.endpoints.length, 0) + s.otherEndpoints.length, 0) + l.loose.length;
    const lk = `L:${l.name}`;
    line(lk, 0, [<b>{l.name}</b>, "Location", "", "", "", <span className="muted">{`${l.switches.length} switches · ${devCount} devices`}</span>, ""], { toggleKey: lk, kind: "loc" });
    if (!isOpen(lk)) return;
    for (const s of q && !hit(l.name) ? swMatches : l.switches) {
      const sk = `S:${s.sw.name}`;
      const summary = endpointSummary(s);
      line(
        sk,
        1,
        [
          <b><ConnectionDot mark={connectionMark(connection, s.sw)} />{String(s.sw.name)}</b>,
          String(s.sw.role ?? "Switch"),
          String(s.sw.model ?? ""),
          vlanText(s.sw.mgmtVlan),
          <code>{String(s.sw.mgmtIp ?? "")}</code>,
          <span className="chips">
            <span className="chip same">{s.ports.length} ports</span>
            {summary.map((x) => (
              <span key={x.type} className="chip same">
                {x.count} {x.type}
              </span>
            ))}
          </span>,
          <span className="row-actions">
            {badge("switches", s.sw)}
            <button
              className="connect-btn"
              title={`Open Connect with ${s.sw.name}`}
              onClick={() => setParams({ page: "connect", sw: String(s.sw.name) }, { push: true })}
            >
              Connect
            </button>
          </span>,
        ],
        { toggleKey: sk, kind: "sw", onClick: () => onEdit("switches", s.sw) },
      );
      if (!isOpen(sk)) continue;
      for (const p of s.ports) {
        const pMatch = hit(p.port.port, p.port.description, p.port.peerSwitch, s.sw.name) || p.endpoints.some((e) => hit(e.name, e.ip, e.type));
        if (q && !pMatch) continue;
        if (hideEmptyPorts && !p.endpoints.length && !p.peer) continue;
        const pk = `P:${s.sw.name}|${p.port.port}`;
        const vlan = p.port.mode === "trunk" ? `trunk ${p.port.allowedVlans ?? "all"}` : vlanText(p.port.accessVlan);
        line(
          pk,
          2,
          [
            <code>{String(p.port.port)}</code>,
            p.peer ? "Uplink" : "Port",
            <span className={`mode mode-${p.port.mode ?? "none"}`}>{String(p.port.mode ?? "—")}</span>,
            vlan,
            "",
            <span>
              {p.port.poe ? <span className="chip new">PoE</span> : null} {String(p.port.description ?? "")}
              {p.peer ? <b> ⇄ {p.peer.switch} {p.peer.port ?? ""}</b> : null}
            </span>,
            badge("ports", p.port),
          ],
          { toggleKey: p.endpoints.length ? pk : undefined, kind: "port", onClick: () => onEdit("ports", p.port) },
        );
        if (p.endpoints.length && isOpen(pk))
          for (const e of p.endpoints)
            line(`E:${e.name}`, 3, [String(e.name), String(e.type ?? ""), "", vlanText(e.vlan), <code>{String(e.ip ?? "DHCP")}</code>, String(e.notes ?? ""), badge("endpoints", e)], {
              kind: "dev",
              onClick: () => onEdit("endpoints", e),
            });
      }
      for (const e of s.otherEndpoints)
        if (hit(e.name, e.ip, e.type) || hit(s.sw.name))
          line(
            `E:${e.name}`,
            2,
            [String(e.name), String(e.type ?? ""), "", vlanText(e.vlan), <code>{String(e.ip ?? "")}</code>, <span className="muted">port {String(e.port ?? "?")} is not in Ports</span>, badge("endpoints", e)],
            { kind: "dev", onClick: () => onEdit("endpoints", e) },
          );
    }
    for (const e of q && !hit(l.name) ? looseMatches : l.loose)
      line(
        `E:${e.name}`,
        1,
        [String(e.name), String(e.type ?? ""), "", vlanText(e.vlan), <code>{String(e.ip ?? "")}</code>, <span className="muted">{e.switch ? `switch ${e.switch} not found` : "not connected to a switch"}</span>, badge("endpoints", e)],
        { kind: "dev", onClick: () => onEdit("endpoints", e) },
      );
  };
  for (const l of tree) renderLoc(l);

  const empty = tables.switches.length + tables.endpoints.length === 0;
  return (
    <>
      <p className="muted help">Everything nested: Location ▸ Switch ▸ Port ▸ Device. Click a name to edit it. Always up to date with the other tabs.</p>
      <div className="toolbar">
        {connection && <select aria-label="Connection filter" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="all">All devices</option>
          <option value="connected">Connected device</option>
          <option value="model">Connected model</option>
        </select>}

        <input className="search" placeholder="Search name, IP, port, description…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="check">
          <input type="checkbox" checked={hideEmptyPorts} onChange={(e) => setHideEmptyPorts(e.target.checked)} /> Hide unused ports
        </label>
        <span className="grow" />
        <button onClick={expandAll}>Expand all</button>
        <button onClick={() => setOpen(new Set())}>Collapse all</button>
      </div>
      <div className="table-wrap">
        <table className="grid tree">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Model / Mode</th>
              <th>VLAN</th>
              <th>IP</th>
              <th>Details</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows}
            {(empty || rows.length === 0) && (
              <tr>
                <td colSpan={7} className="empty-row">
                  {empty ? "No switches or devices yet. Add them in the other tabs, or import an Excel file." : "Nothing matches."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

