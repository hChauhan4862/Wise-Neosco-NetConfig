/** The app's own Excel format: export (formatted, with drop-downs) and import. */
import type { Workbook, Worksheet } from "exceljs";
import { parseCell } from "./net";
import { L, MAX_ROWS, definedNames, highlights, validations } from "./excelRules";
import { portOrder } from "./tree";
import { sampleSite } from "./sample";
import { legacyPeer, normalizeCredentials } from "./lists";
import { DEFAULT_CREDENTIAL, DEPENDS, SITE_FIELDS, TABLES, cellText, emptyTables, normKey, type Row, type Site, type SiteInfo, type TableDef, type Tables } from "./schema";

export const APP_NAME = "Cisco Tool";
const FORMAT_VERSION = 1;

const C = {
  header: "FF1F4E5F",
  headerText: "FFFFFFFF",
  required: "FFFFD966",
  band: "FFF3F7F9",
  title: "FF1F4E5F",
  muted: "FF5F6B73",
  sensitive: "FFC0392B",
  errBg: "FFF8CBCB",
  errFg: "FF9C0006",
  warnBg: "FFFFE9A8",
  warnFg: "FF7A5300",
};

async function excel() {
  const mod = await import("exceljs");
  return (mod.default ?? mod) as typeof import("exceljs");
}

export interface ExportOptions {
  /** Include example rows (template download). */
  examples?: boolean;
  /** When the data was taken (history exports). */
  asOf?: number;
}

export async function exportWorkbook(site: Pick<Site, "info" | "tables">, opts: ExportOptions = {}): Promise<Uint8Array> {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  wb.creator = APP_NAME;
  wb.created = new Date(opts.asOf ?? Date.now());
  // The template is a small, consistent example site, so every link between sheets works.
  const src = opts.examples ? { info: { ...sampleSite().info, name: site.info.name || "New site" }, tables: sampleSite().tables } : site;
  // The built-in "default" credential is listed first so Excel's drop-downs offer it.
  const tables = { ...src.tables, ports: sortPorts(src.tables.ports), credentials: [DEFAULT_CREDENTIAL, ...src.tables.credentials] };
  readMe(wb, src.info, opts);
  siteSheet(wb, src.info);
  // Data sheets in dependency order: a sheet only refers to sheets on its left.
  for (const def of TABLES) dataSheet(wb, def, tables[def.id]);
  for (const [name, ref] of definedNames()) wb.definedNames.add(ref, name);
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

/** Ports grouped by switch (in Switches order), then natural port order: the port drop-downs need the grouping. */
function sortPorts(ports: Row[]): Row[] {
  const order = new Map<string, number>();
  ports.forEach((p) => {
    const k = String(p.switch ?? "").toLowerCase();
    if (!order.has(k)) order.set(k, order.size);
  });
  return [...ports].sort(
    (a, b) =>
      order.get(String(a.switch ?? "").toLowerCase())! - order.get(String(b.switch ?? "").toLowerCase())! ||
      portOrder(String(a.port ?? ""), String(b.port ?? "")),
  );
}

function readMe(wb: Workbook, info: SiteInfo, opts: ExportOptions) {
  const ws = wb.addWorksheet("Read Me", { properties: { tabColor: { argb: C.title } } });
  ws.columns = [{ width: 22 }, { width: 26 }, { width: 70 }];
  const title = ws.addRow([`${APP_NAME} – ${info.name || "Site"}`]);
  title.font = { bold: true, size: 16, color: { argb: C.title } };
  ws.addRow([`Exported ${new Date(opts.asOf ?? Date.now()).toLocaleString()} · format ${FORMAT_VERSION}`]).font = { color: { argb: C.muted }, italic: true };
  ws.addRow([]);
  const how = [
    "How to use this file",
    "• The sheets are in dependency order; fill them left to right: Credentials, Locations, Networks, Models → VLANs (uses Networks) → Switches (uses Models, Locations, VLANs, Credentials) → Ports (uses Switches, VLANs) → Endpoints (uses Switches, Ports, VLANs, Models, Locations). Keep the header row (row 1) as it is.",
    "• Columns marked * are required. Click a cell to see what it expects; drop-downs list the allowed values.",
    "• The sheets are linked: switch, VLAN and credential columns offer only names from their own sheets, and an endpoint's Port lists the ports of the chosen switch. Add the switch / VLAN / credential first.",
    "• Excel refuses values that break a rule (duplicate names or IPs, bad IP or VLAN). Problems it cannot block are coloured: RED = error (e.g. IP outside its VLAN subnet, unknown VLAN), AMBER = please check (e.g. access port without VLAN).",
    "• Pasting can bypass Excel's checks; the app checks everything again when you import.",
    "• The nested Overview and the Topology diagram are in the app; they always show the current data.",
    "• Rows are matched by their key column (shown below). Changing a key (e.g. renaming a switch) counts as deleting the old row and adding a new one.",
    "• Import the file in the app (Import / Export). You will see every new, changed and deleted row before anything is saved, and choose whether deletions apply.",
    "• A sheet you remove from the file is ignored on import (its data in the app is kept).",
    "• The Credentials sheet holds passwords in plain text. Share this file carefully.",
  ];
  ws.addRow([how[0]]).font = { bold: true, size: 12 };
  for (const l of how.slice(1)) {
    const r = ws.addRow([l]);
    ws.mergeCells(r.number, 1, r.number, 3);
    r.alignment = { wrapText: true, vertical: "top" };
    r.height = 30;
  }
  ws.addRow([]);
  ws.addRow(["Sheet", "Column", "Meaning"]).eachCell((c) => headerStyle(c));
  for (const def of TABLES) {
    const keyCols = def.key.map((k) => def.columns.find((c) => c.key === k)!.header).join(" + ");
    const uses = DEPENDS[def.id];
    const r = ws.addRow([def.sheet, `Key: ${keyCols}`, `${def.help}${uses.length ? ` Uses: ${uses.join(", ")}.` : ""}`]);
    r.font = { bold: true };
    r.getCell(3).alignment = { wrapText: true };
    for (const c of def.columns) {
      const extra = c.options ? ` (${c.options.join(", ")})` : "";
      const row = ws.addRow(["", c.header + (c.required ? " *" : ""), c.help + extra]);
      row.getCell(3).alignment = { wrapText: true };
    }
  }
}

function headerStyle(cell: import("exceljs").Cell, required = false) {
  cell.font = { bold: true, color: { argb: required ? "FF1F1F1F" : C.headerText } };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: required ? C.required : C.header } };
  cell.alignment = { vertical: "middle" };
  cell.border = { bottom: { style: "thin", color: { argb: "FF999999" } } };
}

function siteSheet(wb: Workbook, info: SiteInfo) {
  const ws = wb.addWorksheet("Site");
  ws.columns = [{ header: "Field", width: 18 }, { header: "Value", width: 50 }];
  ws.getRow(1).eachCell((c) => headerStyle(c));
  for (const f of SITE_FIELDS) ws.addRow([f.label, info[f.key]]);
}

