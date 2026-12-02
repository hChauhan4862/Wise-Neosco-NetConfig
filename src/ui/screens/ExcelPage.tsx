import { useMemo, useRef, useState } from "react";
import { exportWorkbook, parseWorkbook, type ParsedWorkbook } from "../../core/excel";
import { applyDiff, diffTables, totals, type RowDiff, type RowStatus, type TableDiff } from "../../core/diff";
import { SITE_FIELDS, TABLE, cellText, newSite, type SiteInfo } from "../../core/schema";
import { validate } from "../../core/validate";
import { saveFile, XLSX_MIME } from "../../platform/native";
import { useApp } from "../state";
import { IssueList } from "./InventoryPage";
import { confirmDialog } from "../dialog";
import { fillLists, missingListEntries } from "../../core/lists";

interface Pending {
  file: string;
  parsed: ParsedWorkbook;
  diffs: TableDiff[];
  info: Partial<SiteInfo>;
}

export function ExcelPage() {
  const app = useApp();
  const site = app.site!;
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = async (f: File) => {
    setBusy(true);
    try {
      const parsed = await parseWorkbook(await f.arrayBuffer());
      setPending({ file: f.name, parsed, diffs: diffTables(site.tables, parsed.tables), info: parsed.info });
    } catch (e) {
      app.toast((e as Error).message, "error");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const template = async () => {
    const bytes = await exportWorkbook(newSite("New site"), { examples: true });
    await saveFile("Wise-Neosco-NetConfig_template.xlsx", bytes, XLSX_MIME);
  };

  if (pending) return <ImportPreview pending={pending} onDone={() => setPending(null)} />;

  const n = Object.values(site.tables).reduce((a, t) => a + t.length, 0);
  return (
    <section className="page">
      <header className="page-head">
        <div>
          <p className="muted">Excel is the backup and the way to edit many rows at once.</p>
        </div>
      </header>
      <div className="action-cards">
        <div className="card action-card">
          <h3>Export</h3>
          <p className="muted">
            Everything in <b>{site.info.name}</b> ({n} rows, including credentials with their passwords) as one formatted Excel file.
          </p>
          <div className="action-foot">
            <button className="primary" onClick={() => void app.exportSite(site)}>
              Export Excel
            </button>
            <span className="muted small">
              Last export: {site.exportedAt ? new Date(site.exportedAt).toLocaleString() : "never"} · older versions: History
            </span>
          </div>
        </div>
        <div className="card action-card">
          <h3>Import</h3>
          <p className="muted">
            Pick a file exported from this app (or the template). You will see every new, changed and deleted row before anything is saved.
          </p>
          <input ref={input} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])} />
          <div className="action-foot">
            <button className="primary" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? "Reading…" : "Choose Excel file…"}
            </button>
            <span className="muted small">Nothing changes until you confirm the preview.</span>
          </div>
        </div>
        <div className="card action-card">
          <h3>Template</h3>
          <p className="muted">A blank workbook with one example row per sheet, drop-downs, and a Read Me sheet that explains every column.</p>
          <div className="action-foot">
            <button className="primary" onClick={() => void template()}>
              Download template
            </button>
            <span className="muted small">Same sheets and columns as an export.</span>
          </div>
        </div>
      </div>
    </section>
  );
}

const STATUS_LABEL: Record<RowStatus, string> = { new: "New", changed: "Changed", deleted: "Deleted", same: "Unchanged" };

function ImportPreview({ pending, onDone }: { pending: Pending; onDone: () => void }) {
  const app = useApp();
  const site = app.site!;
  const [tab, setTab] = useState(pending.diffs.find((d) => d.inFile && d.counts.new + d.counts.changed + d.counts.deleted > 0)?.table ?? pending.diffs.find((d) => d.inFile)!.table);
  const [show, setShow] = useState<Record<RowStatus, boolean>>({ new: true, changed: true, deleted: true, same: false });
  const [busy, setBusy] = useState(false);
  const [addLists, setAddLists] = useState(true);
  const t = totals(pending.diffs);

  const infoChanges = SITE_FIELDS.filter((f) => pending.info[f.key] !== undefined && (pending.info[f.key] ?? "") !== (site.info[f.key] ?? ""));
  const after = (del: boolean) => {
    const out = applyDiff(site.tables, pending.diffs, del);
    return addLists ? fillLists(out) : out;
  };
  const missing = useMemo(() => missingListEntries(applyDiff(site.tables, pending.diffs, false)), [pending, site.tables]);
  const missingCount = missing.locations.length + missing.networks.length + missing.models.length;
  const issuesKeep = useMemo(() => validate(after(false)), [pending, addLists]); // eslint-disable-line react-hooks/exhaustive-deps
  const otherSite = pending.info.name && pending.info.name.trim().toLowerCase() !== site.info.name.trim().toLowerCase();
  const errors = issuesKeep.filter((i) => i.severity === "error");
  const nothing = t.new + t.changed + t.deleted === 0 && infoChanges.length === 0;

  const commit = async (deleteMissing: boolean) => {
    if (
      deleteMissing &&
      !(await confirmDialog(`Delete ${t.deleted} row${t.deleted === 1 ? "" : "s"} that are not in the file? They stay in History.`, { title: "Import with deletions", okText: "Delete and import", danger: true }))
    )
      return;
    setBusy(true);
    try {
      const info = { ...site.info };
      for (const f of infoChanges) info[f.key] = String(pending.info[f.key] ?? "");
      const tables = after(deleteMissing);
      // No export reminder for what the import brought in: the imported file is the backup.
      // It still shows if the data now has something that is in neither that file nor the last
      // export (rows kept from before that were never exported, or edits made before the import).
      const wasExported = !(site.updatedAt > (site.exportedAt ?? 0));
      const sameAsFile = diffTables(tables, pending.parsed.tables).every((d) => d.inFile && d.counts.new + d.counts.changed + d.counts.deleted === 0);
      await app.saveSite({ ...site, info, tables }, `Before importing ${pending.file}${deleteMissing ? " (with deletions)" : ""}`, {
        backedUp: wasExported || sameAsFile,
      });
      app.toast(`Imported ${pending.file}: ${t.new} new, ${t.changed} changed${deleteMissing ? `, ${t.deleted} deleted` : ""}.`);
      onDone();
    } catch (e) {
      app.toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const d = pending.diffs.find((x) => x.table === tab)!;
  const def = TABLE[tab];
  const rows = d.rows.filter((r) => show[r.status]);

  return (
    <section className="page">
      <header className="page-head">
        <div>
          <h1>Review import</h1>
          <p className="muted">
            {pending.file} → {site.info.name}. Nothing is saved until you choose below.
          </p>
        </div>
        <button onClick={onDone}>Cancel</button>
      </header>

      {otherSite && (
        <div className="banner warn">
          <span>
            This file is for the site <b>{pending.info.name}</b>, but you are importing into <b>{site.info.name}</b>. If that is not intended, cancel and pick
            the right site, or use Sites → New site from Excel.
          </span>
        </div>
      )}
      <div className="summary">
        <span className="chip new">{t.new} new</span>
        <span className="chip changed">{t.changed} changed</span>
        <span className="chip deleted">{t.deleted} not in file</span>
        <span className="chip same">{t.same} unchanged</span>
      </div>

      {infoChanges.length > 0 && (
        <div className="card info-diff">
          <b>Site details</b>
          {infoChanges.map((f) => (
            <div key={f.key}>
              {f.label}: <del>{site.info[f.key] || "—"}</del> → <ins>{pending.info[f.key] || "—"}</ins>
            </div>
          ))}
        </div>
      )}

      {pending.parsed.problems.length > 0 && (
        <details className="issues" open>
          <summary>File notes ({pending.parsed.problems.length})</summary>
          <ul>
            {pending.parsed.problems.map((p, i) => (
              <li key={i} className="warning">
                <b>
                  {p.sheet}
                  {p.row ? ` row ${p.row}` : ""}
                </b>{" "}
                {p.message}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="tabs">
        {pending.diffs.map((x) => (
          <button key={x.table} className={x.table === tab ? "active" : ""} onClick={() => setTab(x.table)} disabled={!x.inFile} title={x.inFile ? "" : "Sheet not in the file: left unchanged"}>
            {TABLE[x.table].title}
            {!x.inFile && <span className="count">not in file</span>}
            {x.inFile && x.counts.new > 0 && <span className="badge new">+{x.counts.new}</span>}
            {x.inFile && x.counts.changed > 0 && <span className="badge changed">~{x.counts.changed}</span>}
            {x.inFile && x.counts.deleted > 0 && <span className="badge deleted">−{x.counts.deleted}</span>}
          </button>
        ))}
      </div>

      <div className="toolbar">
        {(Object.keys(STATUS_LABEL) as RowStatus[]).map((s) => (
          <label key={s} className={`check legend ${s}`}>
            <input type="checkbox" checked={show[s]} onChange={(e) => setShow({ ...show, [s]: e.target.checked })} />
            {STATUS_LABEL[s]} ({d.counts[s]})
          </label>
        ))}
      </div>

      <div className="table-wrap">
        <table className="grid diff">
          <thead>
            <tr>
              <th>Status</th>
              {def.columns.map((c) => (
                <th key={c.key}>{c.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <DiffRow key={r.key + r.status} r={r} cols={def.columns} />
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={def.columns.length + 1} className="empty-row">
                  Nothing to show with these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <IssueList issues={issuesKeep} title="Checks on the result" />

      <div className="commit card">
        {nothing ? (
          <p>The file matches the app’s data. Nothing to import.</p>
        ) : (
          <>
            <p>
              <b>How should rows that are not in the file be handled?</b>
              {errors.length > 0 && <span className="error"> The result has {errors.length} error(s); you can import and fix them in Inventory.</span>}
            </p>
            {missingCount > 0 && (
              <label className="check" style={{ marginBottom: 10 }}>
                <input type="checkbox" checked={addLists} onChange={(e) => setAddLists(e.target.checked)} />
                Also add what the file uses but the lists lack: {[missing.locations.length && `${missing.locations.length} location(s)`, missing.networks.length && `${missing.networks.length} network(s)`, missing.models.length && `${missing.models.length} model(s)`].filter(Boolean).join(", ")}
              </label>
            )}
            <div className="actions left">
              <button className="primary" disabled={busy} onClick={() => void commit(false)}>
                Add &amp; update only{t.deleted ? ` (keep ${t.deleted})` : ""}
              </button>
              {t.deleted > 0 && (
                <button className="danger" disabled={busy} onClick={() => void commit(true)}>
                  Add, update &amp; delete {t.deleted}
                </button>
              )}
              <button onClick={onDone}>Cancel</button>
            </div>
            <p className="muted small">The current data is saved to History before importing.</p>
          </>
        )}
      </div>
    </section>
  );
}

function DiffRow({ r, cols }: { r: RowDiff; cols: (typeof TABLE)["vlans"]["columns"] }) {
  return (
    <tr className={`st-${r.status}`}>
      <td className="st-label">{STATUS_LABEL[r.status]}</td>
      {cols.map((c) => {
        const before = r.before ? cellText(c, r.before[c.key]) : "";
        const after = r.after ? cellText(c, r.after[c.key]) : "";
        if (r.status === "changed" && r.changed.includes(c.key)) {
          return (
            <td key={c.key} className="cell-changed">
              {before && <del>{before}</del>}
              {before && after && " → "}
              {after ? <ins>{after}</ins> : <em>(empty)</em>}
            </td>
          );
        }
        return <td key={c.key}>{r.status === "deleted" ? before : after}</td>;
      })}
    </tr>
  );
}
