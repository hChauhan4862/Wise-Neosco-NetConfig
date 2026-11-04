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

