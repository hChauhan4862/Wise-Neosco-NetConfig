import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Store, type Settings, type Snapshot } from "../core/store";
import type { Site } from "../core/schema";
import { validate, type Issue } from "../core/validate";
import { topologySvg } from "./topoImage";
import { svgToPng } from "./components/TopologySvg";
import { exportWorkbook } from "../core/excel";
import { saveFile, XLSX_MIME } from "../platform/native";
import { setParams, useParam } from "./url";
import { debug, setSecrets } from "../platform/debuglog";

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
  /** What undo / redo would do on the open site (the action's name), null when nothing. */
  undoState: { undo: string | null; redo: string | null };
  undo(): Promise<void>;
  redo(): Promise<void>;
  /** Make a History version the current data. */
  restore(v: Snapshot): Promise<void>;
  /** Delete the open site's versions, keeping one "History cleanup" version. */
  clearHistory(): Promise<void>;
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

export function safeName(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "site";
}

export function AppProvider({
  store,
  onLock,
  toast,
  children,
}: {
  store: Store;
  onLock: () => void;
  toast: AppState["toast"];
  children: ReactNode;
}) {
  const [settings, setSettingsState] = useState<Settings | null>(null);
  const [sites, setSites] = useState<Site[]>([]);

  const reload = useCallback(async () => {
    const [s, list] = await Promise.all([store.settings(), store.sites()]);
    setSettingsState(s);
    setSites(list);
  }, [store]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const setSettings = useCallback(
    async (s: Settings) => {
      await store.saveSettings(s);
      setSettingsState(s);
    },
    [store],
  );

  // The site in the URL wins (reload / shared link), then the last one used.
  const [siteParam] = useParam("site", "");
  const site = useMemo(() => {
    if (!settings) return null;
    return sites.find((s) => s.id === siteParam) ?? sites.find((s) => s.id === settings.activeSiteId) ?? sites[0] ?? null;
  }, [settings, sites, siteParam]);
  // Keep the URL pointing at the site on screen.
  useEffect(() => {
    if (site && siteParam !== site.id) setParams({ site: site.id });
  }, [site, siteParam]);

  // Debug log: mask every stored password wherever it would appear.
  useEffect(() => {
    setSecrets(sites.flatMap((s) => s.tables.credentials.map((c) => String(c.password ?? ""))));
  }, [sites]);

  const issues = useMemo(() => (site ? validate(site.tables) : []), [site]);

  const put = useCallback((saved: Site) => {
    setSites((list) => {
      const rest = list.filter((x) => x.id !== saved.id);
      return [...rest, saved].sort((a, b) => a.info.name.localeCompare(b.info.name));
    });
  }, []);

  const saveSite = useCallback(
    async (s: Site, reason: string, opts: { backedUp?: boolean } = {}) => {
      debug("data", `Save ${s.info.name}: ${reason}${opts.backedUp ? " (already in Excel)" : ""}`);
      let saved = await store.saveSite(s, reason);
      if (opts.backedUp) saved = await store.markExported(saved);
      put(saved);
      return saved;
    },
    [store, put],
  );

  // Undo / redo of the open site. Reads the names of the steps whenever the site changes.
  const [undoState, setUndoState] = useState<AppState["undoState"]>({ undo: null, redo: null });
  useEffect(() => {
    let live = true;
    if (!site) setUndoState({ undo: null, redo: null });
    else void store.undoState(site).then((u) => live && setUndoState(u), () => live && setUndoState({ undo: null, redo: null }));
    return () => {
      live = false;
    };
  }, [site, store]);

  const stepping = useRef(false);
  const step = useCallback(
    async (dir: "undo" | "redo") => {
      if (!site || stepping.current) return;
      stepping.current = true;
      try {
        const r = dir === "undo" ? await store.undo(site.id) : await store.redo(site.id);
        if (!r) return;
        debug("data", `${dir === "undo" ? "Undo" : "Redo"} ${site.info.name}: ${r.action}`);
        put(r.site);
        toast(`${dir === "undo" ? "Undone" : "Redone"}: ${r.action}`);
      } catch (e) {
        toast((e as Error).message, "error");
      } finally {
        stepping.current = false;
      }
    },
    [site, store, put, toast],
  );

  const restore = useCallback(
    async (v: Snapshot) => {
      debug("data", `Restore ${v.site.info.name} to ${new Date(v.at).toISOString()}: ${v.reason}`);
      put(await store.restore(v));
    },
    [store, put],
  );

  const clearHistory = useCallback(async () => {
    if (!site) return;
    debug("data", `Clear history of ${site.info.name}`);
    put(await store.clearHistory(site.id));
  }, [site, store, put]);

  const selectSite = useCallback(
    async (id: string) => {
      if (!settings) return;
      // A different site starts on its overview, without the previous site's filters.
      setParams({ site: id, tab: null, q: null, oq: null, only: null, sw: null, cred: null, host: null, sel: null, loc: null }, { push: true });
      await setSettings({ ...settings, activeSiteId: id });
    },
    [settings, setSettings],
  );

  const exportSite = useCallback(
    async (s: Site, opts: { asOf?: number; suffix?: string } = {}) => {
      let diagram;
      let imageError = "";
      try {
        const svg = topologySvg(s.tables, s.info.name, s.diagramPositions);
        if (svg) {
          const png = await svgToPng(svg, 1);
          const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(new Blob([Uint8Array.from(png)], { type: "image/png" }));
          });
          diagram = { base64, width: header.getUint32(16), height: header.getUint32(20) };
        }
      } catch (e) {
        imageError = (e as Error).message;
      }
      const bytes = await exportWorkbook(s, { asOf: opts.asOf, diagram });
      const name = `${safeName(s.info.name)}_${fileStamp(opts.asOf)}${opts.suffix ?? ""}.xlsx`;
      const saved = await saveFile(name, bytes, XLSX_MIME);
      if (!saved) return;
      if (!opts.asOf) {
        const marked = await store.markExported(s);
        setSites((list) => list.map((x) => (x.id === marked.id ? marked : x)));
      }
      if (imageError) toast(`Exported ${name} without its diagram image. ${imageError}`, "error");
      else toast(`Exported ${name}`);
    },
    [store, toast],
  );

  if (!settings) return <div className="boot">Loading…</div>;

  return (
    <Ctx.Provider value={{ store, settings, sites, site, issues, setSettings, saveSite, undoState, undo: () => step("undo"), redo: () => step("redo"), restore, clearHistory, selectSite, reload, exportSite, lock: onLock, toast }}>
      {children}
    </Ctx.Provider>
  );
}
