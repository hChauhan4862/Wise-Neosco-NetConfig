/**
 * What the user does, for the debug log: page and URL changes, clicks, choices, keys
 * (shortcuts only, never text), focus, window size, errors and console warnings.
 * Installed once at start; does nothing while debug logging is off.
 */
import { debug, debugEnabled, flush, onDebugChange } from "../platform/debuglog";
import { isNative } from "../platform/native";
import pkg from "../../package.json";

/** A short readable name for an element: its role, label or text, and where it is. */
export function describeEl(el: Element | null): string {
  if (!el) return "?";
  const h = el as HTMLElement;
  const tag = el.tagName.toLowerCase();
  const label =
    h.getAttribute("aria-label") ||
    (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? labelText(el) : "") ||
    (h.innerText || h.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80) ||
    h.getAttribute("title") ||
    h.getAttribute("name") ||
    "";
  const cls = typeof h.className === "string" && h.className ? `.${h.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "";
  const area = el.closest("[aria-label], section[class], aside[class], nav[class]");
  const where = area && area !== el ? ` in ${(area.getAttribute("aria-label") || area.className.toString().split(/\s+/)[0]) ?? ""}` : "";
  return `${tag}${cls}${label ? ` “${label}”` : ""}${where}`;
}

function labelText(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string {
  const l = el.labels?.[0];
  const t = (l?.querySelector("span")?.textContent || l?.textContent || el.getAttribute("placeholder") || el.name || "").trim();
  return t.replace(/\s+/g, " ").slice(0, 60);
}

const secretField = (el: Element) =>
  el instanceof HTMLInputElement && (el.type === "password" || /pass|secret|token|key/i.test(`${el.name} ${el.autocomplete} ${el.getAttribute("aria-label") ?? ""}`));

function valueOf(el: Element): string {
  if (secretField(el)) return "•••• (password field)";
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.checked ? "on" : "off";
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.textContent?.trim() ?? el.value;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.length > 300 ? `${el.value.slice(0, 300)}… (${el.value.length} chars)` : el.value;
  return "";
}

export function sessionHeader(): string {
  const parts = [
    `${pkg.name} ${pkg.version}`,
    isNative() ? "desktop" : "web",
    navigator.userAgent,
    `screen ${screen.width}x${screen.height}@${devicePixelRatio}`,
    `window ${innerWidth}x${innerHeight}`,
    `lang ${navigator.language}`,
    `zone ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
  ];
  return parts.join(" · ");
}

let installed = false;

export function installDebugCapture() {
  if (installed || typeof window === "undefined") return;
  installed = true;

  if (debugEnabled()) debug("start", sessionHeader());
  onDebugChange(() => {
    if (debugEnabled()) debug("start", sessionHeader());
  });

  // URL / page changes (all app state lives in the URL).
  let lastUrl = location.search;
  const nav = (how: string) => {
    if (location.search === lastUrl) return;
    lastUrl = location.search;
    debug("nav", `${how} ${location.search || "(start)"}`);
  };
  for (const m of ["pushState", "replaceState"] as const) {
    const orig = history[m].bind(history);
    history[m] = (...args: Parameters<History["pushState"]>) => {
      orig(...args);
      if (debugEnabled()) nav(m === "pushState" ? "push" : "replace");
    };
  }
  window.addEventListener("popstate", () => debugEnabled() && nav("back/forward"));

  document.addEventListener(
    "click",
    (e) => {
      if (!debugEnabled()) return;
      const t = (e.target as Element | null)?.closest?.("button, a, [role=button], [role=radio], [role=tab], summary, label, input, select, option, .side-item, td, th, tr");
      if (!t) return;
      // A click on a text box is noise; its value is recorded on change.
      if (t instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(t.type)) return;
      if (t.closest(".xterm")) return debug("click", "console");
      debug("click", describeEl(t) + ((t as HTMLButtonElement).disabled ? " (disabled)" : ""));
    },
    true,
  );
  document.addEventListener(
    "change",
    (e) => {
      if (!debugEnabled()) return;
      const t = e.target as Element;
      if (t.closest?.(".xterm")) return;
      debug("change", `${describeEl(t)} = ${valueOf(t)}`);
    },
    true,
  );
  document.addEventListener(
    "submit",
    (e) => debugEnabled() && debug("submit", describeEl(e.target as Element)),
    true,
  );
  // Keys: only shortcuts and special keys, never typed text (and nothing in the console).
  window.addEventListener(
    "keydown",
    (e) => {
      if (!debugEnabled()) return;
      const t = e.target as Element | null;
      if (t?.closest?.(".xterm")) return;
      const mods = [e.ctrlKey && "Ctrl", e.metaKey && "Cmd", e.altKey && "Alt", e.shiftKey && e.key.length > 1 && "Shift"].filter(Boolean);
      const special = e.key.length > 1 && !["Shift", "Control", "Alt", "Meta", "CapsLock", "Backspace", "Tab"].includes(e.key);
      if (mods.length || (special && e.key !== "Unidentified")) debug("key", `${[...mods, e.key.length === 1 ? e.key.toUpperCase() : e.key].join("+")} on ${describeEl(t)}`);
      else if (e.key.length === 1 && !(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t as HTMLElement)?.isContentEditable)) debug("key", e.key);
    },
    true,
  );
  document.addEventListener("focusin", (e) => {
    if (!debugEnabled()) return;
    const t = e.target as Element;
    if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) debug("focus", describeEl(t));
  });
  document.addEventListener("visibilitychange", () => debugEnabled() && debug("window", document.visibilityState));
  window.addEventListener("focus", () => debugEnabled() && debug("window", "focused"));
  window.addEventListener("blur", () => debugEnabled() && debug("window", "lost focus"));
  let resize: ReturnType<typeof setTimeout> | null = null;
  window.addEventListener("resize", () => {
    if (!debugEnabled()) return;
    if (resize) clearTimeout(resize);
    resize = setTimeout(() => debug("window", `size ${innerWidth}x${innerHeight}`), 400);
  });
  window.addEventListener("pagehide", () => {
    if (debugEnabled()) debug("window", "closing / reloading");
    void flush();
  });

  // Errors and console warnings.
  window.addEventListener("error", (e) => debugEnabled() && debug("error", `${e.message} at ${e.filename}:${e.lineno}:${e.colno}${e.error?.stack ? `\n${e.error.stack}` : ""}`));
  window.addEventListener("unhandledrejection", (e) => {
    if (!debugEnabled()) return;
    const r = e.reason as Error | undefined;
    debug("error", `Unhandled: ${r?.message ?? String(e.reason)}${r?.stack ? `\n${r.stack}` : ""}`);
  });
  for (const level of ["error", "warn"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      orig(...args);
      if (debugEnabled())
        debug(
          `console.${level}`.slice(0, 13),
          args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack ?? ""}` : typeof a === "string" ? a : safeJson(a))).join(" "),
        );
    };
  }
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v)?.slice(0, 2000) ?? String(v);
  } catch {
    return String(v);
  }
}
