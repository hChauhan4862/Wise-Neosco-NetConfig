/**
 * App state in the URL query (?page=connect&sw=OA-L3…), so a reload or a shared
 * link opens the same view. Page changes add a history entry (Back works);
 * filters and selections replace the current one.
 */
import { useCallback, useSyncExternalStore } from "react";

const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());
if (typeof window !== "undefined") window.addEventListener("popstate", emit);

const search = () => (typeof window === "undefined" ? "" : window.location.search);

export function getParam(key: string): string | null {
  return new URLSearchParams(search()).get(key);
}

/** Set several params at once; null or "" removes one. */
export function setParams(values: Record<string, string | null | undefined>, opts: { push?: boolean } = {}) {
  const q = new URLSearchParams(search());
  for (const [k, v] of Object.entries(values)) {
    if (v === null || v === undefined || v === "") q.delete(k);
    else q.set(k, v);
  }
  const next = `${window.location.pathname}${q.toString() ? `?${q}` : ""}${window.location.hash}`;
  if (next === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
  if (opts.push) history.pushState(null, "", next);
  else history.replaceState(null, "", next);
  emit();
}

/** A string kept in the URL. The default is not written to the URL. */
export function useParam(key: string, fallback = ""): [string, (v: string, opts?: { push?: boolean }) => void] {
  const value = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => new URLSearchParams(search()).get(key),
  );
  const set = useCallback((v: string, opts?: { push?: boolean }) => setParams({ [key]: v === fallback ? null : v }, opts), [key, fallback]);
  return [value ?? fallback, set];
}

/** A yes/no flag kept in the URL. */
export function useFlag(key: string, fallback: boolean): [boolean, (v: boolean) => void] {
  const [v, set] = useParam(key, fallback ? "1" : "0");
  return [v === "1", (b: boolean) => set(b ? "1" : "0")];
}
