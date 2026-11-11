/**
 * Drives a Cisco CLI over a Link: prompt detection, login (including the
 * Catalyst 1300 forced username/password change), enable, paging.
 */
import { te, type Link } from "./link";

export type Mode = "user" | "privileged" | "config";
export interface Prompt {
  host: string;
  mode: Mode;
}

export interface Login {
  name: string;
  username: string;
  password: string;
}

export class CliError extends Error {
  constructor(
    message: string,
    readonly code: "timeout" | "rejected" | "no-reset" | "closed" | "other" = "other",
  ) {
    super(message);
  }
}

/** `SW>`, `SW#`, `SW(config-if)#` at the end of a line. */
export function parsePrompt(line: string): Prompt | null {
  const l = line.trimEnd();
  const last = l.slice(-1);
  if (last !== "#" && last !== ">") return null;
  const body = l.slice(0, -1);
  let host = body;
  let mode: Mode = last === "#" ? "privileged" : "user";
  const i = body.indexOf("(");
  if (i >= 0) {
    if (!body.endsWith(")") || !body.slice(i).startsWith("(config")) return null;
    host = body.slice(0, i);
    mode = "config";
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(host)) return null;
  return { host, mode };
}

/** Strip ANSI escapes, CR, BEL, NUL; apply backspaces. */
export function clean(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\x1b") {
      if (text[i + 1] === "[") {
        i += 2;
        while (i < text.length && !(text[i] >= "@" && text[i] <= "~")) i++;
      } else i++;
    } else if (c === "\b") out = out.slice(0, -1);
    else if (c !== "\r" && c !== "\0" && c !== "\x07") out += c;
  }
  return out;
}

const ERROR_MARKERS = ["% Invalid", "% Incomplete", "% Ambiguous", "% Unrecognized", "% Bad", "% Unknown", "% Error", "Error:", "ERROR:"];

export function findError(out: string): string | null {
  const l = out.split("\n").find((x) => ERROR_MARKERS.some((m) => x.trimStart().startsWith(m)));
  return l ? l.trim() : null;
}

export interface LoginResult {
  hostname: string;
  mode: Mode;
  /** The credential that is valid on the switch now. */
  credential: Login;
  /** The credential used to log in (before any forced change). */
  usedLogin: Login;
  /** The switch forced a username/password change and the reset credential was set. */
  changed: boolean;
  /**
   * The switch accepted a typed password (so `credential` is proven to work).
   * False when the console never asked for one (e.g. a console without login).
   */
  verified: boolean;
  /** The console was still logged in from an earlier session; the app logged it out first. */
  wasLoggedIn: boolean;
  /**
   * After a forced change: whether the new account is in the startup config, so it
   * survives a reboot. "saved" = the app saved the config; null = no change happened.
   */
  persisted: "already" | "saved" | "failed" | null;
}

export interface LoginOptions {
  login: Login;
  /** Used when the switch forces a username/password change. */
  reset: Login | null;
  /** Total time limit. */
  timeoutMs?: number;
  /** Validate the reset credential before typing it into the switch. */
  checkReset?: (r: Login) => string | null;
  /**
   * Serial consoles stay logged in after the cable is unplugged. When the prompt
   * appears without a login, log out and log in again so the credential is tested.
   * Not for SSH (the SSH login already checked it, and "exit" would close it).
   */
  reauthenticate?: boolean;
}

