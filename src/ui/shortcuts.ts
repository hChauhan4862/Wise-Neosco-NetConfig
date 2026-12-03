/** Keyboard shortcuts, in one place for the handlers, the tooltips and the help list. */
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const ALT = isMac ? "⌥" : "Alt";
export const MOD = isMac ? "⌘" : "Ctrl";
/** Clears the console: ⌘K on a Mac; Ctrl+Shift+K elsewhere, so Ctrl+K reaches the device. */
export const CLEAR_KEY = isMac ? "⌘ K" : "Ctrl Shift K";

export const SHORTCUTS: { group: string; items: { keys: string[]; what: string }[] }[] = [
  {
    group: "Anywhere",
    items: [
      { keys: [`${ALT} 1`, "…", `${ALT} 5`], what: "Inventory, Diagram, Connect, Import / Export, History" },
      { keys: [`${ALT} ,`], what: "Settings" },
      { keys: [`${ALT} M`], what: "Manage sites" },
      { keys: [`${ALT} E`], what: "Export Excel" },
      { keys: [`${ALT} L`], what: "Log out of the app" },
      { keys: [`${MOD} Z`], what: "Undo the last change to the site" },
      { keys: isMac ? ["⌘ Shift Z"] : ["Ctrl Y", "Ctrl Shift Z"], what: "Redo" },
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
    items: [
      { keys: [CLEAR_KEY], what: "In the console: clear it and its log" },
      { keys: ["↑", "↓"], what: "In the console: previous / next command" },
      { keys: isMac ? ["⌘ ←", "⌘ →"] : ["Home", "End"], what: "In the console: start / end of the line" },
      { keys: isMac ? ["⌥ ←", "⌥ →"] : ["Ctrl ←", "Ctrl →"], what: "In the console: previous / next word" },
      { keys: ["Ctrl Shift 6"], what: "In the console: stop a running ping or traceroute" },
      { keys: ["Tab"], what: "In the console: complete the command (? lists the options)" },
      { keys: isMac ? ["⌘ C", "⌘ V"] : ["Ctrl Shift C", "Ctrl Shift V"], what: "In the console: copy the selection / paste (pasted lines are sent one by one)" },
      { keys: ["Ctrl C", "Ctrl Z"], what: "In the console: sent to the device (stop a command / leave configuration mode)" },
    ],
  },
  {
    group: "Diagram",
    items: [
      { keys: ["+", "−"], what: "Zoom in / out" },
      { keys: ["0"], what: "Fit everything" },
      { keys: ["F"], what: "Zoom to the selected device" },
      { keys: ["←", "↑", "→", "↓"], what: "Move (with Shift: further)" },
      { keys: ["1", "2", "3", "4"], what: "Devices: compact, detailed, panel, panel + details" },
      { keys: ["P"], what: "Port names on cables on / off" },
      { keys: ["L"], what: "Selected device: only its parents and children (again: everything)" },
      { keys: ["C"], what: "Selected switch: connect to its console" },
      { keys: ["E"], what: "Edit mode on / off (add, move, connect, delete); leaving saves the moves" },
      { keys: ["Enter"], what: "Edit mode: edit the selected device" },
      { keys: ["Del"], what: "Edit mode: delete the selected device" },
      { keys: [`${MOD} Z`], what: "Edit mode: step back through moves not saved yet" },
      { keys: ["Esc"], what: "Clear the selection, or stop placing a new device" },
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
