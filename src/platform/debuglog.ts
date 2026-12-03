/**
 * Debug log: when switched on (Settings), everything is recorded — page changes, clicks,
 * choices, dialogs, messages, errors and every byte to and from the switch — so a
 * problem can be replayed later. Off by default; costs nothing while off.
 *
 *   Browser: IndexedDB, at most 10 MB; the oldest entries are dropped.
 *   Desktop: text files in the app's log folder, 100 MB each, up to 5 GB in total.
 *
 * Known passwords are masked, password fields are never recorded, and a password typed
 * into the console after a "Password:" prompt is masked too.
 */
import { invoke, isNative, saveFile } from "./native";

const FLAG = "wise-neosco-netconfig.debug";
export const WEB_LIMIT = 10 * 1024 ** 2;
export const NATIVE_FILE_LIMIT = 100 * 1024 ** 2;
export const NATIVE_TOTAL_LIMIT = 5 * 1024 ** 3;

let on = readFlag();
const subs = new Set<() => void>();

function readFlag(): boolean {
  try {
    return localStorage.getItem(FLAG) === "1";
  } catch {
    return false;
  }
}

export const debugEnabled = () => on;

export function onDebugChange(cb: () => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}

export function setDebugEnabled(v: boolean, header?: string) {
  if (v === on) return;
  if (!v) {
    debug("debug", "Debug logging switched off");
    void flushConsole();
  }
  on = v;
  try {
    if (v) localStorage.setItem(FLAG, "1");
    else localStorage.removeItem(FLAG);
  } catch {
    /* storage blocked: on for this session only */
  }
  if (v) debug("debug", `Debug logging switched on${header ? ` · ${header}` : ""}`);
  subs.forEach((s) => s());
}

// ------------------------------------------------------------ masking

let secrets: string[] = [];

/** Passwords to mask wherever they appear (credentials of the open site). Short ones are skipped. */
export function setSecrets(list: string[]) {
  secrets = [...new Set(list.filter((s) => s && s.length >= 6))].sort((a, b) => b.length - a.length);
}

export function mask(text: string): string {
  let t = text;
  for (const s of secrets) if (t.includes(s)) t = t.split(s).join("••••");
  return t;
}

/** Control characters as visible escapes, so one entry stays one line. */
export function visible(text: string): string {
  return text.replace(/[\x00-\x1f\x7f]/g, (c) =>
    c === "\n" ? "\\n" : c === "\r" ? "\\r" : c === "\t" ? "\\t" : c === "\x1b" ? "\\e" : `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

// ------------------------------------------------------------ writing

let queue: string[] = [];
let queued = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Record one entry: `kind` is a short tag (nav, click, rx, tx, error…). */
export function debug(kind: string, message: string) {
  if (!on) return;
  const line = `${new Date().toISOString()} ${kind.padEnd(7)} ${visible(mask(message))}\n`;
  queue.push(line);
  queued += line.length;
  if (queued > 256 * 1024) void flush();
  else timer ??= setTimeout(() => void flush(), 1000);
}

let writing: Promise<void> = Promise.resolve();

function flushConsole(): Promise<void> {
  for (const [label, tap] of taps) {
    flushRx(label, tap);
    flushTyped(label, tap);
  }
  return flush();
}

export function flush(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!queue.length) return writing;
  const text = queue.join("");
  queue = [];
  queued = 0;
  writing = writing.then(() => (isNative() ? invoke("debuglog_append", { text }) : webAppend(text))).catch(() => undefined);
  return writing;
}

if (typeof window !== "undefined") window.addEventListener("pagehide", () => void flushConsole());

// ------------------------------------------------------------ console bytes

interface LinkTap {
  rx: string;
  rxTimer: ReturnType<typeof setTimeout> | null;
  /**
   * A password prompt was shown and its line is not finished yet: what is typed now is
   * secret. Cleared only by Enter (the device echoes "*" per character, so the prompt is no
   * longer at the end of the output after the first key).
   */
  secret: boolean;
  tail: string;
  /** Keys typed one by one, logged as one entry at Enter (or after a pause). */
  typed: string;
  typedSecret: number;
  typedTimer: ReturnType<typeof setTimeout> | null;
  /** One decoder per console, so two links cannot split each other's UTF-8 characters. */
  dec: TextDecoder;
}
const taps = new Map<string, LinkTap>();

function tap(label: string): LinkTap {
  let t = taps.get(label);
  if (!t)
    taps.set(label, (t = { rx: "", rxTimer: null, secret: false, tail: "", typed: "", typedSecret: 0, typedTimer: null, dec: new TextDecoder() }));
  return t;
}

function flushRx(label: string, t: LinkTap) {
  if (t.rxTimer) clearTimeout(t.rxTimer);
  t.rxTimer = null;
  if (t.rx) debug("rx", `${label} | ${t.rx}`);
  t.rx = "";
}

/** Log what was typed since the last entry as one line. */
function flushTyped(label: string, t: LinkTap, end = "") {
  if (t.typedTimer) clearTimeout(t.typedTimer);
  t.typedTimer = null;
  if (!t.typed && !t.typedSecret && !end) return;
  const secret = t.typedSecret ? `•••• (${t.typedSecret} character${t.typedSecret === 1 ? "" : "s"} typed at a password prompt)` : "";
  debug("tx", `${label} | ${t.typed}${secret}${end}`);
  t.typed = "";
  t.typedSecret = 0;
}

const PASSWORD_PROMPT = /pass(word|phrase)[^\n:]*:\s*$/i;

/** Bytes received from a switch (logged line by line). */
export function debugRx(label: string, bytes: Uint8Array) {
  if (!on) return;
  const t = tap(label);
  const text = t.dec.decode(bytes, { stream: true });
  t.tail = (t.tail + text).slice(-80);
  if (PASSWORD_PROMPT.test(t.tail.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ""))) t.secret = true;
  for (const ch of text) {
    t.rx += ch;
    if (ch === "\n") flushRx(label, t);
  }
  if (t.rx.length > 4000) flushRx(label, t);
  // While someone types a line, its echo is logged with the line (at Enter), not per key.
  else if (t.rx && !t.typed && !t.typedSecret) t.rxTimer ??= setTimeout(() => flushRx(label, t), 300);
}

/**
 * Bytes sent to a switch. Keys typed one by one are joined into one entry per line; what is
 * typed after a password prompt (until Enter) is logged only as its length.
 */
export function debugTx(label: string, data: Uint8Array | string) {
  if (!on) return;
  const t = tap(label);
  const text = typeof data === "string" ? data : new TextDecoder().decode(data);
  for (const ch of text) {
    if (ch === "\r" || ch === "\n") {
      flushRx(label, t);
      flushTyped(label, t, ch === "\r" ? "\r" : "\n");
      t.secret = false;
      continue;
    }
    if (t.secret) t.typedSecret = ch === "\b" || ch === "\x7f" ? Math.max(0, t.typedSecret - 1) : t.typedSecret + 1;
    else t.typed += ch;
  }
  // A line not finished with Enter (or a single key such as Ctrl+C): logged after a pause.
  if (t.typed || t.typedSecret) {
    if (t.typedTimer) clearTimeout(t.typedTimer);
    t.typedTimer = setTimeout(() => {
      flushRx(label, t);
      flushTyped(label, t);
    }, 1500);
  }
}

export function debugLinkEvent(label: string, what: string) {
  if (!on) return;
  const t = taps.get(label);
  if (t) {
    flushTyped(label, t);
    flushRx(label, t);
  }
  debug("link", `${label} | ${what}`);
  if (/^closed/i.test(what)) taps.delete(label);
}

// ------------------------------------------------------------ storage: browser

const DB = "wise-neosco-netconfig.debug";
const STORE = "log";
let total: number | null = null;

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const size = (s: string) => new Blob([s]).size;

async function webTotal(d: IDBDatabase): Promise<number> {
  if (total !== null) return total;
  return new Promise((resolve, reject) => {
    let n = 0;
    const req = d.transaction(STORE).objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return resolve((total = n));
      n += size(c.value as string);
      c.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

async function webAppend(text: string): Promise<void> {
  const d = await db();
  try {
    let t = await webTotal(d);
    t += size(text);
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, "readwrite");
      const st = tx.objectStore(STORE);
      st.add(text);
      // Over the limit: drop the oldest entries down to 90 %.
      if (t > WEB_LIMIT) {
        const req = st.openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c || t <= WEB_LIMIT * 0.9) return;
          t -= size(c.value as string);
          c.delete();
          c.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    total = t;
  } finally {
    d.close();
  }
}

async function webAll(): Promise<string> {
  const d = await db();
  try {
    return await new Promise<string>((resolve, reject) => {
      const req = d.transaction(STORE).objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as string[]).join(""));
      req.onerror = () => reject(req.error);
    });
  } finally {
    d.close();
  }
}

// ------------------------------------------------------------ shared

export interface DebugUsage {
  bytes: number;
  limit: number;
  /** Desktop: number of files and their folder. */
  files?: number;
  folder?: string;
}

export async function debugUsage(): Promise<DebugUsage> {
  await flush();
  if (isNative()) {
    const u = await invoke<{ bytes: number; files: number; folder: string }>("debuglog_usage");
    return { ...u, limit: NATIVE_TOTAL_LIMIT };
  }
  const d = await db();
  try {
    return { bytes: await webTotal(d), limit: WEB_LIMIT };
  } finally {
    d.close();
  }
}

export async function clearDebugLog(): Promise<void> {
  await flush();
  if (isNative()) return invoke("debuglog_clear");
  const d = await db();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    total = 0;
  } finally {
    d.close();
  }
}

/** Save the whole log as one text file. */
export async function exportDebugLog(name: string): Promise<boolean> {
  await flushConsole();
  if (isNative()) return invoke<boolean>("debuglog_export", { name });
  return saveFile(name, new TextEncoder().encode(await webAll()), "text/plain");
}

/** Desktop: show the log folder in Finder / Explorer / the file manager. */
export async function openDebugFolder(): Promise<void> {
  if (isNative()) await invoke("debuglog_open_folder");
}

/** Tests: take what was recorded and not written yet. */
export function takeQueued(): string {
  const q = queue.join("");
  queue = [];
  queued = 0;
  return q;
}
