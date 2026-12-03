import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Store, type Snapshot, type Settings } from "../core/store";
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
  canUndo: boolean;
  canRedo: boolean;
  stepHistory(direction: "undo" | "redo"): Promise<void>;
  restoreVersion(snapshot: Snapshot): Promise<void>;
  clearHistory(id: string): Promise<void>;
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

  // Navigation is per site. History remains available independently of these session redo choices.
  const redo = useRef(new Map<string, Snapshot[]>());
  const historyBusy = useRef(false);
  const [canUndo, setCanUndo] = useState(false);
  useEffect(() => {
    let current = true;
    setCanUndo(false);
    if (site) void store.history(site.id).then(list => {
      if (current) setCanUndo(list.some(entry => entry.reason !== "History cleanup" && (site.historyParent === undefined || entry.key === site.historyParent)));
    }).catch(() => undefined);
    return () => { current = false; };
  }, [site, store]);

  const saveSite = useCallback(
    async (s: Site, reason: string, opts: { backedUp?: boolean } = {}) => {
      debug("data", `Save ${s.info.name}: ${reason}${opts.backedUp ? " (already in Excel)" : ""}`);
      let saved = await store.saveSite(s, reason);
      if (saved.historyParent !== s.historyParent) redo.current.delete(s.id);
      if (opts.backedUp) saved = await store.markExported(saved);
      setSites((list) => {
        const rest = list.filter((x) => x.id !== saved.id);
        return [...rest, saved].sort((a, b) => a.info.name.localeCompare(b.info.name));
      });
      return saved;
    },
    [store],
  );

  const restoreVersion = async (snapshot: Snapshot) => {
    redo.current.delete(snapshot.site.id);
    await store.restore(snapshot);
    await reload();
  };

  const clearHistory = async (id: string) => {
    await store.clearHistory(id);
    redo.current.delete(id);
    await reload();
  };

  const stepHistory = async (direction: "undo" | "redo") => {
    if (!site || historyBusy.current) return;
    historyBusy.current = true;
    try {
      const list = await store.history(site.id);
      const forward = redo.current.get(site.id) ?? [];
      const previous = site.historyParent === undefined ? list[0] : list.find(s => s.key === site.historyParent);
      const snapshot = direction === "undo" ? previous : forward.at(-1);
      if (!snapshot || snapshot.reason === "History cleanup") return;
      await store.restore(snapshot, direction === "undo" ? "Undo" : "Redo");
      if (direction === "undo") {
        const saved = (await store.history(site.id))[0];
        if (saved?.reason === "Undo" && saved.restoredFrom === snapshot.key) redo.current.set(site.id, [...forward, saved]);
      } else {
        redo.current.set(site.id, forward.slice(0, -1));
      }
      await reload();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      historyBusy.current = false;
    }
  };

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
    <Ctx.Provider value={{ store, settings, sites, site, issues, setSettings, saveSite, canUndo, canRedo: !!site && !!redo.current.get(site.id)?.length, stepHistory, restoreVersion, clearHistory, selectSite, reload, exportSite, lock: onLock, toast }}>
      {children}
    </Ctx.Provider>
  );
}
