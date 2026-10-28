import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Store, type Settings } from "../core/store";
import type { Site } from "../core/schema";
import { validate, type Issue } from "../core/validate";
import { exportWorkbook } from "../core/excel";
import { saveFile, XLSX_MIME } from "../platform/native";
import { setParams, useParam } from "./url";

export interface AppState {
  store: Store;
  settings: Settings;
  sites: Site[];
  site: Site | null;
  issues: Issue[];
  setSettings(s: Settings): Promise<void>;
  /** Save the site; the previous version is snapshotted first with `reason`. */
  /** `backedUp`: the result is already in an Excel file (e.g. the file just imported), so no export reminder. */
  saveSite(site: Site, reason: string, opts?: { backedUp?: boolean }): Promise<Site>;
  selectSite(id: string): Promise<void>;
  reload(): Promise<void>;
  exportSite(site: Site, opts?: { asOf?: number; suffix?: string }): Promise<void>;
  lock(): void;
  toast(msg: string, kind?: "ok" | "error"): void;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside provider");
  return v;
}

export function fileStamp(t = Date.now()): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

