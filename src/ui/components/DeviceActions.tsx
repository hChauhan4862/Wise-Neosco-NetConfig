/**
 * The ▾ menu next to "Read config": advanced actions on the connected switch.
 *   Sync time        – set the device clock (and optionally its time zone) from this computer.
 *   Change login     – set a credential from the inventory on the device, prove it works,
 *                      then optionally delete the old user.             (app password)
 *   Remote access    – SSH server, SSH password login and Telnet, read from the device;
 *                      never turns off what the current connection uses.
 *   Factory reset    – erase the configuration and restart; the device comes back with
 *                      cisco / cisco and the app disconnects.            (app password)
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { CliSession, Login } from "../../core/cli/session";
import type { DeviceConfig } from "../../core/config/model";
import { factoryResetSteps, localZoneName, newLoginProblems, offsetLabel, parseTimezone, userCommand } from "../../core/cli/actions";
import { changeCredential, syncClock } from "../../core/cli/deviceOps";
import { parseRemote, remoteBlock, remoteCommands, remoteShowCommands, type RemoteState, type RemoteWanted } from "../../core/cli/remote";
import { Store } from "../../core/store";
import { debug } from "../../platform/debuglog";
import { useApp } from "../state";

export interface ReadInfo {
  running: string;
  cfg: DeviceConfig;
  identity: { model: string | null; serial: string | null; version: string | null };
}

type Dialog = "clock" | "login" | "reset" | "remote" | null;

export function DeviceActions({
  ready,
  read,
  login,
  credentials,
  run,
  reread,
  setBusyText,
  testLogin,
  downloadRunning,
  onCredentialChanged,
  onReset,
  note,
  via,
}: {
  /** How the app is connected (a change must not cut this connection). */
  via: "serial" | "ssh" | "telnet" | "sim";
  /** Logged in and the console is free. */
  ready: boolean;
  read: ReadInfo | null;
  /** The login used for this connection (null after a manual login). */
  login: Login | null;
  /** Inventory credentials (without the factory cisco / cisco). */
  credentials: Login[];
  run: (label: string, fn: (s: CliSession) => Promise<void>) => Promise<boolean>;
  reread: (s: CliSession) => Promise<void>;
  setBusyText: (t: string) => void;
  testLogin: (l: Login, s: CliSession) => Promise<void>;
  downloadRunning: () => Promise<void>;
  onCredentialChanged: (c: Login) => void;
  onReset: (host: string) => void;
  note: (t: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [clockReading, setClockReading] = useState<{ device: string; computer: Date } | null>(null);
  const openClock = async () => {
    setMenu(false);
    const ok = await run("Reading device time…", async (session) => {
      await session.ready();
      const output = await session.run("show clock", 15_000);
      const device = output.split("\n").find(line => /\b\d{1,2}:\d{2}:\d{2}\b/.test(line))?.trim();
      setClockReading({ device: device || "Unavailable", computer: new Date() });
    });
    if (ok) setDialog("clock");
  };
  const [remote, setRemote] = useState<RemoteState | null>(null);
  const readRemote = async (s: CliSession, running: string) => {
    const family = read!.cfg.family;
    await s.ready();
    const outputs: string[] = [];
    for (const c of remoteShowCommands(family)) outputs.push(await s.run(c, 20_000));
    const state = parseRemote(family, outputs, running);
    setRemote(state);
    return state;
  };
  const openRemote = async () => {
    setMenu(false);
    if (await run("Reading remote access…", async (s) => void (await readRemote(s, read!.running)))) setDialog("remote");
  };
  const box = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const enabled = ready && !!read;

  // The menu sits in <body> (the panel clips anything that sticks out), right-aligned to the
  // button and kept inside the window.
  useLayoutEffect(() => {
    if (!menu) return setPos(null);
    const place = () => {
      const b = box.current?.getBoundingClientRect();
      if (!b) return;
      const w = Math.min(280, window.innerWidth - 16);
      const h = pop.current?.offsetHeight ?? 200;
      const left = Math.max(8, Math.min(b.right - w, window.innerWidth - w - 8));
      const below = b.bottom + 4;
      const top = below + h > window.innerHeight - 8 ? Math.max(8, b.top - h - 4) : below;
      setPos({ top, left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", close, true);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", close, true);
    };
  }, [menu]);

  const open = (d: Dialog) => {
    setMenu(false);
    setDialog(d);
  };
  const host = read?.cfg.hostname ?? "the device";

  return (
    <div className="menu-wrap" ref={box}>
      <button
        className="primary split-more"
        aria-label="Advanced device actions"
        aria-haspopup="menu"
        aria-expanded={menu}
        title="Advanced: sync time, change login, factory reset"
        onClick={() => setMenu(!menu)}
      >
        ▾
      </button>
      {menu &&
        createPortal(
        <div className="menu" role="menu" ref={pop} style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? "visible" : "hidden" }}>
          {!enabled && <p className="menu-note muted small">{ready ? "Read the configuration first." : "Connect and log in first."}</p>}
          <button role="menuitem" disabled={!enabled} onClick={() => void openClock()}>
            <b>Sync time…</b>
            <span className="muted small">Set the device clock from this computer</span>
          </button>
          <button role="menuitem" disabled={!enabled} onClick={() => open("login")}>
            <b>Change login…</b>
            <span className="muted small">Username and password from Credentials</span>
          </button>
          <button role="menuitem" disabled={!enabled} onClick={() => void openRemote()}>
            <b>Remote access…</b>
            <span className="muted small">SSH, SSH password login and Telnet</span>
          </button>
          <hr />
          <button role="menuitem" className="menu-danger" disabled={!enabled} onClick={() => open("reset")}>
            <b>Factory reset…</b>
            <span className="muted small">Erase the configuration and restart</span>
          </button>
        </div>,
        document.body,
      )}
      {dialog === "clock" && read && clockReading && (
        <ClockDialog
          read={read}
          reading={clockReading}
          onClose={() => setDialog(null)}
          onRun={(setZone) => {
            setDialog(null);
            void run("Setting the clock…", async (s) => {
              const r = await syncClock(s, { family: read.cfg.family, setZone, switchZone: parseTimezone(read.running)?.minutesEast ?? 0 });
              note(`Clock set: ${r.clock || r.sent.at(-1)}`);
              if (setZone) await reread(s);
            });
          }}
        />
      )}
      {dialog === "login" && read && (
        <LoginDialog
          read={read}
          login={login}
          credentials={credentials}
          onClose={() => setDialog(null)}
          onRun={(next, remove) => {
            setDialog(null);
            void run("Changing the login…", async (s) => {
              const r = await changeCredential(s, { family: read.cfg.family, next, remove, testLogin, progress: setBusyText });
              onCredentialChanged(next);
              note(`Login on ${host} is now “${next.name}” (user ${next.username})${r.removed.length ? `; deleted ${r.removed.join(", ")}` : ""}`);
              await reread(s);
            });
          }}
        />
      )}
      {dialog === "remote" && read && remote && (
        <RemoteDialog
          read={read}
          state={remote}
          via={via}
          onClose={() => setDialog(null)}
          onRun={(commands, wanted) => {
            setDialog(null);
            void run("Changing remote access…", async (s) => {
              await s.configure(commands);
              await s.save();
              await reread(s);
              const now = await readRemote(s, read.running);
              const off = (["ssh", "sshPassword", "telnet"] as const).filter((k) => now[k] !== wanted[k]);
              note(
                off.length
                  ? `Remote access: the device did not take every change (${off.join(", ")} unchanged). Check its messages above.`
                  : `Remote access saved: SSH ${now.ssh ? "on" : "off"}${now.ssh ? `, password login ${now.sshPassword ? "on" : "off"}` : ""}, Telnet ${now.telnet ? "on" : "off"}.`,
              );
            });
          }}
        />
      )}
      {dialog === "reset" && read && (
        <ResetDialog
          read={read}
          onClose={() => setDialog(null)}
          onRun={async (backup) => {
            setDialog(null);
            if (backup) await downloadRunning();
            const ok = await run("Factory reset…", async (s) => {
              await s.factoryReset(read.cfg.family);
              note(`Factory reset sent to ${host}: it restarts with cisco / cisco`);
            });
            if (ok) onReset(host);
          }}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------ dialogs

function RemoteDialog({ read, state, via, onClose, onRun }: {
  read: ReadInfo;
  state: RemoteState;
  via: "serial" | "ssh" | "telnet" | "sim";
  onClose: () => void;
  onRun: (commands: string[], wanted: RemoteWanted) => void;
}) {
  const app = useApp();
  const [want, setWant] = useState<RemoteWanted>({ ssh: state.ssh, sshPassword: state.sshPassword, telnet: state.telnet });
  const family = read.cfg.family;
  const commands = remoteCommands(family, state, want, { running: read.running, domain: String(app.site?.info.domain ?? "") });
  const blocked = remoteBlock(via, want);
  const row = (key: keyof RemoteWanted, label: string, help: string, disabled = false) => (
    <tr>
      <th>{label}</th>
      <td className="muted small">{state[key] ? "On" : "Off"}</td>
      <td>
        <label className="check">
          <input
            className="clock-zone-toggle"
            type="checkbox"
            role="switch"
            checked={want[key]}
            disabled={disabled}
            onChange={(e) => setWant({ ...want, [key]: e.target.checked })}
          />
          {want[key] ? "On" : "Off"}
        </label>
        <div className="muted small">{help}</div>
      </td>
    </tr>
  );
  return (
    <Modal title="Remote access" onClose={onClose} onSubmit={() => commands.length && !blocked && onRun(commands, want)}>
      <p className="muted small">Read from {read.cfg.hostname ?? "the device"} just now. Only what you change is sent, then the configuration is saved.</p>
      <table className="grid compact kv remote-table">
        <thead>
          <tr>
            <th />
            <th>Now</th>
            <th>After</th>
          </tr>
        </thead>
        <tbody>
          {row("ssh", "SSH server", state.ssh && !state.hostKey ? "No host key yet: one is created." : "Encrypted logins on port 22.")}
          {row(
            "sshPassword",
            "SSH password login",
            want.ssh ? (want.sshPassword ? "Users log in with their username and password." : "Only users with a public key can log in over SSH. This app logs in with a password, so it cannot use SSH then.") : "Applies when SSH is on.",
            !want.ssh,
          )}
          {row("telnet", "Telnet server", want.telnet ? "Telnet sends passwords and everything else unencrypted: use it only on a trusted network." : "Unencrypted logins on port 23.")}
        </tbody>
      </table>
      {!want.ssh && !want.telnet && <p className="banner warn">With SSH and Telnet off, the device can only be managed with the console cable.</p>}
      {want.ssh && !want.sshPassword && !state.sshPubkey && (
        <p className="banner warn">No SSH public key login is set up on this device: nobody will be able to log in over SSH.</p>
      )}
      {blocked && <p className="banner bad">{blocked}</p>}
      {commands.length > 0 && !blocked && (
        <details className="remote-commands" open>
          <summary className="small">Commands to send ({commands.length})</summary>
          <pre>{commands.join("\n")}</pre>
        </details>
      )}
      <div className="actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button className="primary" disabled={!commands.length || !!blocked}>
          {commands.length ? "Apply and save" : "No changes"}
        </button>
      </div>
    </Modal>
  );
}

function Modal({ title, danger, children, onClose, onSubmit }: { title: string; danger?: boolean; children: ReactNode; onClose: () => void; onSubmit: () => void }) {
  return createPortal(
    <div className="modal-back dialog-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className={`modal card action-dialog${danger ? " danger" : ""}`}
        role="dialog"
        aria-label={title}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <h3>{title}</h3>
        {children}
      </form>
    </div>,
    document.body,
  );
}

function Identity({ read }: { read: ReadInfo }) {
  return (
    <table className="grid compact kv ident-table">
      <tbody>
        <tr>
          <th>Device</th>
          <td>
            <b>{read.cfg.hostname ?? "—"}</b> · {read.identity.model ?? "model?"} · SN {read.identity.serial ?? "?"}
          </td>
        </tr>
        <tr>
          <th>Users</th>
          <td>{read.cfg.users.join(", ") || "—"}</td>
        </tr>
      </tbody>
    </table>
  );
}

/** The app password, checked before a risky action runs. */
function useAdminPassword() {
  const app = useApp();
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const check = async (): Promise<boolean> => {
    setChecking(true);
    setErr(null);
    const ok = await Store.checkPassword(app.store.kv, pw);
    setChecking(false);
    debug("confirm", ok ? "app password accepted" : "wrong app password");
    if (!ok) setErr("That is not the app password.");
    return ok;
  };
  const field = (
    <label className="admin-pw">
      <span>App password (to confirm)</span>
      <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" autoFocus aria-invalid={!!err} />
      {err && <small className="error">{err}</small>}
    </label>
  );
  return { field, check, filled: pw.length > 0, checking };
}

function ClockDialog({ read, reading, onClose, onRun }: {
  read: ReadInfo;
  reading: { device: string; computer: Date };
  onClose: () => void;
  onRun: (zone: { name: string; minutesEast: number } | null) => void;
}) {
  const current = parseTimezone(read.running);
  const localOffset = -reading.computer.getTimezoneOffset();
  const different = (current?.minutesEast ?? 0) !== localOffset;
  const [syncZone, setSyncZone] = useState(different);
  const submit = () => {
    const now = new Date();
    onRun(different && syncZone ? { name: localZoneName(now) || "LOC", minutesEast: -now.getTimezoneOffset() } : null);
  };
  return (
    <Modal title="Sync device time" onClose={onClose} onSubmit={submit}>
      <table className="grid compact kv">
        <tbody>
          <tr><th>Device time</th><td>{reading.device}</td></tr>
          <tr><th>This computer</th><td>{reading.computer.toLocaleString()} ({offsetLabel(localOffset)})</td></tr>
          <tr>
            <th>Device time zone</th>
            <td>
              <div className="clock-zone">
                <span>{current ? `${current.name} (${offsetLabel(current.minutesEast)})` : "UTC"}</span>
                {different && <label className="check">
                  <input className="clock-zone-toggle" type="checkbox" role="switch" checked={syncZone} onChange={e => setSyncZone(e.target.checked)} />
                  Sync time zone
                </label>}
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <div className="actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button className="primary">
          Set time
        </button>
      </div>
    </Modal>
  );
}

function LoginDialog({
  read,
  login,
  credentials,
  onClose,
  onRun,
}: {
  read: ReadInfo;
  login: Login | null;
  credentials: Login[];
  onClose: () => void;
  onRun: (next: Login, remove: string[]) => void;
}) {
  const [name, setName] = useState(() => credentials.find((c) => c.name !== login?.name)?.name ?? credentials[0]?.name ?? "");
  const next = credentials.find((c) => c.name === name) ?? null;
  const problems = next ? newLoginProblems(read.cfg.family, next.username, next.password) : [];
  const current = login?.username ?? null;
  // Users that could be deleted once the new login works: the current one first.
  const others = useMemo(() => {
    const list = [...new Set([...(current ? [current] : []), ...read.cfg.users])];
    return next ? list.filter((u) => u !== next.username) : list;
  }, [current, read.cfg.users, next]);
  const [remove, setRemove] = useState<Set<string>>(new Set());
  const admin = useAdminPassword();
  const submit = async () => {
    if (!next || problems.length || !(await admin.check())) return;
    onRun(next, [...remove].filter((u) => others.includes(u)));
  };
  return (
    <Modal title={`Change login on ${read.cfg.hostname ?? "the device"}`} onClose={onClose} onSubmit={() => void submit()}>
      <Identity read={read} />
      {credentials.length === 0 ? (
        <p className="banner warn">Add a credential under Inventory → Credentials first.</p>
      ) : (
        <label>
          <span>New login (from Credentials)</span>
          <select value={name} onChange={(e) => setName(e.target.value)}>
            {credentials.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} (user {c.username})
              </option>
            ))}
          </select>
        </label>
      )}
      {next && problems.length > 0 && (
        <div className="banner bad">
          <span>
            The device would refuse this password: {problems[0]} Change it under Inventory → Credentials.
          </span>
        </div>
      )}
      {next && current && next.username === current && <p className="muted small">Same username as now ({current}): only the password changes.</p>}
      {next && others.length > 0 && (
        <fieldset className="remove-users">
          <legend>
            {current && next.username !== current
              ? `The device now logs in as “${current}”. Delete it once “${next.username}” works?`
              : "Delete other users once the new login works?"}
          </legend>
          {others.map((u) => (
            <label key={u} className="check">
              <input
                type="checkbox"
                checked={remove.has(u)}
                onChange={() => setRemove((x) => (x.has(u) ? (x.delete(u), new Set(x)) : new Set(x).add(u)))}
              />{" "}
              Delete user <b>{u}</b>
              {u === current ? " (logged in now)" : ""}
            </label>
          ))}
        </fieldset>
      )}
      {next && (
        <>
          <p className="muted small">
            Steps: set the user, save, log in with it to test (a serial console logs out and back in; SSH / Telnet open a second connection), then delete the ticked users
            and save. If the test login fails nothing is deleted.
          </p>
          <pre className="cmds">
            {[
              "configure terminal",
              ` ${userCommand(read.cfg.family, next.username, "••••")}`,
              "end",
              "copy running-config startup-config",
              `! log in as ${next.username}`,
              ...[...remove].filter((u) => others.includes(u)).map((u) => `no username ${u}`),
            ].join("\n")}
          </pre>
        </>
      )}
      {admin.field}
      <div className="actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button className="primary" disabled={!next || problems.length > 0 || !admin.filled || admin.checking}>
          {admin.checking ? "Checking…" : "Change login"}
        </button>
      </div>
    </Modal>
  );
}

function ResetDialog({ read, onClose, onRun }: { read: ReadInfo; onClose: () => void; onRun: (backup: boolean) => void }) {
  const [backup, setBackup] = useState(true);
  const admin = useAdminPassword();
  const submit = async () => {
    if (await admin.check()) onRun(backup);
  };
  return (
    <Modal title={`Factory reset ${read.cfg.hostname ?? "the device"}`} danger onClose={onClose} onSubmit={() => void submit()}>
      <Identity read={read} />
      <div className="banner bad">
        <span>
          Erases the <b>whole configuration</b> (VLANs, ports, IP addresses, users) and restarts the device. It comes back with the factory login <b>cisco / cisco</b>;
          the app disconnects and does not log in again or set a new login.
        </span>
      </div>
      <pre className="cmds">{factoryResetSteps(read.cfg.family).join("\n")}</pre>
      <label className="check">
        <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} /> Download the running configuration first
      </label>
      {admin.field}
      <div className="actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button className="danger" disabled={!admin.filled || admin.checking}>
          {admin.checking ? "Checking…" : "Reset device"}
        </button>
      </div>
    </Modal>
  );
}
