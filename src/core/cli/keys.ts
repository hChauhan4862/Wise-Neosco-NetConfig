/**
 * Keys typed in the console, translated to what Cisco consoles (Catalyst 1300 and IOS-XE)
 * understand. The browser terminal sends xterm escape sequences; Cisco CLIs edit lines with
 * Emacs-style control keys, which work on every model and over a slow serial line, where
 * an escape sequence can arrive split and be taken as ESC + letters.
 *
 *   Backspace       DEL  -> Ctrl+H (BS)     Delete          -> Ctrl+D
 *   Up / Down            -> Ctrl+P / Ctrl+N (command history)
 *   Left / Right         -> Ctrl+B / Ctrl+F
 *   Home / End           -> Ctrl+A / Ctrl+E
 *   Word left / right    -> Esc B / Esc F    (Option or Ctrl + arrow)
 *   Delete word back     -> Ctrl+W           (Option+Backspace, Ctrl+Backspace)
 *   F1–F12, PgUp/PgDn, Insert and other sequences the CLI does not know are dropped.
 *
 * Everything else (letters, Tab completion, "?" help, Ctrl+C / Ctrl+Z / Ctrl+Shift+6 …)
 * passes unchanged.
 */

const KEYS: Record<string, string> = {
  "\x7f": "\b",
  "\x08": "\b",
  // Arrows: normal and application cursor mode.
  "\x1b[A": "\x10",
  "\x1bOA": "\x10",
  "\x1b[B": "\x0e",
  "\x1bOB": "\x0e",
  "\x1b[C": "\x06",
  "\x1bOC": "\x06",
  "\x1b[D": "\x02",
  "\x1bOD": "\x02",
  // Home / End in their different spellings.
  "\x1b[H": "\x01",
  "\x1bOH": "\x01",
  "\x1b[1~": "\x01",
  "\x1b[7~": "\x01",
  "\x1b[F": "\x05",
  "\x1bOF": "\x05",
  "\x1b[4~": "\x05",
  "\x1b[8~": "\x05",
  // Delete (forward).
  "\x1b[3~": "\x04",
  // Word left / right: Option (Alt) or Ctrl with an arrow.
  "\x1b[1;3D": "\x1bb",
  "\x1b[1;5D": "\x1bb",
  "\x1b[1;9D": "\x1bb",
  "\x1bb": "\x1bb",
  "\x1b[1;3C": "\x1bf",
  "\x1b[1;5C": "\x1bf",
  "\x1b[1;9C": "\x1bf",
  "\x1bf": "\x1bf",
  // Delete the word before the cursor.
  "\x1b\x7f": "\x17",
  "\x1b\x08": "\x17",
  "\x17": "\x17",
};

/** Escape sequences of special keys (function keys, PgUp …) the CLI would print as junk. */
const SPECIAL = /^\x1b(\[[0-9;]*[~A-Za-z]|O[A-Za-z])$/;

/** One key (or a typed character) from the terminal -> the bytes to send. "" = nothing. */
export function consoleKey(data: string): string {
  const mapped = KEYS[data];
  if (mapped !== undefined) return mapped;
  if (SPECIAL.test(data)) return "";
  // Cisco CLIs take ASCII only: a Mac Option+letter ("∫", "ƒ"…) or an accented letter would
  // arrive as junk bytes.
  if ([...data].length === 1 && data.charCodeAt(0) > 0x7e) return "";
  return data;
}

/** Typographic characters from documents (Word, Notes, mail) -> their ASCII form. */
const TYPOGRAPHIC: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201a": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u201e": '"',
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2013": "-",
  "\u2014": "-",
  "\u2212": "-",
  "\u00a0": " ",
  "\u2007": " ",
  "\u202f": " ",
  "\u2009": " ",
  "\u2026": "...",
  "\u200b": "",
  "\ufeff": "",
  "\t": " ",
};

/**
 * Text pasted into the console, split into lines to send one at a time (a Cisco console's
 * input buffer is small and drops characters of a fast paste). Line breaks become Enter (CR).
 */
export function pasteLines(text: string): string[] {
  // Curly quotes, long dashes, non-breaking spaces from documents break Cisco commands; tabs
  // would trigger command completion.
  const t = text
    .replace(/\r\n?/g, "\n")
    .replace(/\x7f/g, "\b")
    .replace(/[\u2018\u2019\u201a\u201c\u201d\u201e\u2010-\u2014\u2212\u00a0\u2007\u202f\u2009\u2026\u200b\ufeff\t]/g, (c) => TYPOGRAPHIC[c] ?? c);
  const parts = t.split("\n");
  const out = parts.slice(0, -1).map((l) => `${l}\r`);
  const last = parts[parts.length - 1];
  if (last) out.push(last);
  return out;
}

/** Whether terminal data is a paste (several characters that are not one key's sequence). */
export const isPaste = (data: string) => data.length > 1 && !(data in KEYS) && !SPECIAL.test(data) && !/^\x1b.$/.test(data);
