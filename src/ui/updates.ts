/**
 * Desktop self-update from the GitHub releases of this app (Tauri updater). Releases are
 * signed in CI; the app only installs a package whose signature matches the public key it
 * was built with. The web app always runs the latest version, so this is desktop only.
 */
import { useEffect, useState } from "react";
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

