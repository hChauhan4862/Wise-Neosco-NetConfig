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

/**
 * A switch's own log message can be printed on top of its prompt, and the prompt is not
 * printed again ("sw(config)#02-Dec-2026 21:34:12 %TIMEMANAGE-N-CLOCKUPDATE: …" and then
 * nothing). True when the last non-empty line starts with a prompt followed by text.
 */
export function promptCovered(buf: string): boolean {
  const lines = buf.split("\n");
  if (lines[lines.length - 1].trim() !== "") return false;
  const last = [...lines].reverse().find((l) => l.trim() !== "");
  return !!last && /^[A-Za-z0-9._-]{1,64}(?:\(config[^)]*\))?[#>]\s*\S/.test(last.trim());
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

export class CliSession {
  private buf = "";
  private waiters: (() => void)[] = [];
  private closed: string | null = null;
  private offs: (() => void)[] = [];
  prompt: Prompt | null = null;
  private dec = new TextDecoder();
  /** Buffer length at the last Enter sent for a covered prompt (one nudge per message). */
  private coveredLen = -1;

  constructor(private link: Link) {
    this.offs.push(
      link.onData((d) => {
        this.buf += clean(this.dec.decode(d, { stream: true }));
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
    // Specific questions first: "enter new user name" also contains "user name:".
    const Q = [
      "initial configuration dialog",
      "[yes/no]",
      "press return",
      "new user name",
      "new username",
      "enter old password",
      "enter new password",
      "confirm new password",
      "change the password",
      "user name:",
      "username:",
      "login:",
      "password:",
    ] as const;
    const end = Date.now() + (o.timeoutMs ?? 120_000);
    let current: Login = o.login;
    let changed = false;
    let userSent = false;
    let blind = 0;
    let triesForCurrent = 0;
    let newUserSent = 0;
    let newPwSent = 0;
    let lastReply = "";
    let pwTyped = 0;
    let wasLoggedIn = false;
    const needReset = (): Login => {
      if (!o.reset)
        throw new CliError(
          "This switch forces a new username and password, but no credential is marked “Use for Reset”. Mark one in Credentials and connect again.",
          "no-reset",
        );
      const p = o.checkReset?.(o.reset);
      if (p) throw new CliError(`The reset credential “${o.reset.name}” does not meet the switch rules: ${p}`, "no-reset");
      return o.reset;
    };
    let nudges = 0;
    await this.send("\r");
    for (;;) {
      if (Date.now() > end) throw new CliError("The switch kept asking questions for too long.", "timeout");
      let r: { out: string; q: string | null };
      try {
        r = await this.readUntil(4000, Q);
      } catch (e) {
        if (e instanceof CliError && e.code === "timeout" && nudges < 6) {
          nudges++;
          // C1300 after a logout: "Console baud-rate auto detection is enabled,
          // press Enter twice to complete the detection process".
          if (/press enter twice/i.test(this.buf)) {
            this.buf = "";
            await this.send("\r");
            await new Promise((x) => setTimeout(x, 400));
          }
          await this.send("\r");
          continue;
        }
        if (e instanceof CliError && e.code === "timeout")
          throw new CliError("No answer from the switch. Check the cable, port and baud rate.", "timeout");
        throw e;
      }
      const fail = r.out
        .split("\n")
        .map((l) => l.trim())
        .reverse()
        .find((l) => /fail|invalid|bad |denied|incorrect|not match|does not meet|weak|rule/i.test(l));
      if (fail) lastReply = fail;
      switch (r.q) {
        case null:
          if (pwTyped === 0 && o.reauthenticate && !wasLoggedIn) {
            // Already logged in (an earlier session never logged out): log out first.
            wasLoggedIn = true;
            if (this.prompt?.mode === "config") {
              await this.sendLine("end");
              await this.readUntil(10_000);
            }
            await this.sendLine("exit");
            nudges = 0;
            userSent = false;
            blind = 0;
            continue;
          }
          break;
        case "initial configuration dialog":
        case "[yes/no]":
          await this.sendLine("no");
          continue;
        case "press return":
          await this.send("\r");
          continue;
        case "new user name":
        case "new username": {
          const reset = needReset();
          if (++newUserSent > 1)
            throw new CliError(`The switch did not accept the reset username “${reset.username}”${lastReply ? `: ${lastReply}` : ""}.`, "rejected");
          await this.sendLine(reset.username);
          continue;
        }
        case "enter old password":
          await this.sendLine(current.password);
          continue;
        case "enter new password": {
          const reset = needReset();
          pwTyped++;
          if (++newPwSent > 1)
            throw new CliError(`The switch did not accept the password of the reset credential “${reset.name}”${lastReply ? `: ${lastReply}` : ""}.`, "rejected");
          await this.sendLine(reset.password);
          continue;
        }
        case "confirm new password": {
          const reset = needReset();
          await this.sendLine(reset.password);
          changed = true;
          current = reset;
          triesForCurrent = 0;
          continue;
        }
        case "change the password":
          await this.sendLine("Y");
          continue;
        case "user name:":
        case "username:":
        case "login:":
          if (triesForCurrent >= 1)
            throw new CliError(
              `The switch rejected “${current.name}” (user ${current.username})${lastReply ? `: ${lastReply}` : ""}. Pick another credential and try again.`,
              "rejected",
            );
          blind = 0;
          userSent = true;
          await this.sendLine(current.username);
          continue;
        case "password:":
          if (!userSent && blind === 0) {
            // The wake-up Enter may have answered a pending "User Name:". Send an
            // empty password so the switch asks again, without spending a real one.
            blind++;
            await this.send("\r");
            continue;
          }
          if (!userSent && triesForCurrent >= 1)
            throw new CliError(
              `The switch rejected the password of “${current.name}”${lastReply ? `: ${lastReply}` : ""}. Pick another credential and try again.`,
              "rejected",
            );
          triesForCurrent++;
          pwTyped++;
          userSent = false;
          await this.sendLine(current.password);
          continue;
      }
      break;
    }
    await this.enable(current);
    await this.pagingOff();
    const persisted = changed && this.prompt?.mode === "privileged" ? await this.persistUser(current.username) : null;
    return { hostname: this.prompt?.host ?? "", mode: this.prompt?.mode ?? "user", credential: current, usedLogin: o.login, changed, persisted, verified: pwTyped > 0, wasLoggedIn };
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
