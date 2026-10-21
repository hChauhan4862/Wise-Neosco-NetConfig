/** Compare the app's data with an imported file, row by row and cell by cell. */
import { TABLES, rowKey, sameValue, type Row, type TableId, type Tables } from "./schema";

export type RowStatus = "new" | "changed" | "deleted" | "same";

export interface RowDiff {
  key: string;
  status: RowStatus;
  /** Current row in the app (absent for new rows). */
  before?: Row;
  /** Row from the file (absent for deleted rows). */
  after?: Row;
  /** Columns whose value differs (changed rows only). */
  changed: string[];
}

export interface TableDiff {
  table: TableId;
  /** False when the file has no sheet for this table: nothing is touched. */
  inFile: boolean;
  rows: RowDiff[];
  counts: Record<RowStatus, number>;
}

export function diffTables(current: Tables, incoming: Partial<Tables>): TableDiff[] {
  return TABLES.map((def) => {
    const counts: Record<RowStatus, number> = { new: 0, changed: 0, deleted: 0, same: 0 };
    const inc = incoming[def.id];
    if (!inc) {
      return {
        table: def.id,
        inFile: false,
        rows: current[def.id].map((r) => ({ key: rowKey(def, r), status: "same" as const, before: r, after: r, changed: [] })),
        counts: { ...counts, same: current[def.id].length },
      };
    }
    const cur = new Map(current[def.id].map((r) => [rowKey(def, r), r]));
    const rows: RowDiff[] = [];
    const seen = new Set<string>();
    for (const after of inc) {
      const key = rowKey(def, after);
      if (seen.has(key)) continue; // duplicates are reported by validation
      seen.add(key);
      const before = cur.get(key);
      if (!before) {
        rows.push({ key, status: "new", after, changed: [] });
        continue;
      }
      const changed = def.columns.filter((c) => !sameValue(before[c.key], after[c.key])).map((c) => c.key);
      rows.push({ key, status: changed.length ? "changed" : "same", before, after, changed });
    }
    for (const [key, before] of cur) if (!seen.has(key)) rows.push({ key, status: "deleted", before, changed: [] });
    for (const r of rows) counts[r.status]++;
    return { table: def.id, inFile: true, rows, counts };
  });
}

/**
 * The tables after import. With `deleteMissing` false, rows missing from the file
 * are kept (add & update only).
 */
export function applyDiff(current: Tables, diffs: TableDiff[], deleteMissing: boolean): Tables {
  const out = { ...current };
  for (const d of diffs) {
    if (!d.inFile) continue;
    const rows: Row[] = [];
    for (const r of d.rows) {
      if (r.status === "deleted") {
        if (!deleteMissing) rows.push(r.before!);
      } else rows.push(r.after!);
    }
    out[d.table] = rows;
  }
  return out;
}

export function totals(diffs: TableDiff[]): Record<RowStatus, number> {
  const t: Record<RowStatus, number> = { new: 0, changed: 0, deleted: 0, same: 0 };
  for (const d of diffs) if (d.inFile) for (const k of Object.keys(t) as RowStatus[]) t[k] += d.counts[k];
  return t;
}
