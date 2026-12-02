import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { Link } from "../../core/cli/link";
import { OCEAN_HEX, useDark } from "../theme";
import { debug } from "../../platform/debuglog";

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
    // ⌘K / Ctrl+K clears (as in macOS Terminal) instead of reaching the switch.
    t.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onClearRef.current?.();
        return false;
      }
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
    const sub = t.onData((d) => {
      if (!interactiveRef.current || !linkRef.current) return;
      onInputRef.current?.();
      // Enter sends CR only, like a serial terminal.
      void linkRef.current.write(d).catch(() => undefined);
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

  return <div className="term-box" ref={el} onClick={() => term.current?.focus()} />;
});
