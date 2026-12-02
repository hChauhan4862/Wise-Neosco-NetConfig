/** The app's own Excel format: export (formatted, with drop-downs) and import. */
import type { Workbook, Worksheet } from "exceljs";
import { parseCell } from "./net";
import { L, MAX_ROWS, definedNames, highlights, validations } from "./excelRules";
import { portOrder } from "./tree";
import { sampleSite } from "./sample";
import { legacyPeer, normalizeCredentials } from "./lists";
import { DEFAULT_CREDENTIAL, DEPENDS, SITE_FIELDS, TABLES, cellText, emptyTables, normKey, type Row, type Site, type SiteInfo, type TableDef, type Tables } from "./schema";

export const APP_NAME = "Wise Neosco NetConfig";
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
  diagram?: { base64: string; width: number; height: number };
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
  if (opts.diagram) {
    const { base64, width, height } = opts.diagram;
    const image = wb.addImage({base64, extension: "png"});
    wb.addWorksheet("Diagram").addImage(image,{tl:{col:0,row:0},ext:{width,height}});
  }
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
    "• The nested Overview and the Diagram tab are in the app; they always show the current data.",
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

function dataSheet(wb: Workbook, def: TableDef, rows: Row[]) {
  const sensitive = def.id === "credentials";
  const ws = wb.addWorksheet(def.sheet, {
    views: [{ state: "frozen", ySplit: 1 }],
    properties: sensitive ? { tabColor: { argb: C.sensitive } } : undefined,
  });
  ws.columns = def.columns.map((c) => ({ header: c.header + (c.required ? " *" : ""), key: c.key, width: c.width ?? 16 }));
  const head = ws.getRow(1);
  head.height = 22;
  def.columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    headerStyle(cell, c.required);
    cell.note = c.help + (c.options ? `\nAllowed: ${c.options.join(", ")}` : "");
  });
  for (const r of rows) {
    const values = def.columns.map((c) => {
      const v = r[c.key];
      if (v === null || v === undefined || v === "") return null;
      if (c.type === "bool") return v ? "Yes" : "No";
      if (c.type === "int" || c.type === "number") return typeof v === "number" ? v : cellText(c, v);
      return String(v);
    });
    ws.addRow(values);
  }
  for (let i = 2; i <= rows.length + 1; i++) {
    if (i % 2 === 1) ws.getRow(i).eachCell({ includeEmpty: true }, (c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.band } }));
  }
  if (def.id === "credentials" && rows[0] === DEFAULT_CREDENTIAL) {
    const r = ws.getRow(2);
    r.font = { italic: true, color: { argb: C.muted } };
    r.eachCell({ includeEmpty: true }, (cell) => (cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEFF1" } }));
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: def.columns.length } };
  def.columns.forEach((c, i) => {
    if (c.type === "text" || c.type === "ip" || c.type === "cidr" || c.type === "vlanlist" || c.type === "password") ws.getColumn(i + 1).numFmt = "@";
  });

  // Input rules and drop-downs for the whole column, also for rows added later.
  const dv = (ws as unknown as { dataValidations: { add: (range: string, v: object) => void } }).dataValidations;
  for (const rule of validations(def.id)) {
    const col = def.columns.find((c) => c.key === rule.key)!;
    const letter = L(def.id, rule.key);
    dv.add(`${letter}2:${letter}${MAX_ROWS}`, {
      type: rule.type,
      allowBlank: true,
      formulae: [rule.formula],
      showErrorMessage: true,
      errorStyle: rule.style ?? "stop",
      errorTitle: col.header.slice(0, 32),
      error: rule.error.slice(0, 225),
      showInputMessage: true,
      promptTitle: col.header.slice(0, 32),
      prompt: col.help.slice(0, 250),
    });
  }
  // Problems that cannot be blocked while typing are coloured.
  let priority = 1;
  for (const h of highlights(def.id)) {
    const letter = L(def.id, h.key);
    ws.addConditionalFormatting({
      ref: `${letter}2:${letter}${MAX_ROWS}`,
      rules: [
        {
          type: "expression",
          priority: priority++,
          formulae: [h.formula],
          style:
            h.level === "error"
              ? { fill: { type: "pattern", pattern: "solid", bgColor: { argb: C.errBg } }, font: { color: { argb: C.errFg } } }
              : { fill: { type: "pattern", pattern: "solid", bgColor: { argb: C.warnBg } }, font: { color: { argb: C.warnFg } } },
        },
      ],
    });
  }
}

// ------------------------------------------------------------------ import

export interface ImportProblem {
  sheet: string;
  /** Excel row number (1-based), or 0 for the whole sheet. */
  row: number;
  message: string;
}

export interface ParsedWorkbook {
  info: Partial<SiteInfo>;
  tables: Partial<Tables>;
  problems: ImportProblem[];
}

const norm = (s: string) => s.toLowerCase().replace(/[*\s_\-]/g, "");

export async function parseWorkbook(data: ArrayBuffer | Uint8Array): Promise<ParsedWorkbook> {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data instanceof Uint8Array ? (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer) : data);
  } catch (e) {
    throw new Error(`This is not an Excel (.xlsx) file the app can read: ${(e as Error).message}`);
  }
  const problems: ImportProblem[] = [];
  const find = (name: string) => wb.worksheets.find((w) => norm(w.name) === norm(name));
  const known = TABLES.filter((d) => find(d.sheet));
  if (known.length === 0)
    throw new Error(
      `No sheet named ${TABLES.map((t) => t.sheet).join(", ")} was found. Use a file exported from ${APP_NAME} (Export Excel or Download template).`,
    );

  const info: Partial<SiteInfo> = {};
  const siteWs = find("Site");
  if (siteWs) {
    siteWs.eachRow((row, n) => {
      if (n === 1) return;
      const label = text(row.getCell(1).value);
      const f = SITE_FIELDS.find((x) => norm(x.label) === norm(label));
      if (f) info[f.key] = text(row.getCell(2).value);
    });
  }

  const tables: Partial<Tables> = {};
  for (const def of TABLES) {
    const ws = find(def.sheet);
    if (!ws) continue;
    tables[def.id] = readSheet(ws, def, problems);
  }
  if (tables.ports?.some((p) => "connectedTo" in p)) {
    const names = new Map((tables.switches ?? []).map((sw) => [normKey(sw.name), String(sw.name)]));
    tables.ports = tables.ports.map((p) => {
      const { connectedTo, ...rest } = p;
      const peer = legacyPeer(connectedTo, names);
      return { ...rest, peerSwitch: rest.peerSwitch ?? peer?.switch ?? null, peerPort: rest.peerPort ?? peer?.port ?? null };
    });
  }
  // The built-in "default" row (and plain cisco/cisco rows) are not stored.
  if (tables.credentials) {
    const n = normalizeCredentials({ ...emptyTables(), ...tables } as Tables);
    tables.credentials = n.credentials;
    if (tables.switches) tables.switches = n.switches;
  }
  return { info, tables, problems };
}

function readSheet(ws: Worksheet, def: TableDef, problems: ImportProblem[]): Row[] {
  const head = ws.getRow(1);
  const map = new Map<number, (typeof def.columns)[number]>();
  // Files from earlier versions: Ports had "Connected To" (now Peer Switch / Peer Port).
  let legacyConnected: number | null = null;
  head.eachCell((cell, colNo) => {
    const h = norm(text(cell.value));
    if (!h) return;
    const col = def.columns.find((c) => norm(c.header) === h || norm(c.key) === h);
    if (col) map.set(colNo, col);
    else if (def.id === "ports" && h === "connectedto") legacyConnected = colNo;
    else if (def.id === "switches" && h === "console") {
      problems.push({ sheet: ws.name, row: 1, message: "Column “Console” moved to the Models sheet and was ignored here." });
    } else problems.push({ sheet: ws.name, row: 1, message: `Column “${text(cell.value)}” is not used by the app and was ignored.` });
  });
  if (legacyConnected !== null)
    problems.push({
      sheet: ws.name,
      row: 1,
      message: "Old “Connected To” column: switch links were converted to Peer Switch / Peer Port; device connections come from the Endpoints sheet.",
    });
  for (const c of def.columns)
    if (legacyConnected !== null && (c.key === "peerSwitch" || c.key === "peerPort")) continue;
    else if (![...map.values()].includes(c))
      problems.push({
        sheet: ws.name,
        row: 1,
        message: `Column “${c.header}” is missing${c.required ? "" : "; its values are treated as empty"}.`,
      });
  const rows: Row[] = [];
  ws.eachRow({ includeEmpty: false }, (r, n) => {
    if (n === 1) return;
    const raw = new Map<string, unknown>();
    let any = false;
    for (const [colNo, col] of map) {
      const v = r.getCell(colNo).value;
      if (v !== null && v !== undefined && String(text(v)).trim() !== "") any = true;
      raw.set(col.key, v);
    }
    if (!any) return;
    const row: Row = {};
    for (const col of def.columns) {
      const { value, problem } = parseCell(col, raw.has(col.key) ? normalizeExcel(raw.get(col.key)) : null);
      row[col.key] = value;
      if (problem) problems.push({ sheet: ws.name, row: n, message: problem });
    }
    if (legacyConnected !== null) row.connectedTo = text(r.getCell(legacyConnected).value) || null;
    rows.push(row);
  });
  return rows;
}

function normalizeExcel(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (v && typeof v === "object") {
    const o = v as { richText?: { text: string }[]; result?: unknown; text?: unknown; error?: unknown };
    if (o.richText) return o.richText.map((t) => t.text).join("");
    if ("result" in o) return o.result ?? null;
    if ("text" in o) return o.text;
    if ("error" in o) return null;
  }
  return v;
}

function text(v: unknown): string {
  const n = normalizeExcel(v);
  return n === null || n === undefined ? "" : String(n).trim();
}
