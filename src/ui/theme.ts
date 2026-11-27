/**
 * Appearance: follow the system, or always light / dark (per device, so it lives in
 * localStorage). The colours themselves are T3 Code's "Ocean" theme, in styles.css.
 */
import { useEffect, useState } from "react";

export type Appearance = "system" | "light" | "dark";
const KEY = "cisco-tool.appearance";
const EVENT = "cisco-tool-appearance";

export function getAppearance(): Appearance {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/** Set data-theme on <html>; call before the first render to avoid a flash. */
export function applyAppearance(a: Appearance = getAppearance()): void {
  const root = document.documentElement;
  if (a === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", a);
}

export function setAppearance(a: Appearance): void {
  try {
    if (a === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, a);
  } catch {
    /* private mode: still applies for this visit */
  }
  applyAppearance(a);
  window.dispatchEvent(new Event(EVENT));
}

