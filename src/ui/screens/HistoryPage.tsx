import { useEffect, useMemo, useState } from "react";
import type { Snapshot } from "../../core/store";
import { diffTables, totals, type TableDiff } from "../../core/diff";
import { SITE_FIELDS, TABLE, cellText, type Row, type Site } from "../../core/schema";
import { useApp } from "../state";
import { confirmDialog } from "../dialog";

/** One line per changed cell / row, for the details list. */
function describe(before: Site, after: Site): { lines: string[]; diffs: TableDiff[] } {
  const diffs = diffTables(before.tables, after.tables);
  const lines: string[] = [];
  for (const f of SITE_FIELDS) {
    const a = String(before.info[f.key] ?? "");
    const b = String(after.info[f.key] ?? "");
    if (a !== b) lines.push(`Site · ${f.label}: ${a || "—"} → ${b || "—"}`);
  }
  for (const d of diffs) {
    const def = TABLE[d.table];
    for (const r of d.rows) {
      const name = r.key.replace("|", " ");
      if (r.status === "new") lines.push(`${def.title} · added ${name}`);
      else if (r.status === "deleted") lines.push(`${def.title} · removed ${name}`);
      else if (r.status === "changed")
        for (const k of r.changed) {
          const col = def.columns.find((c) => c.key === k)!;
          const show = (v: Row[string]) => (col.type === "password" ? "••••" : cellText(col, v) || "—");
          lines.push(`${def.title} · ${name} · ${col.header}: ${show(r.before![k])} → ${show(r.after![k])}`);
        }
    }
  }
  if (JSON.stringify(before.diagramPositions ?? {}) !== JSON.stringify(after.diagramPositions ?? {})) lines.push("Diagram layout changed");
  return { lines, diffs };
}

/** Reasons are stored as "Before …"; the table shows the action itself. */
const actionText = (reason: string) => {
  const t = reason.replace(/^Before\s+/i, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export function HistoryPage() {
  const app = useApp();
  const site = app.site!;
  const [list, setList] = useState<Snapshot[] | null>(null);

  useEffect(() => {
    setList(null);
    let current = true;
    void app.store.history(site.id).then(entries => { if (current) setList(entries); }).catch(error => app.toast(String(error), "error"));
    return () => { current = false; };
  }, [site.id, site.updatedAt, site.historyParent]); // eslint-disable-line react-hooks/exhaustive-deps

  // Each version holds the data BEFORE its action; the data AFTER it is the next newer
  // version (or the current data). Their difference is what that action changed.
  const rows = useMemo(
    () =>
      (list ?? []).map((s, i) => {
        const after = i === 0 ? site : list![i - 1].site;
        const { lines, diffs } = describe(s.site, after);
        return { s, lines, t: totals(diffs) };
      }),
    [list, site],
  );

  const treeRows = useMemo(() => {
    const versions = new Map(rows.map(row => [row.s.key, row]));
    const children = new Map<string | null, typeof rows>();
    rows.forEach((row, i) => {
      const parent = row.s.restoredFrom ?? (row.s.site.historyBranch === undefined ? rows[i + 1]?.s.key : row.s.site.historyBranch);
      const key = parent && versions.has(parent) && parent < row.s.key ? parent : null;
      const siblings = children.get(key) ?? [];
      siblings.push(row);
      children.set(key, siblings);
    });
    const result: (typeof rows[number] & { depth: number })[] = [];
    const stack = (children.get(null) ?? []).map(row => ({ ...row, depth: 0 })).reverse();
    while (stack.length) {
      const row = stack.pop()!;
      result.push(row);
      for (const child of [...(children.get(row.s.key) ?? [])].reverse()) stack.push({ ...child, depth: row.depth + 1 });
    }
    return result;
  }, [rows]);

  const restore = async (s: Snapshot) => {
    const t = totals(diffTables(site.tables, s.site.tables));
    const n = t.new + t.changed + t.deleted;
    const what = n === 0 ? "It has the same rows as now." : `Compared with now: ${t.new} row(s) come back, ${t.changed} change, ${t.deleted} go away.`;
    if (!(await confirmDialog(`Restore ${site.info.name} as it was on ${new Date(s.at).toLocaleString()}? ${what} The current version is kept in History.`, { title: "Restore", okText: "Restore" }))) return;
    try {
      await app.restoreVersion(s);
      app.toast("Restored.");
    } catch (e) {
      app.toast((e as Error).message, "error");
    }
  };

  const count = (s: Snapshot) => Object.values(s.site.tables).reduce((a, t) => a + t.length, 0);

  return (
    <section className="page fill">
      <header className="page-head">
        <p className="muted">
          Before every change the data is saved as a version, so each action can be undone. The last {app.settings.historyLimit} versions of {site.info.name} are kept
          (Settings). Connecting to or reading a device never changes the data.
        </p>
      </header>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th>Time</th>
              <th>Action</th>
              <th>What it changed</th>
              <th>Rows before</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr className="current">
              <td>{new Date(site.updatedAt).toLocaleString()}</td>
              <td>
                <b>Current data</b>
              </td>
              <td />
              <td>{Object.values(site.tables).reduce((a, t) => a + t.length, 0)}</td>
              <td className="row-actions">
                <button onClick={() => void app.exportSite(site)}>Export</button>
              </td>
            </tr>
            {treeRows.map(({ s, lines, t, depth }) => (
              <tr key={s.key}>
                <td style={{ whiteSpace: "nowrap" }}>{new Date(s.at).toLocaleString()}</td>
                <td className="hist-reason" style={{ paddingInlineStart: 10 + Math.min(depth, 12) * 12 }}>
                  {depth > 0 && <span className="muted" aria-hidden>↳ </span>}{actionText(s.reason)}
                  {s.restoredFrom && <div className="muted small">From {list?.find(entry => entry.key === s.restoredFrom) ? new Date(Number(s.restoredFrom.split(":").at(-1))).toLocaleString() : "an older version"}</div>}
                </td>
                <td>
                  {lines.length === 0 ? (
                    <span className="muted small">nothing</span>
                  ) : (
                    <>
                      <span className="hist-changes">
                        {t.new > 0 && <span className="chip new">+{t.new} added</span>}
                        {t.changed > 0 && <span className="chip changed">~{t.changed} changed</span>}
                        {t.deleted > 0 && <span className="chip deleted">−{t.deleted} removed</span>}
                        {lines.length === 1 && <span className="small">{lines[0]}</span>}
                      </span>
                      {lines.length > 1 && (
                        <details className="hist-more">
                          <summary>{lines.length} details</summary>
                          <ul>
                            {lines.slice(0, 300).map((l, i) => (
                              <li key={i}>{l}</li>
                            ))}
                            {lines.length > 300 && <li className="muted">… and {lines.length - 300} more (export both versions to compare everything)</li>}
                          </ul>
                        </details>
                      )}
                    </>
                  )}
                </td>
                <td>{count(s)}</td>
                <td className="row-actions">
                  <button onClick={() => void app.exportSite(s.site, { asOf: s.at, suffix: "_history" })} title="Excel of the data before this action">
                    Export
                  </button>
                  <button disabled={s.reason === "History cleanup"} onClick={() => void restore(s)} title="Go back to the data before this action">
                    Restore
                  </button>
                </td>
              </tr>
            ))}
            {list && list.length === 0 && (
              <tr>
                <td colSpan={5} className="empty-row">
                  No earlier versions yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
