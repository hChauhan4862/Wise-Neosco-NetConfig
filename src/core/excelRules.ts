/**
 * Excel-side checks for the exported workbook:
 *  - data validation (drop-downs linked across sheets, input rules) that stops
 *    wrong values while typing, and
 *  - conditional formatting that colours problems Excel cannot block, such as
 *    an IP outside its VLAN's subnet (red = error, amber = please check).
 * Cross-sheet references always go through workbook names: the portable way
 * that Excel, LibreOffice and Google Sheets all accept.
 */
import { TABLE, type TableId } from "./schema";

export const MAX_ROWS = 2000;
const R = MAX_ROWS;

export function colLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Column letter of a field. */
export function L(t: TableId, key: string): string {
  const i = TABLE[t].columns.findIndex((c) => c.key === key);
  if (i < 0) throw new Error(`no column ${t}.${key}`);
  return colLetter(i + 1);
}
/** Cell of the first data row, column fixed, row relative: `$F2`. */
const c = (t: TableId, key: string) => `$${L(t, key)}2`;
/** Whole column of this sheet: `$A$2:$A$2000`. */
const col = (t: TableId, key: string) => `$${L(t, key)}$2:$${L(t, key)}$${R}`;
const abs = (t: TableId, key: string) => `${TABLE[t].sheet}!${col(t, key)}`;

