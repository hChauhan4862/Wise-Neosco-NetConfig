/** A scripted switch console for tests and the in-app demo. */
import { Emitter, type Link } from "./link";

export interface SimOptions {
  hostname?: string;
  /** Accounts on the switch. */
  users?: Record<string, string>;
  /** Catalyst 1300 factory state: cisco/cisco, then forced username+password change. */
  factory?: boolean;
  /** Password rules the switch enforces on a new password. */
  accept?: (user: string, pw: string) => boolean;
  /** Login lands in user mode (">") and needs enable. */
  userMode?: boolean;
  /** IOS-XE: "terminal length 0" works; C1300 needs "terminal datadump". */
  ios?: boolean;
  /** Console still logged in from an earlier session, as this user. */
  loggedInAs?: string;
  /** Console with no login configured: "exit" only returns to the prompt. */
  noLogin?: boolean;
  /** Text returned by "show running-config". */
  running?: string;
  /**
   * Still booting: these lines are printed one by one (every `bootMs`), keys are ignored
   * (and recorded as "boot:<key>"), then the C1300 baud-rate notice appears.
   */
  boot?: string[];
  bootMs?: number;
  /** Catalyst 1300: an empty username counts as a failed login ("press ENTER key to retry"). */
  emptyUserFails?: boolean;
  /** A log message overwrites the prompt after "clock timezone" (the prompt is not printed again). */
  coverPrompt?: boolean;
  /** C1300 console after a logout: needs Enter twice before "User Name:". */
  autobaud?: boolean;
}

type State = "user" | "pass" | "newuser" | "newpass" | "confirm" | "cli" | "autobaud" | "boot" | "retry";

export class SimSwitch implements Link {
  readonly kind = "sim" as const;
  readonly label = "Simulator";
  private data = new Emitter<Uint8Array>();
  private closed = new Emitter<string>();
  private state: State = "user";
  private line = "";
  private user = "";
  private newUser = "";
  private newPw = "";
  private priv = false;
  private enablePending = false;
  users: Record<string, string>;
  /** Accounts in the startup config (what survives a reboot). */
  startupUsers: string[];
  private confirmSave = false;
  private confirmReset = false;
  /** Set by "clock set" / "clock timezone". */
  clock: string | null = null;
  timezone: string | null = null;
  factoryResets = 0;
  /** Failed logins (wrong password, or an empty username where that counts). */
  failures = 0;
  /** Config mode level: "" (exec), "config", "config-if", "config-vlan". */
  private cfgMode = "";
  /** Lines received in configuration mode. */
  applied: string[] = [];
  log: string[] = [];
  private enc = new TextEncoder();

  constructor(private o: SimOptions = {}) {
    this.users = { ...(o.users ?? (o.factory ? { cisco: "cisco" } : { admin: "Adm1n#Pass" })) };
    this.startupUsers = o.factory ? [] : Object.keys(this.users);
    if (o.boot) {
      this.state = "boot";
      const lines = [...o.boot];
      const tick = () => {
        const l = lines.shift();
        if (l === undefined) {
          this.state = "autobaud";
          return this.out("\nConsole baud-rate auto detection is enabled, press Enter twice to complete the detection process\n\n");
        }
        this.out(`${l}\n`);
        setTimeout(tick, o.bootMs ?? 50);
      };
      setTimeout(tick, o.bootMs ?? 50);
    }
    if (o.loggedInAs) {
      this.state = "cli";
      this.user = o.loggedInAs;
      this.priv = true;
    }
  }

  onData(cb: (d: Uint8Array) => void) {
    return this.data.on(cb);
  }
  onClose(cb: (r: string) => void) {
    return this.closed.on(cb);
  }
  async close() {
    this.closed.emit("closed");
  }

  private out(s: string) {
    const bytes = this.enc.encode(s.replace(/\n/g, "\r\n"));
    setTimeout(() => this.data.emit(bytes), 1);
  }

  private get host() {
    return this.o.hostname ?? "switch";
  }

  private promptText() {
    if (this.state !== "cli") return "";
    if (this.cfgMode) return `\n${this.host}(${this.cfgMode})#`;
    return `\n${this.host}${this.priv ? "#" : ">"}`;
  }

  async write(d: Uint8Array | string) {
    const s = typeof d === "string" ? d : new TextDecoder().decode(d);
    for (const ch of s) {
      if (ch === "\r") {
        const l = this.line;
        this.line = "";
        this.handle(l);
      } else this.line += ch;
    }
  }

  private enters = 0;
  private handle(l: string) {
    this.log.push(`${this.state}:${l}`);
    if (this.state === "boot") return;
    switch (this.state) {
      case "retry":
        this.state = "user";
        return this.out("\n\nUser Name:");
      case "autobaud":
        if (++this.enters < 2) return this.out("\n\n\nUser Name:");
        this.enters = 0;
        this.state = "user";
        return this.out("\nDetected speed: 9600\n\nUser Name:");
      case "user":
        if (l === "" && this.o.emptyUserFails) {
          this.failures++;
          this.state = "retry";
          return this.out("\nauthentication failed\n\n\npress ENTER key to retry authentication\n");
        }
        if (l === "") return this.out("\nUser Name:");
        this.user = l;
        this.state = "pass";
        return this.out("\nPassword:");
      case "pass":
        if (this.users[this.user] !== undefined && this.users[this.user] === l) {
          if (this.o.factory && this.user === "cisco") {
            this.state = "newuser";
            return this.out("\nPlease change device default username AND password.\nChange of credentials is required.\nPlease note that the new password must comply to the following password complexity rules:\n\t1. The password must be at least 8 characters long.\n\t7. The password cannot contain a password that is part of a predefined list of breached or dictionary based passwords.\n\nEnter new username:");
          }
          this.state = "cli";
          this.priv = !this.o.userMode;
          return this.out(this.promptText());
        }
        this.state = "user";
        this.failures++;
        return this.out("\n% Authentication failed\n\nUser Name:");
      case "newuser":
        if (l === "" || l === "cisco") return this.out("\nInvalid username.\nEnter new username:");
        this.newUser = l;
        this.state = "newpass";
        return this.out("\nEnter new password:");
      case "newpass":
        if (this.o.accept && !this.o.accept(this.newUser, l)) {
          return this.out("\nPassword does not meet the complexity rules.\nEnter new password:");
        }
        this.newPw = l;
        this.state = "confirm";
        return this.out("\nConfirm new password:");
      case "confirm":
        if (l !== this.newPw) {
          this.state = "newpass";
          return this.out("\nPasswords do not match.\nEnter new password:");
        }
        delete this.users.cisco;
        this.users[this.newUser] = this.newPw;
        this.state = "user";
        return this.out("\nCredentials changed.\n\nUser Name:");
      case "cli":
        return this.command(l.trim());
    }
  }

  private command(c: string) {
    if (this.cfgMode) {
      if (c === "end") this.cfgMode = "";
      else if (c === "exit") this.cfgMode = this.cfgMode === "config" ? "" : "config";
      else if (/bogus/.test(c)) return this.out("\n% Invalid input detected at '^' marker." + this.promptText());
      else {
        this.applied.push(c);
        const u = /^username (\S+) privilege 15 (?:password|secret) (\S+)$/.exec(c);
        if (u) {
          if (this.o.accept && !this.o.accept(u[1], u[2])) return this.out("\nPassword does not meet the complexity rules." + this.promptText());
          this.users[u[1]] = u[2];
        }
        const nu = /^no username (\S+)$/.exec(c);
        if (nu) delete this.users[nu[1]];
        const tz = /^clock timezone (.+)$/.exec(c);
        if (tz) {
          this.timezone = tz[1];
          // Like the real switch: a log message lands on the prompt line, no prompt after it.
          if (this.o.coverPrompt)
            return this.out(`\n${this.host}(${this.cfgMode})#02-Dec-2026 21:34:12 %TIMEMANAGE-N-CLOCKUPDATE: System clock has been updated, Reason: Time-zone update\n\n`);
        }
        if (/^interface /.test(c)) this.cfgMode = "config-if";
        else if (c === "vlan database" || /^vlan \d+$/.test(c)) this.cfgMode = this.cfgMode === "config-vlan" ? "config-vlan" : c === "vlan database" ? "config-vlan" : "config-vlan";
        else if (/^ip dhcp pool/.test(c)) this.cfgMode = "dhcp-config";
      }
      return this.out(this.promptText());
    }
    if (c === "configure terminal" || c === "configure") {
      this.cfgMode = "config";
      return this.out(this.promptText());
    }
    if (c === "show running-config") return this.out(`\n${this.o.running ?? "hostname " + this.host}` + this.promptText());
    if (c === "show version" || c === "show inventory") return this.out(`\nPID: C1300-24XTS  VID: V01  SN: TEST123` + this.promptText());
    if (this.confirmSave) {
      this.confirmSave = false;
      if (c.toUpperCase() === "Y") this.startupUsers = Object.keys(this.users);
      return this.out(c.toUpperCase() === "Y" ? "\nCopy succeeded" + this.promptText() : this.promptText());
    }
    if (c === "show startup-config | include username")
      return this.out(this.startupUsers.map((u) => `\nusername ${u} password encrypted XYZ privilege 15`).join("") + this.promptText());
    if (c === "copy running-config startup-config") {
      this.confirmSave = true;
      return this.out("\nOverwrite file [startup-config].... (Y/N)[N] ?");
    }
    if (this.enablePending) {
      this.enablePending = false;
      if (c === this.users[this.user]) this.priv = true;
      else return this.out("\n% Bad secrets\n" + this.promptText());
      return this.out(this.promptText());
    }
    if (c === "enable") {
      if (this.priv) return this.out(this.promptText());
      this.enablePending = true;
      return this.out("\nPassword:");
    }
    if (c === "terminal length 0") {
      if (this.o.ios) return this.out(this.promptText());
      return this.out("\n% Invalid input detected at '^' marker.\n" + this.promptText());
    }
    if (c === "terminal datadump") return this.out(this.promptText());
    if (c === "exit" || c === "logout") {
      if (this.o.noLogin) return this.out("\n\nPress RETURN to get started." + this.promptText());
      this.priv = false;
      if (this.o.autobaud) {
        this.state = "autobaud";
        return this.out("\n%AAA-I-DISCONNECT: User CLI session for user x over console TERMINATED.\n\nConsole baud-rate auto detection is enabled, press Enter twice to complete the detection process\n\n");
      }
      this.state = "user";
      return this.out("\n\nUser Name:");
    }
    if (this.confirmReset) {
      this.confirmReset = false;
      if (c.toUpperCase() !== "Y") return this.out(this.promptText());
      // Back to the factory state: cisco / cisco and the forced change at the next login.
      this.users = { cisco: "cisco" };
      this.startupUsers = [];
      this.o = { ...this.o, factory: true, running: undefined };
      this.factoryResets++;
      this.state = "user";
      this.priv = false;
      return this.out("\nResetting device to factory defaults.\n\n*****  SYSTEM RESET  *****\n");
    }
    if (c === "reload factory-default") {
      this.confirmReset = true;
      return this.out("\nThis command will reset to factory default and reload all the units in the stack.\nDo you want to continue ? (Y/N)[Y] ");
    }
    const cs = /^clock set (\d\d:\d\d:\d\d \d{1,2} [A-Z][a-z]{2} \d{4})$/.exec(c);
    if (cs) {
      this.clock = cs[1];
      return this.out(this.promptText());
    }
    if (c === "show clock") return this.out(`\n${this.clock ?? "12:00:00 1 Dec 2026"} ${this.timezone ?? "UTC"}` + this.promptText());
    if (c === "") return this.out(this.promptText());
    return this.out(`\n% Unrecognized command\n${this.promptText()}`);
  }
}
