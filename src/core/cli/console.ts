/**
 * What a switch console is showing right now, from the text it printed last.
 *
 * Used to log in at the right moment (and only then): a switch that is still booting is
 * left alone, its baud-rate detection gets its two Enters, a login prompt gets a
 * credential, and a forced username / password change is confirmed first. Keys are never
 * pressed blindly: an Enter at a login prompt counts as a failed login on a Catalyst 1300,
 * and an Enter during the boot countdown can stop the boot.
 */
import type { Link } from "./link";
import { clean, parsePrompt, promptCovered, type Prompt } from "./text";

export type ConsoleState =
  /** Nothing recognisable (yet). */
  | { kind: "unknown" }
  /** Boot messages: the CLI is not up yet. */
  | { kind: "booting" }
  /** "Autoboot in 3 seconds – press RETURN or Esc to abort": a key now stops the boot. */
  | { kind: "boot-countdown" }
  /** Boot menu or ROMMON ("switch:", "rommon 1 >"): only a person should type here. */
  | { kind: "boot-menu" }
  /** Catalyst 1300: "press Enter twice to complete the detection process". */
  | { kind: "autobaud" }
  /** "press ENTER key to retry authentication", "Press RETURN to get started". */
  | { kind: "press-enter"; afterFailure: boolean }
  /** IOS-XE first boot: "initial configuration dialog? [yes/no]", "terminate autoinstall? [yes]". */
  | { kind: "setup-dialog"; answer: "no" | "yes" }
  | { kind: "username"; afterFailure: boolean }
  | { kind: "password" }
  /** Forced change (factory Catalyst 1300). */
  | { kind: "new-username" }
  | { kind: "new-password"; afterFailure: boolean }
  | { kind: "confirm-password" }
  | { kind: "old-password" }
  /** "Do you want to change the password (Y/N)" at login. */
  | { kind: "change-question" }
  /** Logins blocked after failed attempts. */
  | { kind: "locked-out"; text: string }
  /** Logged in: the CLI prompt. */
  | { kind: "cli"; prompt: Prompt }
  /** A log message was printed over the prompt and the prompt was not printed again. */
  | { kind: "cli-covered" }
  /** --More-- */
  | { kind: "pager" }
  /** A (y/n) / [confirm] question at the CLI. */
  | { kind: "question"; text: string };

export type StateKind = ConsoleState["kind"];

/** States where the console waits for a login (or a step of it). */
export const LOGIN_STATES: StateKind[] = [
  "autobaud",
  "press-enter",
  "setup-dialog",
  "username",
  "password",
  "new-username",
  "new-password",
  "confirm-password",
  "old-password",
  "change-question",
];

const BOOT =
  /%INIT-|InitCompleted|Running SW Ver|HW Revision|Dram size|Flash size|CPU speed|CPLD version|MCU (RTC|version)|BOOTP|U-Boot|Booting|Loading |Decompressing|Uncompressing|Unit number \d+ active|Unit factory default|generating a default (RSA|DSA) key|Generating RSA private key|Generating \d+ bit|SSLCTASK|Initializing Hardware|System Bootstrap|Restricted Rights Legend|boot: attempting|Waiting for \d+ seconds for other switches|SYSTEM RESET|Resetting device|Reload requested|Coredump mode|Device SN, PID and SUDI|secure file encryption|PHY-|MPD VERSION|%SYS-5-RESTART|Both links down|launch_application/i;

const FAILED = /authentication failed|login invalid|login incorrect|access denied|% ?bad (password|secrets)|invalid (user ?name|password)|incorrect (user ?name|password)/i;
const LOCKED = /(login|access|user|console)[^\n]{0,40}(blocked|locked|lock-?out|quiet[- ]mode)|too many (failed|unsuccessful|invalid)|QUIET_MODE_ON/i;
const NEW_PW_REFUSED = /does not meet|not meet|complex|too (short|weak)|weak|rule|must contain|cannot contain|not match|do not match|invalid password/i;

/** Classify the end of the console output (cleaned text: no escapes, no CR). */
export function classify(text: string): ConsoleState {
  const t = text.slice(-4000);
  const nl = t.lastIndexOf("\n");
  const last = (nl < 0 ? t : t.slice(nl + 1)).trimEnd();
  const lines = t.split("\n").map((l) => l.trim());
  const recent = lines.filter(Boolean).slice(-8);
  const recentText = recent.join("\n");
  const before = (n: number) => lines.filter(Boolean).slice(-(n + 1), -1).join("\n");

  if (last) {
    const l = last.trim();
    if (l.includes("--More--") || /More:\s*<space>/i.test(l) || l.endsWith("More:")) return { kind: "pager" };
    const p = parsePrompt(l);
    if (p) return { kind: "cli", prompt: p };
    if (/^(rommon \d+\s*>|switch:|boot>|=>)$/i.test(l) || /enter your choice|press .?esc.? to exit|boot menu/i.test(l)) return { kind: "boot-menu" };
    if (/^>$/.test(l)) return { kind: "booting" };
    if (/autoboot in \d+|hit any key to stop autoboot|press (return|enter|esc|any key)[^\n]{0,40}(abort|stop|interrupt)/i.test(l)) return { kind: "boot-countdown" };
    if (/new user ?name\s*:?$/i.test(l)) return { kind: "new-username" };
    if (/(confirm|re-?enter|retype|verify|repeat)( the)?( new)? password\s*:?$/i.test(l)) return { kind: "confirm-password" };
    if (/(enter|type|choose)?( a)? new password\s*:?$/i.test(l)) return { kind: "new-password", afterFailure: NEW_PW_REFUSED.test(before(3)) };
    if (/(old|current) password\s*:?$/i.test(l)) return { kind: "old-password" };
    if (/(user ?name|login)\s*:$/i.test(l)) return { kind: "username", afterFailure: FAILED.test(before(4)) };
    if (/password\s*:$/i.test(l)) return { kind: "password" };
    if (/initial configuration dialog\?.*\[yes\/no\]/i.test(l) || /^% please answer 'yes' or 'no'/i.test(l)) return { kind: "setup-dialog", answer: "no" };
    if (/terminate autoinstall\?/i.test(l)) return { kind: "setup-dialog", answer: "yes" };
    if (/change (the|your) password.*\((y\/n|yes\/no)\)/i.test(l)) return { kind: "change-question" };
    if (/\(y\/n\)|\[yes\/no\]|\[confirm\]|\? \[y/i.test(l)) return { kind: "question", text: l };
    if (BOOT.test(recentText)) return { kind: "booting" };
    return { kind: "unknown" };
  }

  // The output ends with a line break: look at the last messages.
  const latest = recent[recent.length - 1] ?? "";
  if (LOCKED.test(recentText)) {
    const lock = recent.reverse().find((x) => LOCKED.test(x)) ?? latest;
    return { kind: "locked-out", text: lock };
  }
  if (/press enter twice/i.test(latest) || (/press enter twice/i.test(recentText) && /^(detected speed.*)?$/i.test(latest))) return { kind: "autobaud" };
  if (/press (enter|return)( key)? to (retry|get started|continue|activate)|press return to get started|press any key to continue/i.test(latest))
    return { kind: "press-enter", afterFailure: FAILED.test(recentText) };
  if (promptCovered(t)) return { kind: "cli-covered" };
  if (BOOT.test(recent.slice(-4).join("\n"))) return { kind: "booting" };
  return { kind: "unknown" };
}

/** The kinds of state that mean the console waits for a login. */
export const needsLogin = (s: ConsoleState) => LOGIN_STATES.includes(s.kind);

/** Logged in (a CLI prompt, or a covered one). */
export const loggedIn = (s: ConsoleState) => s.kind === "cli" || s.kind === "cli-covered" || s.kind === "pager" || s.kind === "question";

/** One line for the status bar: what the switch is doing and what happens next. */
export function describeState(s: ConsoleState): string {
  switch (s.kind) {
    case "booting":
      return "The switch is starting up. Waiting for its login prompt (this can take a few minutes); no keys are pressed meanwhile.";
    case "boot-countdown":
      return "The switch is in its boot countdown. Waiting; a key now would stop the boot.";
    case "boot-menu":
      return "The switch is in its boot menu / ROMMON. Type in the console to continue (the app does not type here).";
    case "autobaud":
      return "The switch is detecting the baud rate: pressing Enter twice.";
    case "press-enter":
      return s.afterFailure ? "The last login was refused; the device asks for Enter to try again." : "The device asks for Enter.";
    case "setup-dialog":
      return "The switch offers its setup dialog: skipping it.";
    case "username":
    case "password":
      return "The device asks for a login.";
    case "new-username":
    case "new-password":
    case "confirm-password":
      return "The device requires a new username and password.";
    case "old-password":
    case "change-question":
      return "The device asks to change the password.";
    case "locked-out":
      return `The switch blocks logins for now: ${s.text}. Wait, then press Enter in the console.`;
    case "cli":
    case "cli-covered":
    case "pager":
    case "question":
      return "Logged in.";
    default:
      return "Waiting for the switch…";
  }
}

// ------------------------------------------------------------ watching a link

/**
 * Keeps the last output of a link and its state. One per open connection (ConnectPage),
 * so a logout or a login knows what the console is showing before it types anything.
 */
export class ConsoleWatch {
  private tail = "";
  private dec = new TextDecoder();
  private off: () => void;
  private subs = new Set<(s: ConsoleState) => void>();
  state: ConsoleState = { kind: "unknown" };
  lastDataAt = 0;
  /** When the person last typed in the console. */
  lastUserInputAt = 0;

  constructor(
    readonly link: Link,
    seed = "",
  ) {
    if (seed) this.push(seed);
    this.off = link.onData((d) => this.push(this.dec.decode(d, { stream: true })));
    watches.set(link, this);
  }

  private push(text: string) {
    this.tail = (this.tail + clean(text)).slice(-6000);
    this.lastDataAt = Date.now();
    const next = classify(this.tail);
    const changed = JSON.stringify(next) !== JSON.stringify(this.state);
    this.state = next;
    if (changed) for (const s of [...this.subs]) s(next);
  }

  text() {
    return this.tail;
  }

  /** Called on every keystroke the person types in the console. */
  userTyped() {
    this.lastUserInputAt = Date.now();
  }

  /** The person typed within the last `ms`. */
  userActive(ms = 4000) {
    return Date.now() - this.lastUserInputAt < ms;
  }

  onChange(cb: (s: ConsoleState) => void): () => void {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }

  dispose() {
    this.off();
    this.subs.clear();
    watches.delete(this.link);
  }
}

const watches = new WeakMap<Link, ConsoleWatch>();

/** The watch of a link, when its page keeps one. */
export const watchOf = (link: Link) => watches.get(link) ?? null;
