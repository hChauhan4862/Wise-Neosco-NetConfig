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

