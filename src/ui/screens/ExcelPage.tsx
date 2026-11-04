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
    await saveFile("Cisco-Tool_template.xlsx", bytes, XLSX_MIME);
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

