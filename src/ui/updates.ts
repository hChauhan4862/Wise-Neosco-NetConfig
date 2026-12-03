/**
 * Desktop self-update from the GitHub releases of this app (Tauri updater). Releases are
 * signed in CI; the app only installs a package whose signature matches the public key it
 * was built with. The web app always runs the latest version, so this is desktop only.
 */
import { useEffect, useState } from "react";
import { confirmDialog } from "./dialog";
import { getActiveConnection } from "./connection";
import { isNative } from "../platform/native";

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "none"; checkedAt: number }
  | { kind: "available"; version: string; notes: string; date: string | null }
  | { kind: "downloading"; version: string; done: number; total: number | null }
  | { kind: "ready"; version: string }
  | { kind: "error"; message: string };

type Update = Awaited<ReturnType<typeof import("@tauri-apps/plugin-updater").check>>;

let state: UpdateState = { kind: "idle" };
let found: Update = null;
const subs = new Set<() => void>();
const set = (s: UpdateState) => {
  state = s;
  for (const f of subs) f();
};

const AUTO_KEY = "app.update.autocheck";
export function autoCheckEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== "off";
  } catch {
    return true;
  }
}
export function setAutoCheck(on: boolean): void {
  try {
    if (on) localStorage.removeItem(AUTO_KEY);
    else localStorage.setItem(AUTO_KEY, "off");
  } catch {
    /* ignore */
  }
}

export async function checkForUpdate(): Promise<void> {
  if (!isNative() || state.kind === "checking" || state.kind === "downloading") return;
  set({ kind: "checking" });
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    found = await check();
    set(found ? { kind: "available", version: found.version, notes: found.body ?? "", date: found.date ?? null } : { kind: "none", checkedAt: Date.now() });
  } catch (e) {
    set({ kind: "error", message: `Could not check for updates: ${String((e as Error)?.message ?? e)}` });
  }
}

export async function reviewUpdate(): Promise<void> {
  const update = state;
  if (update.kind !== "available") return;
  const connection = getActiveConnection();
  const message = `Version ${update.version} will be installed and the app will restart.` +
    (connection ? ` ${connection.label} will be disconnected first.` : "");
  if (!(await confirmDialog(message, { title: "Release notes", notes: update.notes, okText: "Install and restart" }))) return;
  if (state !== update) return;
  await getActiveConnection()?.disconnect();
  await installUpdate();
}

/** Download, install, then restart the app (the console is disconnected by the restart). */
async function installUpdate(): Promise<void> {
  if (!found) return;
  const version = found.version;
  let done = 0;
  let total: number | null = null;
  set({ kind: "downloading", version, done, total });
  try {
    await found.downloadAndInstall((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength ?? null;
      if (ev.event === "Progress") done += ev.data.chunkLength;
      set({ kind: "downloading", version, done, total });
    });
    set({ kind: "ready", version });
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    set({
      kind: "error",
      message: /appimage|unsupported|not supported/i.test(msg)
        ? "This installation cannot update itself (on Linux only the AppImage can). Download the new .deb / .rpm from the Releases page."
        : `The update failed: ${msg}`,
    });
  }
}

export function useUpdate(): UpdateState {
  const [s, setS] = useState(state);
  useEffect(() => {
    const f = () => setS(state);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  return s;
}

/** Check once at start-up (desktop, unless switched off in Settings). */
export function useStartupUpdateCheck(): void {
  useEffect(() => {
    if (isNative() && autoCheckEnabled()) {
      const t = setTimeout(() => void checkForUpdate(), 4000);
      return () => clearTimeout(t);
    }
  }, []);
}

export const RELEASES_URL = "https://github.com/hChauhan4862/wise-neosco-netconfig/releases";
