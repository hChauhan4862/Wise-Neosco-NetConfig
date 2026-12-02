/**
 * Drives a Cisco CLI over a Link: prompt detection, login (including the
 * Catalyst 1300 forced username/password change), enable, paging.
 */
import { te, type Link } from "./link";

export { clean, parsePrompt, promptCovered, type Mode, type Prompt } from "./text";
import { clean, parsePrompt, promptCovered, type Mode, type Prompt } from "./text";
import { classify, loggedIn, watchOf, type ConsoleState } from "./console";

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
  /** The person typed the login in the console (the app did not). */
  manual?: boolean;
}

/** How a login is answered: from fixed credentials (`login`) or by asking the person (ConnectPage). */
export interface LoginPolicy {
  /** The switch asks for a login. Return the credential to type, or null to let the person type. */
  credential(ctx: { rejected: Login | null; reason: string | null }): Promise<Login | null>;
  /**
   * The switch forces a new username and password. Return the (confirmed) credential to set,
   * or null to let the person type. `keepUsername`: the username was already typed.
   */
  newCredential(ctx: { step: "username" | "password"; rejected: string | null; keepUsername: string | null; current: Login | null }): Promise<Login | null>;
  /** The person typed in the console just now: wait for them. */
  userActive?(): boolean;
  onState?(s: ConsoleState): void;
  /** Give up after this long; without it, wait (booting can take minutes) until cancelled or closed. */
  timeoutMs?: number;
  cancelled?(): boolean;
  reauthenticate?: boolean;
  /** Text the console printed before this session listened (e.g. while finding the baud rate). */
  seed?: string;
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

export class CliSession {
  private buf = "";
  private waiters: (() => void)[] = [];
  private closed: string | null = null;
  private offs: (() => void)[] = [];
  prompt: Prompt | null = null;
  private dec = new TextDecoder();
  /** Number of chunks received, and when the last one came. */
  private rx = 0;
  private lastDataAt = Date.now();
  /** Buffer length at the last Enter sent for a covered prompt (one nudge per message). */
  private coveredLen = -1;

  constructor(private link: Link) {
    this.offs.push(
      link.onData((d) => {
        this.buf += clean(this.dec.decode(d, { stream: true }));
        this.rx++;
        this.lastDataAt = Date.now();
        this.wake();
      }),
      link.onClose((r) => {
        this.closed = r || "connection closed";
        this.wake();
      }),
    );
  }

  /** Forget what was received so far (e.g. the login prompt a logout printed). */
  discard() {
    this.buf = "";
  }

  /**
   * Serial console: log out, then log in again with `login` on the same console (to prove
   * a login works). Throws when the switch rejects it.
   */
  async relogin(link: Link, login: Login): Promise<LoginResult> {
    await CliSession.logout(link);
    await new Promise((r) => setTimeout(r, 300));
    this.discard();
    const r = await this.login({ login, reset: null });
    if (!r.verified) throw new CliError("The console did not ask for a login, so it could not be tested.", "other");
    return r;
  }

  /** Stop listening (the link stays open for the interactive terminal). */
  detach() {
    for (const o of this.offs) o();
  }

  private wake() {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  private waitData(ms: number): Promise<boolean> {
    if (this.closed) return Promise.resolve(false);
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve(false);
      }, ms);
      const done = () => {
        clearTimeout(t);
        resolve(true);
      };
      this.waiters.push(done);
    });
  }

  async send(s: string) {
    if (this.closed) throw new CliError(`The connection closed: ${this.closed}`, "closed");
    await this.link.write(te.encode(s));
  }

  sendLine(s: string) {
    return this.send(`${s}\r`);
  }

  private lastLine(): string {
    const i = this.buf.lastIndexOf("\n");
    return i < 0 ? this.buf : this.buf.slice(i + 1);
  }

  /**
   * Read until a prompt (answering the pager), or until one of `questions` matches
   * the last line. Returns the output and the matched question.
   */
  async readUntil(timeoutMs: number, questions: readonly string[] = []): Promise<{ out: string; q: string | null }> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const last = this.lastLine();
      const ll = last.toLowerCase();
      if (last.includes("--More--") || last.trimEnd().endsWith("More:")) {
        this.buf = this.buf.slice(0, this.buf.lastIndexOf(last));
        await this.send(" ");
      } else {
        const p = parsePrompt(last);
        if (p) {
          // A prompt must be followed by silence (rules out partial output).
          if (!(await this.waitData(150))) {
            this.prompt = p;
            const out = this.buf.slice(0, this.buf.length - last.length);
            this.buf = "";
            return { out, q: null };
          }
          continue;
        }
        const q = questions.find((x) => ll.includes(x));
        if (q) {
          const out = this.buf;
          this.buf = "";
          return { out, q };
        }
      }
      if (this.closed) throw new CliError(`The connection closed: ${this.closed}`, "closed");
      const left = end - Date.now();
      if (left <= 0) throw new CliError("No answer from the switch.", "timeout");
      const more = await this.waitData(Math.min(left, 250));
      // The prompt was overwritten by a log message: after a moment of silence, press Enter once.
      if (!more && last === "" && this.coveredLen !== this.buf.length && promptCovered(this.buf)) {
        if (!(await this.waitData(400))) {
          this.coveredLen = this.buf.length;
          await this.send("\r");
        }
      }
    }
  }

  /** Run an exec command; returns the output without echo and prompt. */
  async run(cmd: string, timeoutMs = 20_000): Promise<string> {
    this.buf = "";
    await this.sendLine(cmd);
    const { out } = await this.readUntil(timeoutMs);
    const lines = out.split("\n");
    if (lines[0]?.trimEnd().endsWith(cmd.trim())) lines.shift();
    return lines.join("\n");
  }

  /**
   * Log in with `login`. If the switch forces a username/password change, the
   * reset credential is set instead. Ends in privileged mode with paging off.
   */
  async login(o: LoginOptions): Promise<LoginResult> {
    let asked = 0;
    return this.loginWith({
      timeoutMs: o.timeoutMs ?? 120_000,
      reauthenticate: o.reauthenticate,
      credential: async ({ rejected, reason }) => {
        if (rejected || asked++ > 0) {
          const who = rejected ?? o.login;
          throw new CliError(
            `The switch rejected “${who.name}” (user ${who.username})${reason ? `: ${reason}` : ""}. Pick another credential and try again.`,
            "rejected",
          );
        }
        return o.login;
      },
      newCredential: async ({ rejected, step }) => {
        if (!o.reset)
          throw new CliError(
            "This switch forces a new username and password, but no credential is marked “Use for Reset”. Mark one in Credentials and connect again.",
            "no-reset",
          );
        const problem = o.checkReset?.(o.reset);
        if (problem) throw new CliError(`The reset credential “${o.reset.name}” does not meet the switch rules: ${problem}`, "no-reset");
        if (rejected)
          throw new CliError(
            step === "username"
              ? `The switch did not accept the reset username “${o.reset.username}”: ${rejected}.`
              : `The switch did not accept the password of the reset credential “${o.reset.name}”: ${rejected}.`,
            "rejected",
          );
        return o.reset;
      },
    });
  }

  /**
   * Log in by reacting to what the console shows (see console.ts): waits while the switch
   * boots, answers baud-rate detection and "press Enter" prompts, asks `p` for a credential
   * at the login prompt and for a confirmed new one when the switch forces a change.
   * Never presses keys during the boot or in a boot menu. Ends logged in, privileged when
   * possible, with paging off.
   */
  async loginWith(p: LoginPolicy): Promise<LoginResult> {
    if (p.seed) this.buf = clean(p.seed) + this.buf;
    const interactive = p.timeoutMs === undefined;
    const end = interactive ? Infinity : Date.now() + p.timeoutMs!;
    let current: Login | null = null;
    let used: Login | null = null;
    let next: Login | null = null; // typed at the next username prompt without asking
    let rejected: Login | null = null;
    let reason: string | null = null;
    let fresh: Login | null = null; // the new credential of a forced change
    let newUserSent = 0;
    let newPwSent = 0;
    let changed = false;
    let pwTyped = 0;
    let wasLoggedIn = false;
    let manual = false;
    let sentUser = false; // a username was typed; its password comes next
    let awaiting = false; // a password was typed; waiting for the result
    let blind = 0;
    let handled = -1; // this.rx at the last answer: one answer per prompt
    let lastWake = 0;
    let wakes = 0;
    let detectedAt = 0; // when the baud-rate detection was answered
    let retyped = 0;
    let lastKind = "";
    // Where the output stood at the last answer: a refusal is only what the device printed
    // after it (the rules it prints before asking contain "rule", "cannot contain"…).
    let since = 0;
    const failLine = () =>
      this.buf
        .slice(since)
        .split("\n")
        .map((l) => l.trim())
        .reverse()
        .find((l) => /fail|invalid|bad |denied|incorrect|not match|does not meet|weak|rule|blocked/i.test(l)) ?? null;
    const rejectNow = () => {
      if (!awaiting) return;
      awaiting = false;
      rejected = current;
      reason = failLine();
    };
    const answer = async (text: string) => {
      handled = this.rx;
      since = this.buf.length;
      await this.send(text);
    };
    for (;;) {
      if (p.cancelled?.()) throw new CliError("Login stopped.", "other");
      if (this.closed) throw new CliError(`The connection closed: ${this.closed}`, "closed");
      if (Date.now() > end)
        throw new CliError(
          wakes > 0 && lastKind === "unknown" ? "No answer from the switch. Check the cable, port and baud rate." : "The switch did not get to a login prompt in time.",
          "timeout",
        );
      if (this.buf.length > 12_000) {
        since = Math.max(0, since - (this.buf.length - 8000));
        this.buf = this.buf.slice(-8000);
      }
      const st = classify(this.buf);
      if (st.kind !== lastKind) {
        lastKind = st.kind;
        p.onState?.(st);
      }
      const quiet = Date.now() - this.lastDataAt;
      const isNew = this.rx !== handled;
      // Act on a prompt only once the switch has gone quiet (it may still be printing).
      const settled = quiet >= 250;
      const wait = () => this.waitData(250);

      switch (st.kind) {
        case "cli": {
          if (!settled || !isNew) break;
          if (pwTyped === 0 && p.reauthenticate && !wasLoggedIn && !manual) {
            // Still logged in from an earlier session: log out, so the login is really tested.
            wasLoggedIn = true;
            if (st.prompt.mode === "config") {
              await answer("end\r");
              await this.waitData(600);
            }
            await answer("exit\r");
            continue;
          }
          this.prompt = st.prompt;
          this.buf = "";
          const login = current ?? used;
          if (login) await this.enable(login);
          await this.pagingOff();
          const persisted = changed && this.prompt?.mode === "privileged" && current ? await this.persistUser(current.username) : null;
          const none: Login = { name: "", username: "", password: "" };
          return {
            hostname: this.prompt?.host ?? "",
            mode: this.prompt?.mode ?? "user",
            credential: current ?? none,
            usedLogin: used ?? none,
            changed,
            persisted,
            verified: pwTyped > 0 && !manual,
            wasLoggedIn,
            manual,
          };
        }
        case "cli-covered":
          if (settled && isNew) await answer("\r");
          break;
        case "autobaud":
          if (settled && isNew) {
            await answer("\r");
            await new Promise((r) => setTimeout(r, 400));
            await this.send("\r");
            // The device prints "User Name:" before the detection has finished and asks again
            // after "Detected speed": only the prompt after a quiet moment is the real one.
            detectedAt = Date.now();
          }
          break;
        case "press-enter":
          if (settled && isNew) {
            if (st.afterFailure) rejectNow();
            await answer("\r");
          }
          break;
        case "setup-dialog":
          if (settled && isNew) await answer(`${st.answer}\r`);
          break;
        case "change-question":
          if (settled && isNew) await answer("Y\r");
          break;
        case "username": {
          if (!settled || !isNew) break;
          if (Date.now() - detectedAt < 2500 && quiet < 1000) break;
          if (awaiting || st.afterFailure) rejectNow();
          // The username was typed but the device asked for it again without a password
          // prompt (it was still detecting the baud rate, or it dropped the line): type the
          // same login again instead of asking.
          if (sentUser && current && !rejected && retyped < 2) {
            retyped++;
            next = current;
          }
          sentUser = false;
          if (manual || p.userActive?.()) break;
          let cred: Login | null = next;
          if (!cred) {
            const askedAt = this.rx;
            cred = await p.credential({ rejected, reason });
            if (!cred) {
              manual = true;
              break;
            }
            rejected = null;
            reason = null;
            // The switch printed something while the person chose (the prompt may have
            // timed out): look again, and type it at the next username prompt.
            if (this.rx !== askedAt) {
              next = cred;
              continue;
            }
          }
          next = null;
          current = cred;
          used ??= cred;
          sentUser = true;
          await answer(`${cred.username}\r`);
          break;
        }
        case "password": {
          if (!settled || !isNew) break;
          if (sentUser && current) {
            sentUser = false;
            awaiting = true;
            pwTyped++;
            await answer(`${current.password}\r`);
          } else if (manual || p.userActive?.()) {
            break;
          } else if (blind < 2) {
            // A password prompt nobody typed a username for (left over, or the wake-up Enter
            // answered "User Name:"): an empty password brings the username prompt back.
            if (awaiting) rejectNow();
            blind++;
            await answer("\r");
          } else manual = true;
          break;
        }
        case "old-password":
          if (!settled || !isNew || manual) break;
          if (current) await answer(`${current.password}\r`);
          else manual = true;
          break;
        case "new-username": {
          if (!settled || !isNew || manual) break;
          awaiting = false;
          const refused = newUserSent > 0 ? (failLine() ?? "refused") : null;
          if (!fresh || refused) {
            fresh = await p.newCredential({ step: "username", rejected: refused, keepUsername: null, current });
            if (!fresh) {
              manual = true;
              break;
            }
          }
          newUserSent++;
          await answer(`${fresh.username}\r`);
          break;
        }
        case "new-password": {
          if (!settled || !isNew || manual) break;
          awaiting = false;
          // Asked again after a password was typed = refused. (Before that, the rules text above
          // the first prompt is not a refusal.)
          const refused = newPwSent > 0 ? (failLine() ?? "refused") : null;
          if (!fresh || refused) {
            const keep: string | null = fresh?.username ?? null;
            const chosen: Login | null = await p.newCredential({ step: "password", rejected: refused, keepUsername: keep, current });
            if (!chosen) {
              manual = true;
              break;
            }
            fresh = chosen;
          }
          newPwSent++;
          await answer(`${fresh.password}\r`);
          break;
        }
        case "confirm-password":
          if (!settled || !isNew || manual || !fresh) break;
          await answer(`${fresh.password}\r`);
          changed = true;
          current = fresh;
          next = fresh; // some switches ask for the new login right away
          pwTyped++;
          break;
        case "locked-out":
          if (!interactive) throw new CliError(`The switch blocks logins for now: ${st.text}`, "rejected");
          break;
        case "boot-menu":
          if (!interactive) throw new CliError("The switch is in its boot menu / ROMMON. Continue the boot in the console first.", "other");
          break;
        case "booting":
          // Never type while it boots; only after a long silence (the CLI may be up without a prompt shown).
          if (quiet > 30_000 && Date.now() - lastWake > 30_000) {
            lastWake = Date.now();
            wakes++;
            await answer("\r");
          }
          break;
        case "boot-countdown":
        case "pager":
        case "question":
          break;
        case "unknown":
          // Nothing recognisable (a switch idle at its prompt prints nothing): one Enter after
          // 2.5 s of silence (boot countdowns print every second, so none is interrupted),
          // repeated slowly.
          if (quiet > 2500 && Date.now() - lastWake > (wakes === 0 ? 0 : 8000) && !p.userActive?.() && !manual) {
            lastWake = Date.now();
            wakes++;
            await answer("\r");
          }
          break;
      }
      await wait();
    }
  }

  /**
   * Enter configuration mode and send `lines` one by one, waiting for the prompt
   * after each. Stops at the first line the switch rejects (and leaves config mode).
   * Lines starting with "!" are skipped.
   */
  async configure(lines: string[], onProgress?: (done: number, total: number, line: string) => void): Promise<string> {
    const todo = lines.map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim() && !l.trim().startsWith("!") && l.trim() !== "end");
    await this.ready();
    this.buf = "";
    await this.sendLine("configure terminal");
    let transcript = (await this.readUntil(20_000)).out;
    if (this.prompt?.mode !== "config") throw new CliError(`Could not enter configuration mode: ${transcript.trim() || "no config prompt"}`);
    const Q = ["[yes/no]", "(y/n)", "[confirm]", "? [y"] as const;
    for (let i = 0; i < todo.length; i++) {
      const line = todo[i].trim();
      await this.sendLine(line);
      let r = await this.readUntil(line.startsWith("crypto key") ? 120_000 : 30_000, Q);
      let out = r.out;
      for (let guard = 0; r.q && guard < 4; guard++) {
        await this.sendLine(r.q === "[confirm]" ? "" : /replace/i.test(out) ? "n" : "y");
        r = await this.readUntil(30_000, Q);
        out += r.out;
      }
      transcript += out;
      const err = findError(out);
      if (err) {
        await this.sendLine("end");
        await this.readUntil(20_000).catch(() => undefined);
        throw new CliError(`The switch rejected line ${i + 1} “${line}”: ${err}. Nothing after it was sent.`, "rejected");
      }
      onProgress?.(i + 1, todo.length, line);
    }
    await this.sendLine("end");
    transcript += (await this.readUntil(20_000)).out;
    return transcript;
  }

  /** Find the prompt again (after the engineer typed in the terminal); leave config mode. */
  async ready(): Promise<void> {
    this.buf = "";
    await this.send("\r");
    await this.readUntil(10_000);
    if (this.prompt?.mode === "config") {
      await this.sendLine("end");
      await this.readUntil(20_000);
    }
    if (this.prompt?.mode === "user") throw new CliError("The console is in user mode (>). Log in with a privileged account or type “enable” first.", "other");
  }

  /** The commands needed to read a switch's configuration and identity. */
  async readConfig(): Promise<{ running: string; version: string; inventory: string }> {
    await this.ready();
    const running = await this.run("show running-config", 180_000);
    const version = await this.run("show version", 30_000);
    const inventory = await this.run("show inventory", 30_000).catch(() => "");
    return { running, version, inventory };
  }

  /** Run an exec command and return its output; throws when the switch rejects it. */
  async exec(cmd: string, timeoutMs = 30_000): Promise<string> {
    const out = await this.run(cmd, timeoutMs);
    const err = findError(out);
    if (err) throw new CliError(`The switch rejected “${cmd}”: ${err}`, "rejected");
    return out;
  }

  /**
   * Erase the configuration and restart the switch. After this the console shows the boot
   * messages and the switch comes back with its factory login (cisco / cisco): the caller
   * disconnects. Returns what the switch printed.
   */
  async factoryReset(family: "iosxe" | "c1300"): Promise<string> {
    await this.ready();
    let out = "";
    // After the last confirmation the switch goes down: collect what it prints for a moment.
    const settle = async (ms: number) => {
      const until = Date.now() + ms;
      while (Date.now() < until && !this.closed) await this.waitData(Math.min(250, until - Date.now()));
      out += this.buf;
      this.buf = "";
    };
    if (family === "c1300") {
      this.buf = "";
      await this.sendLine("reload factory-default");
      const r = await this.readUntil(30_000, ["(y/n)"]);
      out += r.out;
      if (!r.q) throw new CliError(`The switch did not start the factory reset: ${findError(r.out) ?? (r.out.trim() || "no question asked")}`, "rejected");
      await this.sendLine("Y");
      await settle(4000);
      return out;
    }
    // IOS-XE: erase the startup configuration and the VLAN database, then reload without saving.
    this.buf = "";
    await this.sendLine("write erase");
    // IOS-XE asks "[confirm]" on most releases; some builds ask "[yes/no]".
    let r = await this.readUntil(30_000, ["[confirm]", "[yes/no]"]);
    out += r.out;
    if (r.q === "[confirm]") await this.send("\r");
    else if (r.q === "[yes/no]") await this.sendLine("yes");
    if (r.q) {
      r = await this.readUntil(180_000);
      out += r.out;
    }
    const err = findError(out);
    if (err) throw new CliError(`Erasing the configuration failed: ${err}`, "rejected");
    // /force normally asks nothing; answer if this release still asks.
    this.buf = "";
    await this.sendLine("delete /force flash:vlan.dat");
    r = await this.readUntil(30_000, ["[confirm]", "[yes/no]"]).catch(() => ({ out: "", q: null }));
    out += r.out;
    if (r.q === "[confirm]") await this.send("\r");
    else if (r.q === "[yes/no]") await this.sendLine("yes");
    if (r.q) await this.readUntil(30_000).catch(() => undefined); // may not exist: ignore
    this.buf = "";
    await this.sendLine("reload");
    for (let i = 0; i < 4; i++) {
      r = await this.readUntil(60_000, ["[yes/no]", "[confirm]"]);
      out += r.out;
      if (r.q === "[yes/no]") await this.sendLine("no");
      else if (r.q === "[confirm]") {
        await this.send("\r");
        await settle(4000);
        return out;
      } else throw new CliError(`The switch did not reload: ${findError(r.out) ?? (r.out.trim() || "no confirmation asked")}`, "rejected");
    }
    throw new CliError("The switch kept asking questions during the reload.", "other");
  }

  /** End the console session so the next user must log in; true when the switch confirmed it. */
  static async logout(link: Link): Promise<boolean> {
    // Not logged in (login prompt, booting…): typing "end" / "exit" there would count as a
    // failed login, so there is nothing to do.
    const w = watchOf(link);
    if (w && !loggedIn(w.state) && w.state.kind !== "unknown") return true;
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const dec = new TextDecoder();
    let seen = "";
    const off = link.onData((d) => (seen += dec.decode(d, { stream: true })));
    try {
      await link.write(te.encode("\x03"));
      await pause(200);
      await link.write(te.encode("end\r"));
      await pause(300);
      seen = "";
      await link.write(te.encode("exit\r"));
      // Wait for the switch to confirm: a login prompt, the disconnect message or the baud-rate notice.
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        if (/user ?name:|username:|login:|password:|disconnect|terminated|press enter|press return/i.test(seen)) return true;
        await pause(100);
      }
      return false;
    } catch {
      return false;
    } finally {
      off();
    }
  }

  /**
   * Make sure the account set at the forced first login is in the startup config.
   * Saves the running config only when it is missing there.
   */
  async persistUser(username: string): Promise<"already" | "saved" | "failed"> {
    const inStartup = async () => {
      const out = await this.run("show startup-config | include username", 30_000);
      return new RegExp(`^\\s*username\\s+"?${username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?\\s`, "mi").test(out);
    };
    try {
      if (await inStartup()) return "already";
      await this.save();
      return (await inStartup()) ? "saved" : "failed";
    } catch {
      return "failed";
    }
  }

  /** Save the running config (Catalyst 1300 and IOS-XE). */
  async save(): Promise<void> {
    this.buf = "";
    await this.sendLine("copy running-config startup-config");
    let out = "";
    for (let i = 0; i < 4; i++) {
      const r = await this.readUntil(60_000, ["(y/n)", "[confirm]", "destination filename", "? [y"]);
      out += r.out;
      if (r.q === null) break;
      if (r.q === "(y/n)" || r.q === "? [y") await this.sendLine("Y");
      else await this.send("\r");
    }
    const err = findError(out);
    if (err) throw new CliError(`Saving the configuration failed: ${err}`);
  }

  async enable(login: Login) {
    if (this.prompt?.mode === "privileged") return;
    if (this.prompt?.mode === "config") {
      await this.sendLine("end");
      await this.readUntil(20_000);
      return;
    }
    await this.sendLine("enable");
    let tries = 0;
    for (;;) {
      const { q } = await this.readUntil(20_000, ["password:"]);
      if (q) {
        if (tries++ > 0) {
          await this.send("\r");
          await this.readUntil(20_000).catch(() => undefined);
          throw new CliError("The switch did not accept the password for enable mode.", "rejected");
        }
        await this.sendLine(login.password);
        continue;
      }
      // Privileged now, or a privilege-1 user that cannot enable: stay as is.
      return;
    }
  }

  async pagingOff() {
    if (this.prompt?.mode !== "privileged" && this.prompt?.mode !== "user") return;
    const out = await this.run("terminal length 0");
    if (findError(out)) await this.run("terminal datadump"); // Catalyst 1300
  }
}
