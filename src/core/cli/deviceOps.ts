/**
 * Advanced actions on a logged-in switch, built on CliSession: set the clock, change the
 * login (proving the new one works before an old account is removed), factory reset.
 */
import { CliError, CliSession, type Login } from "./session";
import { clockSetCommand, loginRefusal, newLoginProblems, removeUserCommand, timezoneCommand, userCommand, type Family } from "./actions";

export interface ClockOptions {
  family: Family;
  now?: () => Date;
  /** Also set this time zone on the switch (saved). Null: keep the switch's zone (`switchZone`). */
  setZone: { name: string; minutesEast: number } | null;
  /** The zone the switch already has, in minutes east of UTC (0 = none). */
  switchZone: number;
}

/** Set the switch clock to the computer's time. Returns "show clock" afterwards. */
export async function syncClock(s: CliSession, o: ClockOptions): Promise<{ sent: string[]; clock: string }> {
  const sent: string[] = [];
  await s.ready();
  let offset = o.switchZone;
  if (o.setZone) {
    const tz = timezoneCommand(o.family, o.setZone.name, o.setZone.minutesEast);
    await s.configure([tz]);
    sent.push(tz);
    offset = o.setZone.minutesEast;
  }
  // Computed at the last moment, so the time sent is current.
  const cmd = clockSetCommand((o.now ?? (() => new Date()))(), offset);
  await s.exec(cmd);
  sent.push(cmd);
  if (o.setZone) await s.save();
  const clock = (await s.run("show clock", 15_000).catch(() => "")).trim();
  return { sent, clock };
}

export interface CredentialOptions {
  family: Family;
  next: Login;
  /** Accounts to remove once the new login is proven to work. */
  remove: string[];
  /**
   * Log in with `next` to prove it works. Serial: on this console (after a logout); SSH /
   * Telnet: a second connection. Throws when the login fails.
   */
  testLogin: (login: Login, s: CliSession) => Promise<void>;
  progress?: (text: string) => void;
}

/**
 * Create / update the account, save, prove the new login works, then remove the old
 * accounts (and save again). An old account is never removed before the new login worked.
 */
export async function changeCredential(s: CliSession, o: CredentialOptions): Promise<{ removed: string[] }> {
  const problems = newLoginProblems(o.family, o.next.username, o.next.password);
  if (problems.length) throw new CliError(`“${o.next.name}” cannot be set on this switch: ${problems[0]}`, "rejected");
  const say = o.progress ?? (() => undefined);
  say(`Setting user ${o.next.username}…`);
  const out = await s.configure([userCommand(o.family, o.next.username, o.next.password)]);
  const refused = loginRefusal(out);
  if (refused) throw new CliError(`The switch refused the new login: ${refused}`, "rejected");
  say("Saving on the switch…");
  await s.save();
  say(`Logging in as ${o.next.username} to test it…`);
  try {
    await o.testLogin(o.next, s);
  } catch (e) {
    throw new CliError(
      `User ${o.next.username} was set and saved, but logging in with it failed (${(e as Error).message}). No account was removed.`,
      "rejected",
    );
  }
  const remove = o.remove.filter((u) => u && u !== o.next.username);
  if (remove.length) {
    say(`Removing ${remove.join(", ")}…`);
    await s.configure(remove.map(removeUserCommand));
    await s.save();
  }
  return { removed: remove };
}
