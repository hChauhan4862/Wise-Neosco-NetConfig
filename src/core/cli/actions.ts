/**
 * Commands for the Advanced actions on a connected switch: set the clock, change the
 * login, factory reset. Pure functions (no I/O), so they can be tested and shown to the
 * user before anything is sent.
 */
import type { DeviceConfig } from "../config/model";
import { charProblem, resetCredentialProblems, usernameProblem } from "../rules";

export type Family = DeviceConfig["family"];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => String(n).padStart(2, "0");

/**
 * `clock set 14:05:09 2 Dec 2026` (privileged exec on Catalyst 1300 and IOS-XE): the time
 * `d` as seen in the switch's time zone (`minutesEast` of UTC; 0 = a switch without a zone).
 */
export function clockSetCommand(d: Date, minutesEast: number): string {
  const t = new Date(d.getTime() + minutesEast * 60_000);
  return `clock set ${p2(t.getUTCHours())}:${p2(t.getUTCMinutes())}:${p2(t.getUTCSeconds())} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
}

/** The time zone in a running configuration, in minutes east of UTC (null = none, the switch runs on UTC). */
export function parseTimezone(running: string): { name: string; minutesEast: number } | null {
  // Catalyst 1300: "clock timezone IST +5 minutes 30"; IOS-XE: "clock timezone IST 5 30".
  const m = /^clock timezone\s+(\S+)\s+([+-]?)(\d{1,2})(?:\s+(?:minutes\s+)?(\d{1,2}))?\s*$/m.exec(running);
  if (!m) return null;
  const mins = Number(m[3]) * 60 + Number(m[4] ?? 0);
  return { name: m[1], minutesEast: m[2] === "-" ? -mins : mins };
}

/** "UTC+05:30" for an offset in minutes east of UTC. */
export function offsetLabel(minutesEast: number): string {
  const sign = minutesEast < 0 ? "-" : "+";
  const a = Math.abs(minutesEast);
  return `UTC${sign}${p2(Math.floor(a / 60))}:${p2(a % 60)}`;
}

/** Short zone name the switch accepts (letters only, at most 4 on a Catalyst 1300). */
export function zoneName(raw: string): string {
  return raw.replace(/[^A-Za-z]/g, "").slice(0, 4).toUpperCase();
}

/** The computer's zone abbreviation when the system has one (IST, CET, …), else "". */
export function localZoneName(d = new Date()): string {
  for (const loc of [undefined, "en-US", "en-IN", "en-GB"]) {
    try {
      const part = new Intl.DateTimeFormat(loc, { timeZoneName: "short" }).formatToParts(d).find((x) => x.type === "timeZoneName")?.value ?? "";
      if (/^[A-Z]{2,4}$/.test(part)) return part;
    } catch {
      /* unknown locale */
    }
  }
  return "";
}

/** `clock timezone …` (configuration mode). */
export function timezoneCommand(family: Family, zone: string, minutesEast: number): string {
  const z = zoneName(zone) || "LOC";
  const neg = minutesEast < 0;
  const a = Math.abs(minutesEast);
  const h = Math.floor(a / 60);
  const m = a % 60;
  if (family === "iosxe") return `clock timezone ${z} ${neg ? "-" : ""}${h} ${m}`;
  return `clock timezone ${z} ${neg ? "-" : "+"}${h}${m ? ` minutes ${m}` : ""}`;
}

/** Create or update a privilege-15 account. */
export function userCommand(family: Family, username: string, password: string): string {
  return family === "iosxe" ? `username ${username} privilege 15 secret ${password}` : `username ${username} privilege 15 password ${password}`;
}

export const removeUserCommand = (username: string) => `no username ${username}`;

/** Why this login cannot be set on the switch (empty = fine). Catalyst 1300 enforces its password rules. */
export function newLoginProblems(family: Family, username: string, password: string): string[] {
  if (family === "c1300") return resetCredentialProblems(username, password);
  const out: string[] = [];
  const u = usernameProblem(username);
  if (u) out.push(u);
  if (!password) out.push("Password is required.");
  else {
    const c = charProblem("Password", password);
    if (c) out.push(c);
  }
  return out;
}

/** What a factory reset sends, for the confirmation dialog. */
export function factoryResetSteps(family: Family): string[] {
  return family === "iosxe"
    ? ["write erase  (confirm)", "delete /force flash:vlan.dat", "reload  (save? no, then confirm)"]
    : ["reload factory-default  (Y)"];
}

/** Lines in a configuration transcript that mean a username / password was refused. */
export function loginRefusal(transcript: string): string | null {
  const l = transcript
    .split("\n")
    .map((x) => x.trim())
    .find((x) => /complex|does not meet|not meet|too short|too weak|weak password|not allowed|must contain|cannot contain|invalid password|password .*(rule|fail)/i.test(x));
  return l ?? null;
}
