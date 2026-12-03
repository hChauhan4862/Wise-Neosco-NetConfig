import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Store } from "./core/store";
import { defaultKV, requestPersistence } from "./platform/kv";
import { isNative } from "./platform/native";
import { IDLE_LIMIT_MS, clearSession, loadSession, saveSession, touchSession } from "./platform/session";
import { LockScreen } from "./ui/screens/LockScreen";
import { AppProvider, useApp } from "./ui/state";
import { InventoryPage } from "./ui/screens/InventoryPage";
import { ExcelPage } from "./ui/screens/ExcelPage";
import { ConnectPage } from "./ui/screens/ConnectPage";
import { HistoryPage } from "./ui/screens/HistoryPage";
import { SitesPage } from "./ui/screens/SitesPage";
import { SettingsPage } from "./ui/screens/SettingsPage";
import { TopologyPage } from "./ui/screens/TopologyPage";
import { Brand } from "./ui/components/Brand";
import { Icon, type IconName } from "./ui/components/Icon";
import { ALT, MOD, dialogOpen, isMac, typing } from "./ui/shortcuts";
import { ShortcutsDialog } from "./ui/components/Shortcuts";
import { installUpdate, useStartupUpdateCheck, useUpdate } from "./ui/updates";
import { useParam } from "./ui/url";
import { DialogHost, confirmDialog } from "./ui/dialog";
import { getActiveConnection, markText, useConnected } from "./ui/connection";
import { CliSession } from "./core/cli/session";
import { debug } from "./platform/debuglog";

type Page = "inventory" | "topology" | "excel" | "connect" | "history" | "sites" | "settings";

const NAV: { id: Page; label: string; icon: IconName }[] = [
  { id: "inventory", label: "Inventory", icon: "table" },
  { id: "topology", label: "Diagram", icon: "network" },
  { id: "connect", label: "Connect", icon: "plug" },
  { id: "excel", label: "Import / Export", icon: "sheet" },
  { id: "history", label: "History", icon: "history" },
];

/** Pages without a tab: Settings (gear) and Sites (site drop-down → Manage sites…). */
const PAGE_LABEL: Record<Page, string> = { ...Object.fromEntries(NAV.map((n) => [n.id, n.label])), settings: "Settings", sites: "Sites" } as Record<Page, string>;
const MANAGE_SITES = "__manage_sites__";

interface Toast {
  id: number;
  msg: string;
  kind: "ok" | "error";
}

export default function App() {
  const kv = useMemo(() => defaultKV(), []);
  const [store, setStore] = useState<Store | null>(null);
  // Checking for a kept session before showing the lock screen.
  const [booting, setBooting] = useState(true);
  const [toasts, setToasts] = useState<Toast[]>([]);
  // The console session stays connected while locked: the app is hidden, not unmounted.
  const [locked, setLocked] = useState(false);

  const toast = useCallback((msg: string, kind: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    debug("toast", `${kind}: ${msg}`);
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 9000 : 4000);
  }, []);

  useEffect(() => {
    void requestPersistence();
    // A reload within the auto-lock time does not ask for the password again.
    void (async () => {
      try {
        const meta = await Store.meta(kv);
        const key = meta ? await loadSession(meta.createdAt) : null;
        if (key) setStore(await Store.fromKey(kv, key));
      } catch {
        await clearSession();
      } finally {
        setBooting(false);
      }
    })();
  }, [kv]);

  const unlocked = async (s: Store) => {
    debug("app", "unlocked");
    setStore(s);
    setLocked(false);
    const meta = await Store.meta(kv);
    if (meta) await saveSession(s.cryptoKey, meta.createdAt);
  };

  const lock = useCallback(() => {
    debug("app", "locked");
    void clearSession();
    setLocked(true);
  }, []);

  const logout = () => {
    void clearSession();
    setStore(null);
    setLocked(false);
  };

  if (booting) return <div className="boot">Loading…</div>;

  return (
    <>
      {(!store || locked) && (
        <LockScreen
          kv={kv}
          relock={locked}
          onUnlocked={(s) => void unlocked(s)}
          onErased={() => {
            void clearSession();
            setStore(null);
            setLocked(false);
          }}
        />
      )}
      {store && (
        <div className={locked ? "hidden" : undefined}>
          <AppProvider store={store} onLock={lock} toast={toast}>
            <Shell locked={locked} logout={logout} />
          </AppProvider>
        </div>
      )}
      <DialogHost />
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </>
  );
}

function Shell({ locked, logout }: { locked: boolean; logout: () => void }) {
  const app = useApp();
  const [pageParam, setPage] = useParam("page", "inventory");
  const page = (pageParam in PAGE_LABEL ? pageParam : "inventory") as Page;
  const go = (p: Page) => setPage(p, { push: true });
  useIdleLock(app.lock, locked);
  useLeaveGuard();
  const [help, setHelp] = useState(false);
  useStartupUpdateCheck();
  const site = app.site;
  useShortcuts({
    page: (i) => NAV[i] && go(NAV[i].id),
    settings: () => go("settings"),
    sites: () => go("sites"),
    exportExcel: () => site && void app.exportSite(site),
    lock: logout,
    help: () => setHelp((h) => !h),
    undo: () => void app.undo(),
    redo: () => void app.redo(),
  });
  const unsaved = site && site.updatedAt > (site.exportedAt ?? 0) && Object.values(site.tables).some((t) => t.length > 0);

  return (
    <div className="shell">
      <main>
        <header className="topbar">
          <Brand sub="NetConfig Tool" />
          <nav className="topnav" aria-label="Pages">
            {NAV.map((n) => (
              <button
                key={n.id}
                className={page === n.id ? "active" : ""}
                onClick={() => go(n.id)}
                aria-current={page === n.id ? "page" : undefined}
                title={`${n.label} (${ALT} ${NAV.indexOf(n) + 1})`}
              >
                <span className="ico" aria-hidden>
                  <Icon name={n.icon} />
                </span>
                <span className="nav-label">{n.label}</span>
                {n.id === "inventory" && app.issues.some((i) => i.severity === "error") && <span className="dot" title="Problems found" />}
              </button>
            ))}
          </nav>
          <span className="grow" />
          {unsaved && (
            <div
              className="export-pill"
              title={`Changes since ${site!.exportedAt ? `the last Excel export (${new Date(site!.exportedAt).toLocaleString()})` : "the site was created"} are only in this ${isNative() ? "computer" : "browser"}. Keep an Excel copy.`}
            >
              <span className="pill-dot" aria-hidden />
              <span className="pill-text">{site!.exportedAt ? <ExportAge at={site!.exportedAt} /> : "Never exported"}</span>
              <button onClick={() => void app.exportSite(site!)} title={`Export Excel (${ALT} E)`}>
                <span className="long">Export Excel</span>
                <span className="short">Export</span>
              </button>
            </div>
          )}
          <label className="site-switch" title={`Site (${ALT} M: manage sites)`}>
            <Icon name="building" size={15} />
            <select
              value={page === "sites" ? MANAGE_SITES : (site?.id ?? "")}
              onChange={(e) => (e.target.value === MANAGE_SITES ? go("sites") : void app.selectSite(e.target.value))}
              aria-label="Site"
            >
              {app.sites.length === 0 && <option value="">No site yet</option>}
              {app.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.info.name}
                </option>
              ))}
              <option disabled>──────────</option>
              <option value={MANAGE_SITES}>Manage sites…</option>
            </select>
          </label>
          {site && page !== "connect" && <ConnectedChip siteId={site.id} onGo={() => go("connect")} />}
          {site && page !== "sites" && <UndoRedo />}
          <UpdateButton />
          <ProfileMenu onSettings={()=>go("settings")} onHelp={()=>setHelp(true)} onLogout={logout} />
        </header>
        <div className="main-scroll">
        {!site && page !== "sites" && page !== "settings" ? (
          <NoSite onGo={() => go("sites")} />
        ) : (
          <>
            {page === "inventory" && <InventoryPage />}
            {page === "topology" && <TopologyPage />}
            {page === "excel" && <ExcelPage />}
            {page === "history" && <HistoryPage />}
            {page === "sites" && <SitesPage />}
            {page === "settings" && <SettingsPage />}
          </>
        )}
        {/* Always mounted, so a console session survives page changes. */}
        {site && (
          <div className={page === "connect" ? "connect-host" : "hidden"}>
            <ConnectPage key={site.id} visible={page === "connect"} />
          </div>
        )}
        </div>
      </main>
      {help && <ShortcutsDialog onClose={() => setHelp(false)} />}
    </div>
  );
}

function ExportAge({at}:{at:number}) {
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),30_000);
    return ()=>clearInterval(timer);
  },[]);
  const minutes=Math.max(0,Math.floor((now-at)/60_000));
  const hours=Math.floor(minutes/60), days=Math.floor(hours/24);
  const age=days ? `${days}d ago` : hours ? `${hours}h ago` : minutes ? `${minutes}m ago` : "just now";
  return <><span className="export-age-label">Last export </span>{age}</>;
}

function ProfileMenu({onSettings,onHelp,onLogout}:{onSettings:()=>void;onHelp:()=>void;onLogout:()=>void}) {
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if (!open) return;
    const outside=(e:PointerEvent)=>{if (!root.current?.contains(e.target as Node)) setOpen(false);};
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"){setOpen(false);trigger.current?.focus();}};
    document.addEventListener("pointerdown",outside);
    document.addEventListener("keydown",escape);
    return ()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape);};
  },[open]);
  const action=(run:()=>void)=>{setOpen(false);trigger.current?.focus();run();};
  return <div className="profile-menu" ref={root} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) setOpen(false);}}>
    <button ref={trigger} className="icon-btn" title="Profile" aria-label="Profile" aria-expanded={open} onClick={()=>setOpen(!open)}><Icon name="user" size={20}/></button>
    {open && <div className="profile-actions card">
      <button onClick={()=>action(onSettings)}><Icon name="settings"/>Settings</button>
      <button onClick={()=>action(onHelp)}><Icon name="keyboard"/>Keyboard shortcuts</button>
      <button onClick={()=>action(onLogout)}><Icon name="lock"/>Logout</button>
    </div>}
  </div>;
}

/** App-wide keys (page keys live on their pages). Single keys never fire while typing. */
function useShortcuts(h: {
  page: (i: number) => void;
  settings: () => void;
  sites: () => void;
  exportExcel: () => void;
  lock: () => void;
  help: () => void;
  undo: () => void;
  redo: () => void;
}) {
  const ref = useRef(h);
  ref.current = h;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = ref.current;
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const digit = /^Digit([1-9])$/.exec(e.code);
        const act: (() => void) | undefined = digit
          ? () => k.page(Number(digit[1]) - 1)
          : ({ Comma: k.settings, KeyM: k.sites, KeyE: k.exportExcel, KeyL: k.lock } as Record<string, () => void>)[e.code];
        if (act) {
          e.preventDefault();
          act();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k" && !(e.target as HTMLElement | null)?.closest?.(".xterm")) {
        e.preventDefault();
        focusSearch();
        return;
      }
      // Undo / redo of the site data. In a text field the field's own undo runs instead.
      const key = e.key.toLowerCase();
      if ((isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && (key === "z" || (key === "y" && !isMac)) && !typing(e) && !dialogOpen()) {
        e.preventDefault();
        if (key === "y" || e.shiftKey) k.redo();
        else k.undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      if (e.key === "?") {
        e.preventDefault();
        k.help();
      } else if (e.key === "/" && !dialogOpen()) {
        e.preventDefault();
        focusSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** Which device the console is connected to, from any page. */
function ConnectedChip({ siteId, onGo }: { siteId: string; onGo: () => void }) {
  const c = useConnected(siteId);
  if (!c) return null;
  const name = c.chosen ?? c.identified;
  const mark = c.chosen ? "chosen" : c.identified ? "connected" : "same";
  const text = name ?? c.model ?? "Device";
  return (
    <button className="connected-chip" onClick={onGo} title={c.chosen || c.identified ? markText(c, mark) : `Connected to a ${c.model ?? "device"}: not matched to an inventory switch yet`}>
      <span className={`mark-dot ${mark}`} aria-hidden />
      <span className="connected-name">{text}</span>
    </button>
  );
}

/** Undo / redo of the open site, named after the step they take. */
function UndoRedo() {
  const app = useApp();
  const { undo, redo } = app.undoState;
  return (
    <div className="undo-redo" role="group" aria-label="Undo and redo">
      <button className="icon-btn" disabled={!undo} onClick={() => void app.undo()} title={undo ? `Undo: ${undo} (${MOD} Z)` : "Nothing to undo"} aria-label={undo ? `Undo: ${undo}` : "Undo"}>
        <Icon name="undo" size={16} />
      </button>
      <button
        className="icon-btn"
        disabled={!redo}
        onClick={() => void app.redo()}
        title={redo ? `Redo: ${redo} (${isMac ? "⌘ Shift Z" : "Ctrl Y"})` : "Nothing to redo"}
        aria-label={redo ? `Redo: ${redo}` : "Redo"}
      >
        <Icon name="redo" size={16} />
      </button>
    </div>
  );
}

/** The first visible search box of the current page. */
function focusSearch() {
  const box = [...document.querySelectorAll<HTMLInputElement>("input.search, input[type=search]")].find((i) => i.offsetParent !== null);
  box?.focus();
  box?.select();
}

/** Desktop: shown when a newer release is available. */
function UpdateButton() {
  const u = useUpdate();
  if (u.kind !== "available" && u.kind !== "downloading" && u.kind !== "ready") return null;
  const run = async () => {
    if (u.kind !== "available") return;
    const c = getActiveConnection();
    const ok = await confirmDialog(
      `Install version ${u.version}?${u.notes ? `\n\n${u.notes.slice(0, 600)}` : ""}\n\nThe app restarts when the update is installed${c ? `; ${c.label} is logged out and disconnected first` : ""}. Your data stays.`,
      { title: "Update", okText: "Install and restart" },
    );
    if (!ok) return;
    if (c) await c.disconnect();
    await installUpdate();
  };
  const label =
    u.kind === "available"
      ? `Update ${u.version}`
      : u.kind === "downloading"
        ? `Updating${u.total ? ` ${Math.round((u.done / u.total) * 100)}%` : "…"}`
        : "Restarting…";
  return (
    <button className="update-btn primary" onClick={() => void run()} disabled={u.kind !== "available"} title="A newer version is available">
      {label}
    </button>
  );
}

function NoSite({ onGo }: { onGo: () => void }) {
  return (
    <div className="empty">
      <h2>No site yet</h2>
      <p>Create a site first, then fill it in here or import an Excel file.</p>
      <button className="primary" onClick={onGo}>
        Create a site
      </button>
    </div>
  );
}

function useIdleLock(lock: () => void, locked: boolean) {
  const last = useRef(Date.now());
  useEffect(() => {
    if (locked) return;
    last.current = Date.now();
    let touched = 0;
    const bump = () => {
      if (Date.now() - last.current >= IDLE_LIMIT_MS) { lock(); return; }
      last.current = Date.now();
      // Keep the reload session alive while the user is active (at most every 30 s).
      if (last.current - touched > 30_000) {
        touched = last.current;
        void touchSession();
      }
    };
    const evs = ["pointerdown", "keydown", "wheel", "pointermove"];
    for (const e of evs) window.addEventListener(e, bump, { passive: true });
    const t = setInterval(() => {
      if (Date.now() - last.current >= IDLE_LIMIT_MS) lock();
    }, 5000);
    return () => {
      for (const e of evs) window.removeEventListener(e, bump);
      clearInterval(t);
    };
  }, [lock, locked]);
}

/**
 * While a switch is connected, leaving must not drop a logged-in console:
 *  - Ctrl/Cmd+R and F5 ask first, log out, disconnect, then reload;
 *  - the browser's own reload/close shows its "Leave site?" warning, and the
 *    logout is sent as the page goes away (best effort);
 *  - closing the desktop window asks, logs out and disconnects first.
 */
function useLeaveGuard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl+R inside the console is the device's "redraw the line" key; ⌘R and F5 still reload.
      const inConsole = !!(e.target as HTMLElement | null)?.closest?.(".xterm");
      const reload = e.key === "F5" || (((e.ctrlKey && !inConsole) || e.metaKey) && (e.key === "r" || e.key === "R"));
      const c = getActiveConnection();
      if (!reload || !c) return;
      e.preventDefault();
      e.stopPropagation();
      void confirmDialog(`You are connected to ${c.label}. Log out of the switch, disconnect and reload?`, {
        title: "Reload",
        okText: "Disconnect and reload",
      }).then(async (ok) => {
        if (!ok) return;
        await c.disconnect();
        location.reload();
      });
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!getActiveConnection()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onPageHide = () => {
      const c = getActiveConnection();
      if (c?.link.kind === "serial") void CliSession.logout(c.link);
      else if (c) void c.link.close();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    let offClose: (() => void) | null = null;
    if (isNative()) {
      void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
        const w = getCurrentWindow();
        void w
          .onCloseRequested(async (ev) => {
            const c = getActiveConnection();
            if (!c) return;
            ev.preventDefault();
            const ok = await confirmDialog(`You are connected to ${c.label}. Log out of the switch, disconnect and close?`, {
              title: "Close",
              okText: "Disconnect and close",
            });
            if (!ok) return;
            await c.disconnect();
            await w.destroy();
          })
          .then((off) => (offClose = off));
      });
    }
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
      offClose?.();
    };
  }, []);
}
