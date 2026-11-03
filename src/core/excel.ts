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

