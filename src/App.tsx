import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Store } from "./core/store";
import { defaultKV, requestPersistence } from "./platform/kv";
import { isNative } from "./platform/native";
import { clearSession, loadSession, saveSession, touchSession } from "./platform/session";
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
import { ALT, dialogOpen, typing } from "./ui/shortcuts";
import { ShortcutsDialog } from "./ui/components/Shortcuts";
import { installUpdate, useStartupUpdateCheck, useUpdate } from "./ui/updates";
import { useParam } from "./ui/url";
import { DialogHost, confirmDialog } from "./ui/dialog";
import { getActiveConnection } from "./ui/connection";
import { CliSession } from "./core/cli/session";

type Page = "inventory" | "topology" | "excel" | "connect" | "history" | "sites" | "settings";

const NAV: { id: Page; label: string; icon: IconName }[] = [
  { id: "inventory", label: "Inventory", icon: "table" },
  { id: "topology", label: "Topology", icon: "network" },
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
    setStore(s);
    setLocked(false);
    const meta = await Store.meta(kv);
    if (meta) await saveSession(s.cryptoKey, meta.createdAt, (await s.settings()).autoLockMinutes);
  };

  const lock = useCallback(() => {
    void clearSession();
    setLocked(true);
  }, []);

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
            <Shell locked={locked} />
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

