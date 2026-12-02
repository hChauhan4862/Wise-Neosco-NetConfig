/** Keyboard shortcuts, in one place for the handlers, the tooltips and the help list. */
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const ALT = isMac ? "⌥" : "Alt";
export const MOD = isMac ? "⌘" : "Ctrl";

export const SHORTCUTS: { group: string; items: { keys: string[]; what: string }[] }[] = [
  {
    group: "Anywhere",
    items: [
      { keys: [`${ALT} 1`, "…", `${ALT} 5`], what: "Inventory, Diagram, Connect, Import / Export, History" },
      { keys: [`${ALT} ,`], what: "Settings" },
      { keys: [`${ALT} M`], what: "Manage sites" },
      { keys: [`${ALT} E`], what: "Export Excel" },
      { keys: [`${ALT} L`], what: "Log out of the app" },
      { keys: ["/"], what: "Search on this page" },
      { keys: [`${MOD} K`], what: "Search on this page" },
      { keys: ["?"], what: "This list" },
    ],
  },
  {
    group: "Inventory",
    items: [
      { keys: [`${ALT} N`], what: "Add a row to the open table" },
      { keys: ["[", "]"], what: "Previous / next table" },
    ],
  },
  {
    group: "Connect",
    items: [{ keys: [`${MOD} K`], what: "In the console: clear it and its log" }],
  },
  {
    group: "Diagram",
    items: [
      { keys: ["+", "−"], what: "Zoom in / out" },
      { keys: ["0"], what: "Fit everything" },
      { keys: ["F"], what: "Zoom to the selected device" },
      { keys: ["←", "↑", "→", "↓"], what: "Move (with Shift: further)" },
      { keys: ["Esc"], what: "Clear the selection" },
    ],
  },
];

/** True when the key goes to a text field (then single-key shortcuts must not fire). */
export function typing(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  return t.isContentEditable || tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && !["checkbox", "radio", "button", "range"].includes((t as HTMLInputElement).type)) || !!t.closest?.(".xterm");
}

/** A dialog is open: page shortcuts stay quiet. */
export const dialogOpen = () => !!document.querySelector(".modal-back");
