import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { MAX_HISTORY, Store, defaultHistoryLimit } from "../../core/store";
import { masterPasswordProblem, WrongPassword } from "../../core/vault";
import { isNative } from "../../platform/native";
import { capabilities } from "../../platform/links";
import { useApp } from "../state";
import { typeToConfirm } from "../dialog";
import { APP_NAME } from "../../core/excel";
import pkg from "../../../package.json";
import type { Usage } from "../../platform/kv";
import { useAppearance, type Appearance } from "../theme";
import { ShortcutList } from "../components/Shortcuts";
import { RELEASES_URL, autoCheckEnabled, checkForUpdate, installUpdate, setAutoCheck, useUpdate } from "../updates";
import { getActiveConnection } from "../connection";
import { confirmDialog } from "../dialog";
import {
  NATIVE_FILE_LIMIT,
  clearDebugLog,
  debugEnabled,
  debugUsage,
  exportDebugLog,
  onDebugChange,
  openDebugFolder,
  setDebugEnabled,
  type DebugUsage,
} from "../../platform/debuglog";
import { sessionHeader } from "../debugCapture";
import { fileStamp } from "../state";

const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;

/** One setting: label and explanation on the left, the control on the right. */
function Row({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-label">
        <b>{label}</b>
        {help && <small className="muted">{help}</small>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

function Section({ title, children, danger = false }: { title: string; children: ReactNode; danger?: boolean }) {
  return (
    <section className={`set-section card${danger ? " danger-zone" : ""}`}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function SettingsPage() {
  const app = useApp();
  const [where, setWhere] = useState("");
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [changing, setChanging] = useState(false);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);
  const [appearance, setAppearance] = useAppearance();
  const caps = capabilities();
  const here = isNative() ? "on this computer" : "in this browser";

  useEffect(() => {
    void app.store.kv.where().then(setWhere);
    if (!isNative()) void navigator.storage?.persisted?.().then(setPersisted);
    if (!isNative()) void navigator.storage?.estimate?.().then(setEstimate);
    void app.store.kv.usage().then(setUsage).catch(() => setUsage(null));
  }, [app.store, app.site?.updatedAt]);

  const num = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v) || min)));

  return (
    <div className="page settings">
      <Section title="Appearance">
        <Row label="Theme" help="Ocean colours, light or dark. System follows your computer's setting.">
          <div className="seg" role="radiogroup" aria-label="Theme">
            {(["system", "light", "dark"] as Appearance[]).map((a) => (
              <button key={a} role="radio" aria-checked={appearance === a} className={appearance === a ? "active" : ""} onClick={() => setAppearance(a)}>
                {a === "system" ? "System" : a === "light" ? "Light" : "Dark"}
              </button>
            ))}
          </div>
        </Row>
      </Section>

      {isNative() && <UpdatesSection />}

      <Section title="Security">
        <Row label="Password" help="Unlocks the app. Only the data key is re-encrypted when you change it; there is no way to recover a forgotten password.">
          {changing ? <ChangePassword onDone={() => setChanging(false)} /> : <button onClick={() => setChanging(true)}>Change password…</button>}
        </Row>
        <Row label="Lock when idle" help="The app locks after this many minutes without use. A reload within this time does not ask for the password. 0 = never.">
          <div className="with-unit">
            <input
              type="number"
              min={0}
              max={240}
              value={app.settings.autoLockMinutes}
              onChange={(e) => void app.setSettings({ ...app.settings, autoLockMinutes: num(e.target.value, 0, 240) })}
            />
            <span className="muted">minutes</span>
          </div>
        </Row>
        <Row label="Lock now" help="A connected console stays connected in the background.">
          <button onClick={app.lock}>Lock</button>
        </Row>
      </Section>

      <Section title="History & data">
        <Row
          label="Versions kept per site"
          help={`A version is saved before every change (History page); older ones are removed. Default ${defaultHistoryLimit()} ${isNative() ? "in the desktop app" : "in the browser"}.`}
        >
          <div className="with-unit">
            <input
              className="wide-num"
              type="number"
              min={1}
              max={MAX_HISTORY}
              value={app.settings.historyLimit}
              onChange={(e) => void app.setSettings({ ...app.settings, historyLimit: num(e.target.value, 1, MAX_HISTORY) })}
            />
            <span className="muted">versions</span>
          </div>
        </Row>
        <Row
          label="Storage"
          help={
            isNative()
              ? "An SQLite file on this computer."
              : persisted
                ? "The browser keeps this data permanently, unless you clear the site's data."
                : "The browser may remove this data when the disk is low or site data is cleared: export Excel regularly."
          }
        >
          <span className="set-value">{where}</span>
        </Row>
        <Row label="Data size" help="Everything this app has stored, encrypted. Versions are the History of all sites; fewer versions kept = less space.">
          {usage ? <UsageTable u={usage} estimate={estimate} /> : <span className="set-value">…</span>}
        </Row>
        <Row label="Encryption" help="Every record is encrypted; the key is wrapped with your password.">
          <span className="set-value">AES-256-GCM · PBKDF2-SHA256, 600 000 rounds</span>
        </Row>
      </Section>

      <Section title="Connections">
        <Row label="USB / serial console" help={caps.serial ? "Switch console over USB, USB-C or a USB-serial cable." : "Use Chrome or Edge on a computer, or the desktop app."}>
          <span className={`cap ${caps.serial ? "yes" : "no"}`}>{caps.serial ? "Available" : "Browser unsupported"}</span>
        </Row>
        <Row label="SSH" help={caps.ssh ? "To the switch management IP." : "Browsers cannot open direct network connections: use the desktop app."}>
          <span className={`cap ${caps.ssh ? "yes" : "no"}`}>{caps.ssh ? "Available" : "Browser unsupported"}</span>
        </Row>
        <Row label="Telnet" help={caps.telnet ? "Unencrypted; only where SSH is not set up yet." : "Desktop app only."}>
          <span className={`cap ${caps.telnet ? "yes" : "no"}`}>{caps.telnet ? "Available" : "Browser unsupported"}</span>
        </Row>
        {isNative() && <HostKeys />}
      </Section>

      <DebugSection />

      <Section title="Keyboard shortcuts">
        <div className="set-row" style={{ display: "block" }}>
          <ShortcutList />
        </div>
      </Section>

      <Section title="Danger zone" danger>
        <Row label="Erase everything" help={`Deletes all sites, credentials, history and the password ${here}. Export Excel first.`}>
          <button
            className="danger"
            onClick={async () => {
              if (!(await typeToConfirm("Delete all sites, credentials, history and the password? This cannot be undone.", "ERASE", { title: "Erase everything" }))) return;
              await Store.erase(app.store.kv);
              location.reload();
            }}
          >
            Erase all data
          </button>
        </Row>
      </Section>

      <p className="muted small set-about">
        {APP_NAME} {pkg.version} · {isNative() ? "Desktop" : "Web"} app
      </p>
    </div>
  );
}

function ChangePassword({ onDone }: { onDone: () => void }) {
  const app = useApp();
  const [old, setOld] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    const p = masterPasswordProblem(pw);
    if (p) return setErr(p);
    if (pw !== pw2) return setErr("The new passwords are different.");
    setBusy(true);
    try {
      await Store.changePassword(app.store.kv, old, pw);
      app.toast("Password changed.");
      onDone();
    } catch (e) {
      setErr(e instanceof WrongPassword ? "The current password is wrong." : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="set-form" onSubmit={(e) => void submit(e)}>
      <input type="password" placeholder="Current password" aria-label="Current password" value={old} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" autoFocus />
      <input type="password" placeholder="New password (8+ characters)" aria-label="New password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
      <input type="password" placeholder="Repeat new password" aria-label="Repeat new password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
      {err && <p className="error small">{err}</p>}
      <div className="actions left">
        <button className="primary" disabled={busy || !old || !pw}>
          {busy ? "Changing…" : "Change password"}
        </button>
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function HostKeys() {
  const app = useApp();
  const keys = Object.entries(app.settings.hostKeys);
  return (
    <Row label="SSH host keys" help="Saved at the first SSH connection to each switch. A changed key blocks the connection until you forget it here.">
      {keys.length === 0 ? (
        <span className="muted small">None yet</span>
      ) : (
        <ul className="hostkeys">
          {keys.map(([h, fp]) => (
            <li key={h}>
              <b>{h}</b> <code>{fp}</code>
              <button
                onClick={() => {
                  const next = { ...app.settings.hostKeys };
                  delete next[h];
                  void app.setSettings({ ...app.settings, hostKeys: next });
                }}
              >
                Forget
              </button>
            </li>
          ))}
        </ul>
      )}
    </Row>
  );
}

function UsageTable({ u, estimate }: { u: Usage; estimate: StorageEstimate | null }) {
  const g = (k: string) => u.groups[k] ?? { count: 0, bytes: 0 };
  const total = Object.values(u.groups).reduce((a, x) => a + x.bytes, 0);
  const other = total - g("site").bytes - g("hist").bytes;
  return (
    <table className="usage">
      <tbody>
        <tr>
          <td>
            {g("site").count} site{g("site").count === 1 ? "" : "s"}
          </td>
          <td>{fmtBytes(g("site").bytes)}</td>
        </tr>
        <tr>
          <td>{g("hist").count} versions (History)</td>
          <td>{fmtBytes(g("hist").bytes)}</td>
        </tr>
        <tr>
          <td>Settings and keys</td>
          <td>{fmtBytes(Math.max(0, other))}</td>
        </tr>
        <tr className="total">
          <td>Total</td>
          <td>{fmtBytes(total)}</td>
        </tr>
        {u.fileBytes !== undefined && (
          <tr>
            <td className="muted">Database file on disk</td>
            <td className="muted">{fmtBytes(u.fileBytes)}</td>
          </tr>
        )}
        {estimate?.usage !== undefined && (
          <tr>
            <td className="muted">Browser storage for this site{estimate.quota ? ` (of ${fmtBytes(estimate.quota)} allowed)` : ""}</td>
            <td className="muted">{fmtBytes(estimate.usage)}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

function DebugSection() {
  const app = useApp();
  const on = useSyncExternalStore(onDebugChange, debugEnabled);
  const [u, setU] = useState<DebugUsage | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => void debugUsage().then(setU).catch(() => setU(null));
  useEffect(() => {
    refresh();
    if (!on) return;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [on]);
  const save = async () => {
    setBusy(true);
    try {
      if (await exportDebugLog(`cisco-tool-debug_${fileStamp()}.log`)) app.toast("Debug log saved.");
    } catch (e) {
      app.toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const clear = async () => {
    if (!(await confirmDialog("Delete the whole debug log?", { title: "Clear debug log", okText: "Delete", danger: true }))) return;
    await clearDebugLog();
    refresh();
    app.toast("Debug log cleared.");
  };
  return (
    <Section title="Debug logs">
      <Row
        label="Record debug logs"
        help={
          <>
            Records everything: pages, clicks, choices, dialogs, messages, errors and all console traffic to and from the switch, so a problem can be replayed. Stored
            unencrypted {isNative() ? "on this computer" : "in this browser"}; known passwords and password fields are masked. Leave it off when not needed.
          </>
        }
      >
        <label className="check">
          <input type="checkbox" checked={on} onChange={(e) => setDebugEnabled(e.target.checked, sessionHeader())} /> On
        </label>
      </Row>
      <Row
        label="Size"
        help={
          isNative()
            ? `Files of up to ${fmtBytes(NATIVE_FILE_LIMIT)}; the oldest are deleted beyond ${fmtBytes(u?.limit ?? 0)} in total.`
            : `At most ${fmtBytes(u?.limit ?? 0)} in this browser; the oldest entries are dropped.`
        }
      >
        <span className="set-value">
          {u ? `${fmtBytes(u.bytes)} of ${fmtBytes(u.limit)}${u.files !== undefined ? ` · ${u.files} file${u.files === 1 ? "" : "s"}` : ""}` : "…"}
        </span>
      </Row>
      {isNative() && u?.folder && (
        <Row label="Folder" help="Where the log files are.">
          <span className="set-value" style={{ userSelect: "all" }}>
            {u.folder}
          </span>
        </Row>
      )}
      <Row label="Log file" help="Save everything recorded as one text file, to attach to a bug report. Check it for site names and addresses before sharing.">
        <div className="actions left">
          <button onClick={() => void save()} disabled={busy || !u?.bytes}>
            {busy ? "Saving…" : "Save log file…"}
          </button>
          {isNative() && <button onClick={() => void openDebugFolder().catch((e) => app.toast(String(e), "error"))}>Open folder</button>}
          <button className="danger" onClick={() => void clear()} disabled={!u?.bytes}>
            Clear
          </button>
        </div>
      </Row>
    </Section>
  );
}

function UpdatesSection() {
  const u = useUpdate();
  const [auto, setAuto] = useState(autoCheckEnabled);
  const install = async () => {
    const c = getActiveConnection();
    if (c && !(await confirmDialog(`${c.label} is logged out and disconnected before the app restarts.`, { title: "Update", okText: "Continue" }))) return;
    if (c) await c.disconnect();
    await installUpdate();
  };
  const status =
    u.kind === "checking"
      ? "Checking…"
      : u.kind === "none"
        ? `Up to date (checked ${new Date(u.checkedAt).toLocaleTimeString()}).`
        : u.kind === "available"
          ? `Version ${u.version} is available.`
          : u.kind === "downloading"
            ? `Downloading ${u.version}${u.total ? `: ${Math.round((u.done / u.total) * 100)}%` : "…"}`
            : u.kind === "ready"
              ? "Installed. Restarting…"
              : u.kind === "error"
                ? u.message
                : "Not checked yet.";
  return (
    <Section title="Updates">
      <Row label={`Version ${pkg.version}`} help={status}>
        {u.kind === "available" ? (
          <button className="primary" onClick={() => void install()}>
            Install {u.version} and restart
          </button>
        ) : (
          <button onClick={() => void checkForUpdate()} disabled={u.kind === "checking" || u.kind === "downloading" || u.kind === "ready"}>
            Check for updates
          </button>
        )}
      </Row>
      {u.kind === "available" && u.notes && (
        <div className="set-row" style={{ display: "block" }}>
          <pre className="cfg-text" style={{ maxHeight: 220, whiteSpace: "pre-wrap" }}>
            {u.notes}
          </pre>
        </div>
      )}
      <Row label="Check at start" help="Looks for a newer release on GitHub when the app opens. Updates are signed; only a package signed for this app is installed.">
        <label className="check">
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => {
              setAuto(e.target.checked);
              setAutoCheck(e.target.checked);
            }}
          />{" "}
          On
        </label>
      </Row>
      <Row label="Releases" help="All versions, with the installers for macOS, Windows and Linux.">
        <span className="set-value" style={{ userSelect: "all" }}>
          {RELEASES_URL}
        </span>
      </Row>
    </Section>
  );
}
