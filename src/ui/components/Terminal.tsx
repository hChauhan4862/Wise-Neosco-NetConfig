import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { Link } from "../../core/cli/link";
import { OCEAN_HEX, useDark } from "../theme";
import { debug } from "../../platform/debuglog";
import { consoleKey, isPaste, pasteLines } from "../../core/cli/keys";
import { isMac } from "../shortcuts";

/** T3 Code Ocean terminal colours: background = canvas, cursor = accent. */
const termTheme = (dark: boolean) => {
  const c = dark ? OCEAN_HEX.dark : OCEAN_HEX.light;
  return { background: c.canvas, foreground: c.text, cursor: c.accent, cursorAccent: c.canvas, selectionBackground: c.selection };
};

export interface TerminalHandle {
  /** Show bytes received before `attach` (e.g. while finding the baud rate). */
  feed(bytes: Uint8Array): void;
  /** Show a link's output (call before anything else reads it). */
  attach(l: Link): () => void;
  /** Everything received and typed, for "Save log". */
  log(): string;
  note(text: string): void;
  focus(): void;
  clear(): void;
}

/** A console view; forwards keystrokes to `link` when `interactive`. ⌘K / Ctrl+K calls `onClearKey`. */
export const Terminal = forwardRef<TerminalHandle, { link: Link | null; interactive: boolean; onClearKey?: () => void; onInput?: () => void }>(function Terminal(
  { link, interactive, onClearKey, onInput },
  ref,
) {
  const onClearRef = useRef(onClearKey);
  onClearRef.current = onClearKey;
  const onInputRef = useRef(onInput);
  onInputRef.current = onInput;
  const el = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const logText = useRef("");
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const linkRef = useRef(link);
  linkRef.current = link;

  const dark = useDark();
  const darkRef = useRef(dark);
  darkRef.current = dark;
  useEffect(() => {
    if (term.current) term.current.options.theme = termTheme(dark);
  }, [dark]);

  useEffect(() => {
    const t = new XTerm({
      convertEol: false,
      cursorBlink: true,
      fontFamily: 'ui-monospace, "SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
      fontSize: 13,
      scrollback: 20000,
      theme: termTheme(darkRef.current),
    });
    // App keys inside the console. Everything else reaches the device (Ctrl+K, Ctrl+C … are
    // Cisco editing keys).
    const copy = () => {
      const sel = t.getSelection();
      if (!sel) return;
      // The clipboard API can be refused (some desktop webviews): fall back to a hidden text box.
      const fallback = () => {
        const ta = document.createElement("textarea");
        ta.value = sel;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand("copy");
        } finally {
          ta.remove();
          t.focus();
        }
      };
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(sel).catch(fallback);
      else fallback();
    };
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      const k = e.key.toLowerCase();
      // Ctrl+Shift+6 (Ctrl+^): the Cisco break key (stops a ping or traceroute). The browser
      // terminal does not produce it by itself.
      if (e.ctrlKey && !e.altKey && !e.metaKey && (e.code === "Digit6" || e.key === "^")) {
        e.preventDefault();
        t.input("\x1e", true);
        return false;
      }
      // Clear: ⌘K on a Mac (as in Terminal), Ctrl+Shift+K elsewhere.
      if (k === "k" && !e.altKey && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey)) {
        e.preventDefault();
        onClearRef.current?.();
        return false;
      }
      if (isMac) {
        if (e.metaKey && !e.ctrlKey && !e.altKey) {
          // ⌘C copies the selection, ⌘V is the system paste, ⌘A selects the console text.
          if (k === "c") {
            copy();
            return false;
          }
          if (k === "v") return false;
          if (k === "a") {
            e.preventDefault();
            t.selectAll();
            return false;
          }
          // Mac line keys: ⌘← start of line, ⌘→ end, ⌘⌫ delete to the start.
          const line: Record<string, string> = { arrowleft: "\x01", arrowright: "\x05", backspace: "\x15" };
          if (line[k]) {
            e.preventDefault();
            t.input(line[k], true);
            return false;
          }
        }
        return true;
      }
      // Windows / Linux: Ctrl+Shift+C / V copy and paste; Ctrl+C copies when text is selected
      // (otherwise it is sent as Ctrl+C); Ctrl+V pastes.
      if (e.ctrlKey && e.shiftKey && k === "c") {
        e.preventDefault();
        copy();
        return false;
      }
      if (e.ctrlKey && !e.shiftKey && !e.altKey && k === "c" && t.hasSelection()) {
        e.preventDefault();
        copy();
        t.clearSelection();
        return false;
      }
      if (e.ctrlKey && !e.altKey && k === "v") return false;
      return true;
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el.current!);
    fit.fit();
    term.current = t;
    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        /* hidden */
      }
    });
    ro.observe(el.current!);
    // Everything is sent in order through one queue, so a paste and keys typed meanwhile
    // cannot mix.
    let queue: Promise<void> = Promise.resolve();
    const send = (l: Link, text: string, pause = 0) => {
      queue = queue
        .then(() => l.write(text))
        .then(() => (pause ? new Promise<void>((r) => setTimeout(r, pause)) : undefined))
        .catch(() => undefined);
    };
    const sub = t.onData((d) => {
      const l = linkRef.current;
      if (!interactiveRef.current || !l) return;
      onInputRef.current?.();
      if (isPaste(d)) {
        // A Cisco console drops characters of a fast paste: one line at a time.
        for (const line of pasteLines(d)) send(l, line, l.kind === "serial" ? 60 : 10);
        return;
      }
      // Keys become the control keys Cisco CLIs edit with (Backspace = ^H, arrows = ^P ^N ^B ^F …).
      const k = consoleKey(d);
      if (k) send(l, k);
    });
    return () => {
      sub.dispose();
      ro.disconnect();
      t.dispose();
    };
  }, []);

  useImperativeHandle(ref, () => ({
    feed: (bytes: Uint8Array) => {
      if (!bytes.length) return;
      logText.current += new TextDecoder().decode(bytes);
      term.current?.write(bytes);
    },
    attach: (l: Link) => {
      const dec = new TextDecoder();
      return l.onData((d) => {
        logText.current += dec.decode(d, { stream: true });
        term.current?.write(d);
      });
    },
    log: () => logText.current,
    note: (text: string) => {
      debug("note", text);
      logText.current += `\n[${new Date().toLocaleTimeString()}] ${text}\n`;
      term.current?.write(`\r\n\x1b[36m── ${text}\x1b[0m\r\n`);
    },
    focus: () => term.current?.focus(),
    clear: () => {
      debug("console", "cleared");
      term.current?.clear();
      logText.current = "";
    },
  }));

  // The console sits in an inner box without border or padding: the fit addon sizes the rows
  // to that box exactly, and the outer padding leaves room below the last line.
  return (
    <div className="term-box" onClick={() => term.current?.focus()}>
      <div className="term-inner" ref={el} />
    </div>
  );
});
