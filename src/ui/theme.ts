/**
 * Appearance: follow the system, or always light / dark (per device, so it lives in
 * localStorage). The colours themselves are T3 Code's "Ocean" theme, in styles.css.
 */
import { useEffect, useState } from "react";

export type Appearance = "system" | "light" | "dark";
const KEY = "wise-neosco-netconfig.appearance";
const EVENT = "wise-neosco-netconfig.appearance";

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

export function isDark(): boolean {
  const a = getAppearance();
  return a === "dark" || (a === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
}

/** True while the app shows dark colours; follows the setting and the system. */
export function useDark(): boolean {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(isDark());
    mq.addEventListener("change", on);
    window.addEventListener(EVENT, on);
    return () => {
      mq.removeEventListener("change", on);
      window.removeEventListener(EVENT, on);
    };
  }, []);
  return dark;
}

export function useAppearance(): [Appearance, (a: Appearance) => void] {
  const [a, setA] = useState(getAppearance);
  useEffect(() => {
    const on = () => setA(getAppearance());
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return [a, setAppearance];
}

/** Ocean colours as hex, for places that cannot read CSS variables (terminal, topology picture). */
export const OCEAN_HEX = {
  light: { canvas: "#f5f7f8", raised: "#edeff1", text: "#241523", muted: "#746c75", border: "#cdd4dc", accent: "#2672af", accentSurface: "#d8e4ee", mutedBg: "#e8eff4", code: "#f0f1f3", selection: "#d0dfeb" },
  dark: { canvas: "#17212b", raised: "#333b45", text: "#fffaff", muted: "#8d8f97", border: "#405567", accent: "#70b9ee", accentSurface: "#36566f", mutedBg: "#233544", code: "#252e38", selection: "#36566f" },
} as const;
