import { useEffect, useMemo, useRef, useState } from "react";
import { ALT, dialogOpen, typing } from "../shortcuts";
import { DEFAULT_CREDENTIAL, TABLES, TABLE, cellText, rowKey, type Row, type TableId } from "../../core/schema";
import { useApp } from "../state";
import { RowEditor } from "../components/RowEditor";
import type { Issue } from "../../core/validate";
import { MarkDot, MarkFilter } from "../components/MarkDot";
import { DeviceIcon, glyphKind } from "../deviceIcons";
import { markOf, useConnected } from "../connection";
import { OverviewTree } from "../components/OverviewTree";
import { useSuggestions } from "../components/suggest";
import { setParams, useFlag, useParam } from "../url";
import { confirmDialog } from "../dialog";
import { cascadeRename, fillLists, missingListEntries, referencesTo } from "../../core/lists";

/** Tabs in dependency order (same as the Excel sheets): a tab only refers to tabs on its left. */
const TAB_ORDER: TableId[] = TABLES.map((t) => t.id);

type Tab = TableId | "overview";

export function InventoryPage() {
  const app = useApp();
  const site = app.site!;
  const [tabParam] = useParam("tab", "overview");
  const tab: Tab = tabParam === "overview" || TABLES.some((t) => t.id === tabParam) ? (tabParam as Tab) : "overview";
  const setTab = (t: Tab) => setParams({ tab: t === "overview" ? null : t, q: null, only: null });
  const [query, setQuery] = useParam("q", "");
  const [onlyProblems, setOnlyProblems] = useFlag("only", false);
  const conn = useConnected(site.id);
  const [onlyConn, setOnlyConn] = useFlag("conn", false);
  const connRows = conn ? site.tables.switches.filter((r) => markOf(conn, r)).length : 0;
  const [editing, setEditing] = useState<{ table: TableId; row: Row | null } | null>(null);
  const [showPw, setShowPw] = useState(false);
  const tableTab: TableId = tab === "overview" ? "switches" : tab;
  const def = TABLE[tableTab];
  const rows = site.tables[tableTab];
  const suggest = useSuggestions(site.tables);

  const byRow = useMemo(() => {
    const m = new Map<string, Issue[]>();
    for (const i of app.issues) if (i.table === tableTab) m.set(i.row, [...(m.get(i.row) ?? []), i]);
    return m;
  }, [app.issues, tableTab]);
  const tableIssues = byRow.get("") ?? [];

  const visible = rows.filter((r) => {
    if (onlyProblems && !byRow.has(rowKey(def, r))) return false;
    if (onlyConn && conn && tableTab === "switches" && !markOf(conn, r)) return false;
    if (!query) return true;
    const q = query.toLowerCase();
    return def.columns.some((c) => c.type !== "password" && cellText(c, r[c.key]).toLowerCase().includes(q));
  });

  const save = async (table: TableId, next: Row[], reason: string) => {
    try {
      await app.saveSite({ ...site, tables: { ...site.tables, [table]: next } }, reason);
    } catch (e) {
      app.toast((e as Error).message, "error");
    }
  };

  const onSave = async (r: Row) => {
    if (!editing) return;
    const { table, row: old } = editing;
    const d = TABLE[table];
    const all = site.tables[table];
    let next: Row[];
    if (old) next = all.map((x) => (x === old ? r : x));
    else next = [...all, r];
    // Only one reset credential.
    if (table === "credentials" && r.reset === true) next = next.map((x) => (x === r ? x : { ...x, reset: false }));
    setEditing(null);
    // A rename updates every row that refers to it.
    let tables = { ...site.tables, [table]: next };
    if (old) tables = cascadeRename(tables, table, old, r);
    try {
      await app.saveSite({ ...site, tables }, old ? `Before editing ${d.title} “${rowKey(d, old).replace("|", " ")}”` : `Before adding to ${d.title}`);
    } catch (e) {
      app.toast((e as Error).message, "error");
    }
  };

  const missing = useMemo(() => missingListEntries(site.tables), [site.tables]);
  const missingCount = missing.locations.length + missing.networks.length + missing.models.length;
  const addMissing = async () => {
    try {
      await app.saveSite({ ...site, tables: fillLists(site.tables) }, "Before adding missing locations, networks and models");
    } catch (e) {
      app.toast((e as Error).message, "error");
    }
  };

  const onDelete = async (r: Row) => {
    const label = rowKey(def, r).replace("|", " ");
    const refs = referencesTo(site.tables, tableTab, r);
    const ok = await confirmDialog(
      `Delete “${label}” from ${def.title}?${refs ? ` ${refs} other row(s) still refer to it and will show an error until you change them.` : ""} It stays in History and can be restored.`,
      { title: "Delete", okText: "Delete", danger: true },
    );
    if (!ok) return;
    await save(
      tableTab,
      rows.filter((x) => x !== r),
      `Before deleting ${def.title} “${label}”`,
    );
  };

  const counts = (id: TableId) => {
    const errs = app.issues.filter((i) => i.table === id && i.severity === "error").length;
    const warns = app.issues.filter((i) => i.table === id && i.severity === "warning").length;
    return { errs, warns };
  };

  const existing = useMemo(() => {
    if (!editing) return new Set<string>();
    const d = TABLE[editing.table];
    return new Set(site.tables[editing.table].filter((r) => r !== editing.row).map((r) => rowKey(d, r)));
  }, [site.tables, editing]);

  // Alt+N adds a row; [ and ] go to the previous / next table.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (dialogOpen() || editing) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyN") {
      e.preventDefault();
      setEditing({ table: tableTab, row: null });
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e) || (e.key !== "[" && e.key !== "]")) return;
    e.preventDefault();
    const order: Tab[] = ["overview", ...TAB_ORDER];
    const i = order.indexOf(tab) + (e.key === "]" ? 1 : -1);
    setTab(order[(i + order.length) % order.length]);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  return (
    <section className="page fill">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "overview"} className={tab === "overview" ? "active" : ""} onClick={() => setTab("overview")}>
          Overview <span className="count">tree</span>
        </button>
        {TAB_ORDER.map((id) => TABLE[id]).map((t) => {
          const c = counts(t.id);
          return (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "active" : ""} onClick={() => setTab(t.id)}>
              <span className="step">{TAB_ORDER.indexOf(t.id) + 1}</span>
              {t.title} <span className="count">{site.tables[t.id].length}</span>
              {c.errs > 0 && <span className="badge error">{c.errs}</span>}
              {c.errs === 0 && c.warns > 0 && <span className="badge warn">{c.warns}</span>}
            </button>
          );
        })}
      </div>
      {missingCount > 0 && (
        <div className="banner warn">
          <span>
            Used but not in the lists:{" "}
            {[
              missing.locations.length && `${missing.locations.length} location(s) (${missing.locations.slice(0, 3).join(", ")}${missing.locations.length > 3 ? "…" : ""})`,
              missing.networks.length && `${missing.networks.length} network(s) (${missing.networks.slice(0, 3).join(", ")})`,
              missing.models.length && `${missing.models.length} model(s) (${missing.models.slice(0, 3).join(", ")}${missing.models.length > 3 ? "…" : ""})`,
            ]
              .filter(Boolean)
              .join(", ")}
            . Known Cisco models get their port layout automatically.
          </span>
          <button onClick={() => void addMissing()}>Add to lists</button>
        </div>
      )}
      {tab === "overview" ? (
        <OverviewTree tables={site.tables} issues={app.issues} onEdit={(table, row) => setEditing({ table, row })} />
      ) : (
        <>
      <p className="muted help">{def.help}</p>
      {tableIssues.map((i) => (
        <div key={i.message} className={`banner ${i.severity === "error" ? "bad" : "warn"}`}>
          {i.message}
        </div>
      ))}
      <div className="toolbar">
        <input className="search" placeholder={`Search ${def.title.toLowerCase()}…`} value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="check">
          <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Only rows with problems
        </label>
        {tableTab === "switches" && <MarkFilter c={conn} on={onlyConn} set={setOnlyConn} count={connRows} />}
        {tab === "credentials" && (
          <label className="check">
            <input type="checkbox" checked={showPw} onChange={(e) => setShowPw(e.target.checked)} /> Show passwords
          </label>
        )}
        <span className="grow" />
        <button className="primary" onClick={() => setEditing({ table: tableTab, row: null })} title={`Add a row (${ALT} N)`}>
          + Add
        </button>
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              {def.columns.map((c) => (
                <th key={c.key} title={c.help}>
                  {c.header}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {tableTab === "credentials" && (
              <tr className="builtin">
                {def.columns.map((c) => (
                  <td key={c.key}>{c.key === "password" && !showPw ? "••••••" : c.key === "reset" ? "No" : String(DEFAULT_CREDENTIAL[c.key] ?? "")}</td>
                ))}
                <td className="row-actions">
                  <span className="badge muted">built in</span>
                </td>
              </tr>
            )}
            {visible.map((r, idx) => {
              const k = rowKey(def, r);
              const iss = byRow.get(k) ?? [];
              const bad = iss.some((i) => i.severity === "error");
              return (
                <tr key={k + idx} className={iss.length ? (bad ? "row-bad" : "row-warn") : ""}>
                  {def.columns.map((c) => {
                    const ci = iss.filter((i) => i.column === c.key);
                    const v = cellText(c, r[c.key]);
                    return (
                      <td key={c.key} className={ci.length ? (ci.some((i) => i.severity === "error") ? "cell-bad" : "cell-warn") : ""} title={ci.map((i) => i.message).join("\n")}>
                        {tableTab === "switches" && c.key === "name" && <MarkDot c={conn} sw={r} />}
                        {c.key === "name" && (tableTab === "switches" || tableTab === "endpoints") && v && (
                          <DeviceIcon kind={glyphKind(r, tableTab === "endpoints" ? String(r.type || "Other") : undefined)} size={14} className="cell-icon" />
                        )}
                        {((tableTab === "endpoints" && c.key === "type") || (tableTab === "models" && c.key === "kind")) && v && <DeviceIcon kind={v} size={14} className="cell-icon" />}
                        {c.type === "password" && v && !showPw ? "••••••" : v}
                        {c.key === "reset" && r.reset === true && " ★"}
                      </td>
                    );
                  })}
                  <td className="row-actions">
                    <button onClick={() => setEditing({ table: tableTab, row: r })}>Edit</button>
                    <button className="ghost-danger" onClick={() => void onDelete(r)} aria-label="Delete">
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
            {visible.length === 0 && (
              <tr>
                <td colSpan={def.columns.length + 1} className="empty-row">
                  {rows.length === 0 ? `No ${def.title.toLowerCase()} yet. Add one, or import an Excel file.` : "Nothing matches."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <IssueList issues={app.issues.filter((i) => i.table === tableTab && i.row !== "")} />
        </>
      )}
      {editing && (
        <RowEditor
          def={TABLE[editing.table]}
          row={editing.row}
          existing={existing}
          suggest={suggest}
          onClose={() => setEditing(null)}
          onSave={(r) => void onSave(r)}
        />
      )}
    </section>
  );
}

export function IssueList({ issues, title = "Problems" }: { issues: Issue[]; title?: string }) {
  if (!issues.length) return null;
  const errs = issues.filter((i) => i.severity === "error").length;
  return (
    <details className="issues" open={issues.length <= 12}>
      <summary>
        {title}: {errs} error{errs === 1 ? "" : "s"}, {issues.length - errs} warning{issues.length - errs === 1 ? "" : "s"}
      </summary>
      <ul>
        {issues.map((i, n) => (
          <li key={n} className={i.severity}>
            <b>{TABLE[i.table].title}{i.row ? ` · ${i.label ?? i.row.replace("|", " ")}` : ""}</b> {i.message}
          </li>
        ))}
      </ul>
    </details>
  );
}
