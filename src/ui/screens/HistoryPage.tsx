import { useEffect, useMemo, useState } from "react";
import type { Snapshot } from "../../core/store";
import { historyGraph, type GraphRow } from "../../core/historyGraph";
import { MOD, isMac } from "../shortcuts";
import { diffTables, totals, type TableDiff } from "../../core/diff";
import { SITE_FIELDS, TABLE, cellText, type Row, type Site } from "../../core/schema";
import { useApp } from "../state";
import { Icon } from "../components/Icon";
import { sameTables } from "../../core/store";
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
  return { lines, diffs };
}

/** Devices whose place in the diagram differs between two versions. */
function moved(before: Site, after: Site): number {
  const a = before.diagramPositions ?? {},
    b = after.diagramPositions ?? {};
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).length;
}

/** What a version changed: the data (in the Excel file), the diagram layout, or both. */
function KindIcons({ data, layout }: { data: boolean; layout: boolean }) {
  if (!data && !layout) return null;
  return (
    <span className="hist-kinds">
      {data && (
        <span className="hist-kind data" title="Inventory data changed: export Excel to keep a copy">
          <Icon name="sheet" size={13} />
        </span>
      )}
      {layout && (
        <span className="hist-kind layout" title="Diagram layout changed (where devices are drawn): not in the Excel rows">
          <Icon name="network" size={13} />
        </span>
      )}
    </span>
  );
}

const LANE = 14;
const DOT_Y = 19;
const laneX = (l: number) => 9 + l * LANE;

/** The branch lines and the dot of one version. */
function Graph({ row, width, kind }: { row: GraphRow<Snapshot>; width: number; kind: "current" | "undone" | "branch" | "main" }) {
  const x = laneX(row.lane);
  return (
    <div className="hgraph" style={{ width }} aria-hidden>
      <svg width={width} height={DOT_Y + 10} className="hgraph-top">
        {row.through.map((l) => (
          <line key={`t${l}`} x1={laneX(l)} x2={laneX(l)} y1={0} y2={DOT_Y + 10} />
        ))}
        {row.from.map((l) =>
          l === row.lane ? (
            <line key={`f${l}`} x1={x} x2={x} y1={0} y2={DOT_Y} />
          ) : (
            <path key={`f${l}`} d={`M${laneX(l)} 0 C${laneX(l)} ${DOT_Y * 0.7} ${x} ${DOT_Y * 0.4} ${x} ${DOT_Y}`} />
          ),
        )}
        {row.down && <line x1={x} x2={x} y1={DOT_Y} y2={DOT_Y + 10} />}
        <circle cx={x} cy={DOT_Y} r={kind === "current" ? 6 : 4.5} className={`hdot ${kind}`} />
      </svg>
      {/* Lines continue down when the row is taller (details opened). */}
      {[...row.through, ...(row.down ? [row.lane] : [])].map((l) => (
        <span key={l} className="hgraph-rest" style={{ left: laneX(l) - 1 }} />
      ))}
    </div>
  );
}

export function HistoryPage() {
  const app = useApp();
  const site = app.site!;
  const [list, setList] = useState<Snapshot[] | null>(null);

  useEffect(() => {
    let live = true;
    void app.store.history(site.id).then(
      (l) => live && setList(l),
      (e) => app.toast((e as Error).message, "error"),
    );
    return () => {
      live = false;
    };
  }, [site.id, site.head, site.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const all = list ?? [];
    const byKey = new Map(all.map((v) => [v.key, v]));
    const head = site.head ?? all[0]?.key;
    // Versions on the current line (current and older), and the ones redo brings back.
    const main = new Set<string>();
    for (let k: string | null | undefined = head; k && byKey.has(k); k = byKey.get(k)!.parent) main.add(k);
    const undone = new Set(site.redo ?? []);
    return historyGraph(all, head).map((row) => {
      const v = row.node;
      const parent = v.parent ? byKey.get(v.parent) : undefined;
      const { lines, diffs } = parent ? describe(parent.site, v.site) : { lines: [], diffs: [] };
      const kind: "current" | "undone" | "branch" | "main" = v.key === head ? "current" : undone.has(v.key) ? "undone" : main.has(v.key) ? "main" : "branch";
      const data = parent ? !sameTables(parent.site, v.site) : false;
      const layout = parent ? moved(parent.site, v.site) : 0;
      return { row, v, parent, lines, t: totals(diffs), kind, data, layout };
    });
  }, [list, site.head, site.redo]);
  const width = laneX(Math.max(0, ...rows.map((r) => Math.max(r.row.lane, ...r.row.through, ...r.row.from)))) + 10;

  const restore = async (v: Snapshot) => {
    const t = totals(diffTables(site.tables, v.site.tables));
    const n = t.new + t.changed + t.deleted;
    const what = n === 0 ? "It has the same rows as now." : `Compared with now: ${t.new} row(s) come back, ${t.changed} change, ${t.deleted} go away.`;
    const ok = await confirmDialog(
      `Go back to ${site.info.name} as it was after “${v.reason}” (${new Date(v.at).toLocaleString()})? ${what}\n\nNothing is deleted: the current version stays in History and you can come back to it.`,
      { title: "Restore this version", okText: "Restore" },
    );
    if (!ok) return;
    try {
      await app.restore(v);
      app.toast(`Restored: ${v.reason}`);
    } catch (e) {
      app.toast((e as Error).message, "error");
    }
  };

  const count = (s: Site) => Object.values(s.tables).reduce((a, t) => a + t.length, 0);
  const label = { current: "Current", undone: "Undone", branch: "Other branch", main: "" } as const;
  const tip = {
    current: "The data you have now",
    undone: `Undone: redo (${MOD} ${isMac ? "Shift Z" : "Y"}) brings it back`,
    branch: "Left when a change was made after an undo or restore. Restore it to continue from there.",
    main: "",
  } as const;

  return (
    <section className="page fill">
      <header className="page-head">
        <p className="muted">
          Every change is kept as a version: <Icon name="sheet" size={12} /> inventory data (goes into the Excel file), <Icon name="network" size={12} /> diagram layout. Undo ({MOD} Z) and Redo step along the line; Restore jumps to any version. Nothing is lost: a change made after an undo or a restore
          starts a new branch, and the other one stays here. The newest {app.settings.historyLimit} versions of {site.info.name} are kept (Settings).
        </p>
      </header>
      <div className="table-wrap">
        <table className="grid hist-table">
          <thead>
            <tr>
              <th>Version</th>
              <th>What it changed</th>
              <th>Rows</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ row, v, parent, lines, t, kind, data, layout }) => (
              <tr key={v.key} className={`hist-${kind}`}>
                <td className="hist-version">
                  <Graph row={row} width={width} kind={kind} />
                  <div className="hist-what">
                    <span className="hist-reason">
                      <KindIcons data={data} layout={layout > 0} />
                      {v.reason}
                      {label[kind] && (
                        <span className={`hist-tag ${kind}`} title={tip[kind]}>
                          {label[kind]}
                        </span>
                      )}
                    </span>
                    <span className="muted small">{new Date(v.at).toLocaleString()}</span>
                  </div>
                </td>
                <td>
                  {!parent ? (
                    <span className="muted small">{v.reason === "History cleanup" ? "History was cleared; this is the data at that time." : "Oldest kept version."}</span>
                  ) : lines.length === 0 ? (
                    <span className="muted small">{layout ? `Diagram: ${layout} device${layout === 1 ? "" : "s"} moved` : "No change"}</span>
                  ) : (
                    <>
                      {layout > 0 && <span className="muted small">Diagram: {layout} moved · </span>}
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
                <td>{count(v.site)}</td>
                <td className="row-actions">
                  <button onClick={() => void app.exportSite(kind === "current" ? site : { ...site, ...v.site }, kind === "current" ? {} : { asOf: v.at, suffix: "_history" })} title="Excel of this version">
                    Export
                  </button>
                  <button disabled={kind === "current"} onClick={() => void restore(v)} title={kind === "current" ? "This is the current data" : "Make this version the current data"}>
                    Restore
                  </button>
                </td>
              </tr>
            ))}
            {list === null && (
              <tr>
                <td colSpan={4} className="empty-row">
                  Loading…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
