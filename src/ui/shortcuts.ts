/** Keyboard shortcuts, in one place for the handlers, the tooltips and the help list. */
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const ALT = isMac ? "⌥" : "Alt";
export const MOD = isMac ? "⌘" : "Ctrl";

export const SHORTCUTS: { group: string; items: { keys: string[]; what: string }[] }[] = [
  {
    group: "Anywhere",
    items: [
      { keys: [`${ALT} 1`, "…", `${ALT} 5`], what: "Inventory, Topology, Connect, Import / Export, History" },
      { keys: [`${ALT} ,`], what: "Settings" },
      { keys: [`${ALT} M`], what: "Manage sites" },
      { keys: [`${ALT} E`], what: "Export Excel" },
      { keys: [`${ALT} L`], what: "Lock the app" },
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
    group: "Topology",
    items: [
      { keys: ["+", "−"], what: "Zoom in / out" },
      { keys: ["0"], what: "Fit everything" },
      { keys: ["F"], what: "Zoom to the selected switch" },
      { keys: ["←", "↑", "→", "↓"], what: "Move (with Shift: further)" },
      { keys: ["Esc"], what: "Clear the selection" },
    ],
  },
];

