import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CliSession, CliError, type Login, type LoginPolicy } from "../../core/cli/session";
import { baudOrder, openAutoBaud, type Link } from "../../core/cli/link";
import { ConsoleWatch, describeState, loggedIn as isLoggedIn, needsLogin, type ConsoleState } from "../../core/cli/console";
import { LoginAsk, type Ask } from "../components/LoginAsk";
import { DEFAULT_CREDENTIAL, isDefaultCredentialName, normKey, type Row } from "../../core/schema";
import {
  capabilities,
  listPorts,
  onWebPortsChanged,
  openSerial,
  openSsh,
  openTelnet,
  requestWebPort,
  type PortInfo,
} from "../../platform/links";
import { saveFile } from "../../platform/native";
import { fileStamp, safeName, useApp } from "../state";
import { getParam, setParams, useFlag, useParam } from "../url";
import { setActiveConnection } from "../connection";
import { Terminal, type TerminalHandle } from "../components/Terminal";
import { MOD } from "../shortcuts";
import { DeviceConfigPanel, type DeviceInfo } from "../components/DeviceConfigPanel";
import { sameModel } from "../../core/config/compare";
import { debug } from "../../platform/debuglog";
import { familyOf } from "../../core/config/intended";

type Method = "serial" | "ssh" | "telnet";
type Status = { kind: "idle" | "busy" | "ok" | "warn" | "error" | "closed"; text: string };

const BAUD_CHOICES = ["auto", "9600", "115200", "38400", "19200", "57600"];

export function ConnectPage({ visible = true }: { visible?: boolean }) {
  const app = useApp();
  const site = app.site!;
  const caps = capabilities();
  // The built-in "default" (cisco/cisco) is always first.
  const creds = [DEFAULT_CREDENTIAL, ...site.tables.credentials];
  const switches = site.tables.switches;
  const reset = creds.find((c) => c.reset === true) ?? null;

  // Every choice lives in the URL, so a reload comes back to the same form.
  const [methodParam, setMethod] = useParam("method", "serial");
  const method = (["serial", "ssh", "telnet"].includes(methodParam) ? methodParam : "serial") as Method;
  const [switchName] = useParam("sw", "");
  const [credParam, setCredName] = useParam("cred", "");
  // "" = ask when the device asks for a login (a popup), else that credential is used automatically.
  const credName = creds.some((c) => c.name === credParam) ? credParam : "";
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [portParam, setPortParam] = useParam("port", "");
  const portId = portParam;
  const setPortId = (v: string | ((cur: string) => string)) => setPortParam(typeof v === "function" ? v(getParam("port") ?? "") : v);
  const [baud, setBaud] = useParam("baud", "auto");
  const [host, setHost] = useParam("host", "");
  const [tcpPort, setTcpPort] = useParam("tport", "");
  const [autoLogin, setAutoLogin] = useFlag("autologin", true);
  // After an automatic login, read the running configuration straight away.
  const [autoRead, setAutoRead] = useFlag("autoread", true);
  const [readRequest, setReadRequest] = useState(0);
  const [link, setLinkState] = useState<Link | null>(null);
  const linkRef = useRef<Link | null>(null);
  const setLink = (l: Link | null) => {
    linkRef.current = l;
    setLinkState(l);
    setActiveConnection(l ? { label: `${switchName || l.label} (${l.label})`, link: l, disconnect: async () => void (await disconnectRef.current()) } : null);
  };
  const disconnectRef = useRef<() => Promise<unknown>>(async () => null);
  const [interactive, setInteractive] = useState(false);
  // Whether the app is driving the console (config panel).
  const [panelBusy, setPanelBusy] = useState(false);
  const [status, setStatusState] = useState<Status>({ kind: "idle", text: "Not connected." });
  const setStatus = (s: Status) => {
    debug("status", `${s.kind}: ${s.text}`);
    setStatusState(s);
  };
  // The login that worked for this connection (for "Change login"); null after a manual login.
  const [loggedIn, setLoggedIn] = useState<Login | null>(null);
  const term = useRef<TerminalHandle>(null);
  const cleanup = useRef<(() => void)[]>([]);
  // What the console shows (login prompt, booting, logged in…), for the whole connection.
  const watchRef = useRef<ConsoleWatch | null>(null);
  // The popup asking for a credential (or a new login), and how to answer it.
  const [ask, setAskState] = useState<Ask | null>(null);
  const askRef = useRef<Ask | null>(null);
  const setAsk = (a: Ask | null) => {
    askRef.current = a;
    setAskState(a);
  };
  // Used without asking when the device asks again on this connection (it logged out or restarted).
  const lastGood = useRef<Login | null>(null);
  const loginGen = useRef(0);
  const loginRunning = useRef(false);
  const panelBusyRef = useRef(false);
  panelBusyRef.current = panelBusy;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  // The connected switch as it describes itself (after the configuration is read). The
  // inventory switch is picked only then, from the switches of that model; ?sw=… from
  // Overview / Topology before connecting is just a hint.
  const [device, setDevice] = useState<DeviceInfo | null>(null);

  // Arriving with a switch: fill in its management address (for SSH / Telnet).
  const onSwitch = (name: string) => {
    const sw = switches.find((s) => normKey(s.name) === normKey(name));
    setParams({ sw: sw ? String(sw.name) : name || null, host: sw?.mgmtIp ? String(sw.mgmtIp) : getParam("host") });
  };

  // Arriving with ?sw=… (e.g. from Overview or Topology): fill in that switch's details.
  const lastSw = useRef<string | null>(null);
  useEffect(() => {
    if (!visible || linkRef.current || switchName === lastSw.current) return;
    lastSw.current = switchName;
    if (switchName) onSwitch(switchName);
  }, [switchName, visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshPorts = useCallback(async () => {
    if (!caps.serial) return;
    try {
      const list = await listPorts();
      setPorts(list);
      setPortId((cur) => (list.some((p) => p.id === cur) ? cur : (list.find((p) => p.switchUsb) ?? list[0])?.id ?? ""));
    } catch (e) {
      setStatus({ kind: "error", text: (e as Error).message });
    }
  }, [caps.serial]);

  useEffect(() => {
    void refreshPorts();
    if (caps.native) {
      const t = setInterval(() => void refreshPorts(), 2000);
      return () => clearInterval(t);
    }
    return onWebPortsChanged(() => void refreshPorts());
  }, [refreshPorts, caps.native]);

  useEffect(() => () => void disconnect(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const credential = (name: string): Login | null => {
    const c = creds.find((x) => x.name === name);
    return c ? { name: String(c.name), username: String(c.username ?? ""), password: String(c.password ?? "") } : null;
  };

  /** `logout: false` when the switch is restarting anyway (after a factory reset). */
  const disconnect = async (logout = true) => {
    // Stop a login in progress and close its popup.
    loginGen.current++;
    askRef.current?.resolve(null);
    setAsk(null);
    lastGood.current = null;
    for (const f of cleanup.current) f();
    cleanup.current = [];
    const l = linkRef.current;
    setLink(null);
    setInteractive(false);
    setLoggedIn(null);
    // Forget the switch: what was read and which inventory switch it was.
    setDevice(null);
    if (getParam("sw")) setParams({ sw: null });
    const w = watchRef.current;
    watchRef.current = null;
    if (!l) {
      w?.dispose();
      return null;
    }
    // A serial console stays logged in after the cable is closed: log out first, but only
    // when it is logged in (at a login prompt, "end" / "exit" would count as a failed login).
    const st = w?.state;
    const needed = logout && l.kind === "serial" && (!st || isLoggedIn(st) || st.kind === "unknown");
    const loggedOut = needed ? await CliSession.logout(l) : null;
    w?.dispose();
    await l.close().catch(() => undefined);
    return loggedOut;
  };

  disconnectRef.current = disconnect;

  /** Ask the person (popup on the Connect page). */
  const askUser = <T,>(make: (resolve: (v: T) => void) => Ask): Promise<T> =>
    new Promise<T>((resolve) => {
      const a = make((v) => {
        if (askRef.current === a) setAsk(null);
        resolve(v);
      });
      setAsk(a);
      if (!visibleRef.current) app.toast("The device asks for a login: open Connect.");
    });

  const connect = async () => {
    await disconnect();
    let login = credName ? credential(credName) : null;
    // SSH logs in while connecting: ask first.
    if (method === "ssh" && !login) {
      const r = await askUser<{ l: Login | null }>((resolve) => ({ kind: "login", rejected: null, reason: null, resolve: (l) => resolve({ l }) }));
      if (!r.l) return;
      login = r.l;
    }
    setStatus({ kind: "busy", text: "Opening the connection…" });
    let l: Link;
    let seen: Uint8Array = new Uint8Array();
    try {
      ({ link: l, seen } = await open(login));
    } catch (e) {
      return setStatus({ kind: "error", text: (e as Error).message || String(e) });
    }
    // What the switch printed while the baud rate was found is shown and used (a login prompt on screen).
    term.current?.feed(seen);
    const seedText = new TextDecoder().decode(seen);
    watchRef.current = new ConsoleWatch(l, seedText);
    cleanup.current.push(term.current!.attach(l));
    cleanup.current.push(
      l.onClose((reason) => {
        loginGen.current++;
        askRef.current?.resolve(null);
        setAsk(null);
        watchRef.current?.dispose();
        watchRef.current = null;
        setInteractive(false);
        setLoggedIn(null);
        setLink(null);
        setDevice(null);
        if (getParam("sw")) setParams({ sw: null });
        setStatus({ kind: "closed", text: `Disconnected: ${reason}` });
      }),
    );
    setLink(l);
    // Typing is always possible: the app waits while you type.
    setInteractive(true);
    term.current?.note(`Connected ${l.label}`);
    if (!autoLogin) {
      setStatus({ kind: "ok", text: `Connected ${l.label}. Type in the console.` });
      term.current?.focus();
      return;
    }
    // Later login prompts on this connection (the switch logged out or restarted): log in again.
    const w = watchRef.current;
    cleanup.current.push(
      w.onChange((st) => {
        if (needsLogin(st) && !loginRunning.current && !panelBusyRef.current && linkRef.current === l) void runLogin(l, "", login, false);
      }),
    );
    await runLogin(l, seedText, login, true);
  };

  /**
   * Log in by reacting to what the console shows: waits while the switch boots, asks which
   * credential to use when it asks for a login (or uses the one chosen on the form), and
   * asks to confirm a new login when the switch forces one.
   */
  const runLogin = async (l: Link, seed: string, fixed: Login | null, first: boolean) => {
    if (loginRunning.current) return;
    loginRunning.current = true;
    const gen = ++loginGen.current;
    const session = new CliSession(l);
    let fixedUsed = false;
    let again = true;
    const loginKinds: ConsoleState["kind"][] = ["username", "password", "new-username", "new-password", "confirm-password"];
    const policy: LoginPolicy = {
      seed,
      // A serial console still logged in from earlier is logged out first, so the login is really tested.
      reauthenticate: first && l.kind === "serial",
      userActive: () => watchRef.current?.userActive() ?? false,
      cancelled: () => loginGen.current !== gen || linkRef.current !== l,
      onState: (st) => {
        if (loginKinds.includes(st.kind)) return;
        const warn = st.kind === "locked-out" || st.kind === "boot-menu";
        if (st.kind === "cli" || st.kind === "cli-covered") return;
        setStatus({ kind: warn ? "warn" : "busy", text: describeState(st) });
      },
      credential: async ({ rejected, reason }) => {
        if (!rejected) {
          if (lastGood.current) return lastGood.current;
          if (fixed && !fixedUsed) {
            fixedUsed = true;
            setStatus({ kind: "busy", text: `Logging in with “${fixed.name}”…` });
            return fixed;
          }
        } else if (lastGood.current?.name === rejected.name) lastGood.current = null;
        setStatus({
          kind: "warn",
          text: rejected ? `“${rejected.name}” was refused. Choose another credential, or type it in the console.` : "The device asks for a login: choose a credential, or type it in the console.",
        });
        const r = await askUser<{ l: Login | null; again: boolean }>((resolve) => ({
          kind: "login",
          rejected,
          reason,
          resolve: (x, a) => resolve({ l: x, again: a ?? true }),
        }));
        again = r.again;
        if (!r.l) setStatus({ kind: "ok", text: "Type the username and password in the console. The app waits." });
        else setStatus({ kind: "busy", text: `Logging in with “${r.l.name}”…` });
        return r.l;
      },
      newCredential: async ({ step, rejected, keepUsername }) => {
        setStatus({ kind: "warn", text: "The device requires a new username and password: confirm the login to set." });
        const r = await askUser<Login | null>((resolve) => ({ kind: "new", step, rejected, keepUsername, resolve }));
        if (!r) setStatus({ kind: "ok", text: "Type the new username and password in the console. The app waits." });
        else setStatus({ kind: "busy", text: `Setting “${r.name}” (user ${r.username}) on the switch…` });
        return r;
      },
    };
    try {
      const r = await session.loginWith(policy);
      if (r.verified && again) lastGood.current = r.credential;
      setLoggedIn(r.manual || !r.credential.name ? null : r.credential);
      const host = r.hostname || "the switch";
      const parts = r.changed
        ? [
            `Logged in to ${host}. The device required a new username and password, so “${r.credential.name}” (user ${r.credential.username}) was set on it.`,
            r.persisted === "saved"
              ? "The configuration was saved, so the new login survives a reboot."
              : r.persisted === "already"
                ? "The new login is already in the saved configuration."
                : "Warning: the new login could not be confirmed in the saved configuration. Run “copy running-config startup-config” before rebooting.",
          ]
        : r.manual
          ? [`Logged in to ${host} (${r.mode} mode), typed in the console.`]
          : r.verified
            ? [
                r.wasLoggedIn ? "The console was still logged in from an earlier session, so the app logged it out first." : "",
                `Logged in to ${host} (${r.mode} mode) with “${r.credential.name}”.`,
              ]
            : [`${host} gave a prompt without asking for a username or password (no console login is set on it).`];
      const kind = r.changed ? (r.persisted === "failed" ? "error" : "ok") : r.verified || r.manual ? "ok" : "warn";
      setStatus({ kind, text: parts.filter(Boolean).join(" ") });
      term.current?.note(
        r.changed
          ? `First login done: switch now uses “${r.credential.name}”`
          : r.manual
            ? "Logged in (typed in the console)"
            : r.verified
              ? `Logged in as ${r.credential.username}`
              : "No login was asked",
      );
      term.current?.focus();
      if (autoRead) {
        setReadRequest((n) => n + 1);
      }
    } catch (e) {
      if (loginGen.current !== gen || linkRef.current !== l || (e instanceof CliError && e.code === "closed")) return;
      const msg = e instanceof CliError ? e.message : `Login stopped: ${(e as Error).message}`;
      setStatus({ kind: "error", text: `${msg} The console stays open for manual use.` });
      term.current?.note(`Automatic login stopped: ${msg} You can type in the console.`);
    } finally {
      session.detach();
      loginRunning.current = false;
    }
  };

  const open = async (login: Login | null): Promise<{ link: Link; seen: Uint8Array }> => {
    const none = new Uint8Array();
    if (method === "serial") {
      if (!portId) throw new Error(caps.native ? "No serial port found. Plug in the console cable." : "Click “Add port…” and choose the console cable first.");
      const p = ports.find((x) => x.id === portId);
      if (baud !== "auto") return { link: await openSerial(portId, Number(baud)), seen: none };
      if (p?.switchUsb) return { link: await openSerial(portId, 115200), seen: none }; // the switch's own USB console ignores the rate
      setStatus({ kind: "busy", text: "Finding the baud rate…" });
      // The rate that worked last time on this port first: fewer characters sent at a wrong rate.
      const key = `cisco-tool.baud:${portId}`;
      let remembered: number | null = null;
      try {
        remembered = Number(localStorage.getItem(key)) || null;
      } catch {
        /* storage blocked */
      }
      const r = await openAutoBaud((b) => openSerial(portId, b), baudOrder(remembered));
      if (!r.answered) term.current?.note(`No readable answer yet; using ${r.baud} baud`);
      else
        try {
          localStorage.setItem(key, String(r.baud));
        } catch {
          /* storage blocked */
        }
      return { link: r.link, seen: r.seen };
    }
    if (!host.trim()) throw new Error("Enter the switch IP address or name.");
    if (method === "telnet") return { link: await openTelnet(host.trim(), Number(tcpPort) || 23), seen: none };
    const known = app.settings.hostKeys[host.trim()] ?? null;
    const r = await openSsh(host.trim(), Number(tcpPort) || 22, login!.username, login!.password, known);
    if (!known && r.fingerprint) {
      await app.setSettings({ ...app.settings, hostKeys: { ...app.settings.hostKeys, [host.trim()]: r.fingerprint } });
      term.current?.note(`New SSH host key for ${host.trim()} saved: ${r.fingerprint}`);
    }
    return { link: r.link, seen: none };
  };

  /** Prove that `login` works on the connected switch (before an old user is deleted). */
  const testLogin = async (login: Login, s: CliSession) => {
    const l = linkRef.current;
    if (!l) throw new Error("Not connected.");
    if (l.kind === "serial" || l.kind === "sim") {
      await s.relogin(l, login);
      return;
    }
    // SSH / Telnet: a second connection, closed again right away.
    const h = host.trim();
    if (l.kind === "ssh") {
      const r = await openSsh(h, Number(tcpPort) || 22, login.username, login.password, app.settings.hostKeys[h] ?? null);
      await r.link.close();
      return;
    }
    const t = await openTelnet(h, Number(tcpPort) || 23);
    const ts = new CliSession(t);
    try {
      const r = await ts.login({ login, reset: null });
      if (!r.verified) throw new Error("the switch did not ask for a login");
    } finally {
      ts.detach();
      await CliSession.logout(t).catch(() => false);
      await t.close().catch(() => undefined);
    }
  };

  const credentialChanged = (c: Login) => {
    setLoggedIn(c);
    setCredName(c.name);
    setStatus({ kind: "ok", text: `The switch login is now “${c.name}” (user ${c.username}). It is also picked for the next connection.` });
  };

  const afterReset = (h: string) => {
    // The switch comes back with the factory cisco / cisco login: pick the built-in default.
    setCredName(String(DEFAULT_CREDENTIAL.name));
    void disconnect(false).then(() =>
      setStatus({
        kind: "warn",
        text: `${h} is resetting to factory default and restarting. Connect again (now is fine: the app waits while it starts). It logs in with cisco / cisco and asks you to confirm the new login the switch requires.`,
      }),
    );
  };

  /** Clear the console and its log; when connected, ask the switch for a fresh prompt. */
  const clearConsole = () => {
    if (panelBusy) return;
    term.current?.clear();
    // A fresh prompt only when logged in: at a login prompt an Enter counts as a failed login.
    const st = watchRef.current?.state;
    if (linkRef.current && interactive && st && isLoggedIn(st)) void linkRef.current.write("\r").catch(() => undefined);
    term.current?.focus();
  };

  const saveLog = async () => {
    const text = term.current?.log() ?? "";
    await saveFile(`${safeName(switchName || "console")}_${fileStamp()}.log`, new TextEncoder().encode(text), "text/plain");
  };

  const methodSupported = method === "serial" ? caps.serial : method === "ssh" ? caps.ssh : caps.telnet;
  const connected = !!link;

  // Switch picker: name + model, core switches first, then by location; the search matches
  // name, model, location or IP (every word must match somewhere).
  const [find, setFind] = useState("");
  /** Can this inventory switch be the connected one? Same model (or, without a model, same command family). */
  const fits = useCallback(
    (sw: Row) => {
      if (!device) return false;
      if (device.model && sw.model) return sameModel(device.model, String(sw.model));
      return familyOf(sw.model) === device.family;
    },
    [device],
  );
  const groups = useMemo(() => {
    type Item = { name: string; model: string; location: string; ip: string; role: string; fits: boolean; match: string };
    const rows: Item[] = switches
      .map((s) => ({
        name: String(s.name ?? ""),
        model: String(s.model ?? ""),
        location: String(s.location ?? ""),
        ip: String(s.mgmtIp ?? ""),
        role: String(s.role ?? ""),
        fits: fits(s),
        match:
          device?.serial && s.serial && String(s.serial).trim().toUpperCase() === device.serial.trim().toUpperCase()
            ? "serial matches"
            : device?.hostname && normKey(s.name) === normKey(device.hostname)
              ? "hostname matches"
              : "",
      }))
      .filter((s) => s.name)
      .filter((s) => {
        const words = find.toLowerCase().split(/\s+/).filter(Boolean);
        const hay = `${s.name} ${s.model} ${s.location} ${s.ip}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    const byName = (a: Item, b: Item) => a.name.localeCompare(b.name, undefined, { numeric: true });
    const core = rows.filter((s) => s.role === "Core L3").sort(byName);
    const rest = rows.filter((s) => s.role !== "Core L3");
    const locations = [...new Set(rest.map((s) => s.location || "No location"))].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
    const out: { label: string; items: Item[]; dim?: boolean }[] = [];
    if (device) {
      // Connected: the switches of this model first (best matches on top), the rest greyed out.
      const ok = rows.filter((r) => r.fits).sort((a, b) => Number(!!b.match) - Number(!!a.match) || byName(a, b));
      const no = rows.filter((r) => !r.fits).sort(byName);
      out.push({ label: device.model ? `${device.model} – can be this switch` : "Same command family – can be this switch", items: ok });
      if (no.length) out.push({ label: "Other models", items: no, dim: true });
      return out;
    }
    if (core.length) out.push({ label: "Core / L3 switches", items: core });
    for (const loc of locations) out.push({ label: loc, items: rest.filter((s) => (s.location || "No location") === loc).sort(byName) });
    return out;
  }, [switches, find, device, fits]);

  // Picking is possible once the connected switch has identified itself.
  const pick = (name: string) => {
    if (!device || !link || panelBusy) return;
    const sw = switches.find((x) => normKey(x.name) === normKey(name));
    if (!sw || !fits(sw)) return;
    setParams({ sw: String(sw.name) });
  };
  // After a read: pick the switch automatically when the serial number or hostname matches,
  // or the hint from Overview / Topology fits; a picked switch that does not fit is dropped.
  const hint = useRef("");
  useEffect(() => {
    if (!link) hint.current = switchName;
  }, [switchName, link]);
  useEffect(() => {
    if (!device || !link) return;
    const ok = switches.filter(fits);
    const cur = ok.find((x) => normKey(x.name) === normKey(switchName));
    if (cur) return;
    const bySerial = device.serial ? ok.find((x) => x.serial && String(x.serial).trim().toUpperCase() === device.serial!.trim().toUpperCase()) : undefined;
    const byHost = device.hostname ? ok.find((x) => normKey(x.name) === normKey(device.hostname)) : undefined;
    const byHint = hint.current ? ok.find((x) => normKey(x.name) === normKey(hint.current)) : undefined;
    const auto = bySerial ?? byHost ?? byHint;
    setParams({ sw: auto ? String(auto.name) : null });
    if (auto) term.current?.note(`${auto.name} picked (${bySerial ? "serial number" : byHost ? "hostname" : "chosen before connecting"} matches)`);
  }, [device]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = groups.reduce((n, g) => n + g.items.length, 0);
  const selectedKey = normKey(switchName);

  return (
    <section className="page connect">

      <div className="connect-layout with-panel">
        <nav className="connect-sidebar" aria-label="Switches">
          <div className="side-head">
            <div className="side-title">
              Switches <span>{find ? `${shown} of ${switches.length}` : switches.length}</span>
            </div>
            <input
              type="search"
              placeholder="Search name or model…"
              aria-label="Search switches by name or model"
              value={find}
              onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setFind("");
                // Enter picks the only / first match.
                if (e.key === "Enter" && groups[0]?.items[0]) pick(groups[0].items[0].name);
              }}
            />
          </div>
          {!device && (
            <p className="muted small side-empty">
              {!connected
                ? "Connect first: the switch is picked from what is connected, among the switches of its model."
                : "Read the configuration to identify the switch; then pick it here."}
              {!connected && switchName && <> Expected: <b>{switchName}</b>.</>}
            </p>
          )}
          {groups.map((g) => (
            <div key={g.label} className={g.dim ? "side-dim" : undefined}>
              <div className="side-label">{g.label}</div>
              {g.items.length === 0 && <p className="muted small side-empty">No switch of this model in the inventory.</p>}
              {g.items.map((s) => {
                const active = !!device && normKey(s.name) === selectedKey;
                return (
                  <button
                    key={s.name}
                    type="button"
                    className={`side-item${active ? " active" : ""}${device && !s.fits ? " unfit" : ""}`}
                    onClick={() => pick(s.name)}
                    disabled={!device || !s.fits || panelBusy}
                    title={
                      !device
                        ? `${s.name} · ${s.model || "model?"} – connect and read the configuration first`
                        : s.fits
                          ? `${s.name} · ${s.model || "model?"}${s.ip ? ` · ${s.ip}` : ""}`
                          : `${s.name} is a ${s.model || "different model"}, not ${device.model ?? "this switch"}`
                    }
                    aria-current={active ? "true" : undefined}
                  >
                    <span className="side-name">{s.name}</span>
                    <span className="side-model">
                      {s.model || "model?"}
                      {s.match && <span className="side-match"> · {s.match}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          {switches.length === 0 && <p className="muted small side-empty">No switches in this site yet.</p>}
          {switches.length > 0 && shown === 0 && <p className="muted small side-empty">No switch matches “{find}”.</p>}
        </nav>
        <div className="connect-main">
          <div className="card connect-form">
            <div className="tabs compact">
              {(["serial", "ssh", "telnet"] as Method[]).map((m) => {
                const ok = m === "serial" ? caps.serial : m === "ssh" ? caps.ssh : caps.telnet;
                return (
                  <button key={m} className={method === m ? "active" : ""} onClick={() => setMethod(m)} disabled={connected}>
                    {m === "serial" ? "USB / Serial console" : m === "ssh" ? "SSH" : "Telnet"}
                    {!ok && <span className="badge muted">Browser unsupported</span>}
                  </button>
                );
              })}
            </div>

            {!methodSupported ? (
              <div className="banner bad">
                <b>Browser unsupported.</b>{" "}
                {method === "serial"
                  ? "This browser has no Web Serial. Use Chrome or Edge on a computer, or the desktop app."
                  : `${method === "ssh" ? "SSH" : "Telnet"} needs a direct network connection, which browsers do not allow. Use the desktop app.`}
              </div>
            ) : (
              <div className="form-row">
                <label>
                  <span>Login</span>
                  <select value={credName} onChange={(e) => setCredName(e.target.value)} disabled={connected} title="Ask: a popup appears when the device asks for a login">
                    <option value="">Ask when the device asks</option>
                    {creds.map((c) => (
                      <option key={String(c.name)} value={String(c.name)}>
                        {String(c.name)} ({c === DEFAULT_CREDENTIAL ? "cisco/cisco" : String(c.username)}){c.reset ? " ★ reset" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {method === "serial" ? (
                  <>
                    <label className="grow">
                      <span>Port</span>
                      <div className="inline">
                        <select value={portId} onChange={(e) => setPortId(e.target.value)} disabled={connected}>
                          {ports.length === 0 && <option value="">{caps.native ? "No port – plug in the cable" : "No port allowed yet"}</option>}
                          {ports.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.label} {p.detail ? `· ${p.detail}` : ""}
                            </option>
                          ))}
                        </select>
                        {!caps.native && (
                          <button onClick={() => void requestWebPort().then(setPorts).then(() => refreshPorts()).catch(() => undefined)} disabled={connected}>
                            Add port…
                          </button>
                        )}
                      </div>
                    </label>
                    <label>
                      <span>Baud</span>
                      <select value={baud} onChange={(e) => setBaud(e.target.value)} disabled={connected}>
                        {BAUD_CHOICES.map((b) => (
                          <option key={b} value={b}>
                            {b === "auto" ? "Auto" : b}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : (
                  <>
                    <label className="grow">
                      <span>Host / IP</span>
                      <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="10.20.10.2" disabled={connected} list="switch-ips" />
                      <datalist id="switch-ips">
                        {switches
                          .filter((x) => x.mgmtIp)
                          .map((x) => (
                            <option key={String(x.name)} value={String(x.mgmtIp)}>
                              {String(x.name)}
                            </option>
                          ))}
                      </datalist>
                    </label>
                    <label className="narrow">
                      <span>Port</span>
                      <input value={tcpPort} onChange={(e) => setTcpPort(e.target.value)} placeholder={method === "ssh" ? "22" : "23"} disabled={connected} />
                    </label>
                  </>
                )}
              </div>
            )}
            {methodSupported && isDefaultCredentialName(credName) && (
              <div className={`banner ${reset ? "warn" : "bad"} cred-warn`}>
                {reset ? (
                  <span>
                    <b>cisco / cisco</b> only works on a factory-new switch. At its first login the switch asks for a new username and password: the app then sets{" "}
                    <b>“{String(reset.name)}”</b> (user {String(reset.username)}) on it and saves it.
                  </span>
                ) : (
                  <span>
                    <b>cisco / cisco</b> only works on a factory-new switch, and no credential is marked “Use for Reset”: the forced first-login change cannot be done. Mark one
                    under Inventory → Credentials.
                  </span>
                )}
              </div>
            )}
            <div className="form-row bottom">
              <label className="check">
                <input type="checkbox" checked={autoLogin} onChange={(e) => setAutoLogin(e.target.checked)} disabled={connected} /> Handle the login
              </label>
              <label className="check" title="After logging in, read the running configuration and compare it with the inventory">
                <input type="checkbox" checked={autoLogin && autoRead} onChange={(e) => setAutoRead(e.target.checked)} disabled={connected || !autoLogin} /> Read config after login
              </label>

              <span className="grow" />
              {connected ? (
                <>
                  {link?.sendBreak && link.kind === "serial" && <button onClick={() => void link.sendBreak!()}>Send Break</button>}
                  <button onClick={clearConsole} disabled={panelBusy} title={`Clear the console and its log (${MOD} K in the console)`}>
                    Clear
                  </button>
                  <button onClick={() => void saveLog()}>Save log</button>
                  <button
                    className="danger"
                    onClick={() =>
                      void disconnect().then((out) =>
                        setStatus(
                          out === false
                            ? { kind: "warn", text: "Disconnected, but the switch did not confirm the logout: it may still be logged in. Reconnect and type exit, or wait for its idle timeout." }
                            : { kind: "closed", text: out ? "Logged out of the switch and disconnected." : "Disconnected." },
                        ),
                      )
                    }
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <>
                  <button onClick={clearConsole} disabled={panelBusy} title={`Clear the console and its log (${MOD} K in the console)`}>
                    Clear
                  </button>
                  <button onClick={() => void saveLog()}>Save log</button>
                  <button className="primary" disabled={!methodSupported || status.kind === "busy"} onClick={() => void connect()}>
                    Connect
                  </button>
                </>
              )}
            </div>
          </div>

          <div className={`status ${status.kind}`} role="status">
            {status.kind === "busy" && <span className="spinner" />} {status.text}
          </div>
          <Terminal ref={term} link={link} interactive={interactive && !panelBusy} onClearKey={clearConsole} onInput={() => watchRef.current?.userTyped()} />
        </div>
        <DeviceConfigPanel
            link={link}
            canRun={!!link && interactive && !panelBusy && status.kind !== "busy"}
            switchName={switchName}
            onDevice={setDevice}
            setBusyTerminal={setPanelBusy}
            readRequest={readRequest}
            login={loggedIn}
            credentials={site.tables.credentials
              .filter((c) => c.name && c.username)
              .map((c) => ({ name: String(c.name), username: String(c.username), password: String(c.password ?? "") }))}
            testLogin={testLogin}
            onCredentialChanged={credentialChanged}
            onReset={afterReset}
            note={(t) => term.current?.note(t)}
          />
      </div>
      {ask && (
        <LoginAsk
          ask={ask}
          credentials={creds.map((c) => ({ name: String(c.name), username: c === DEFAULT_CREDENTIAL ? "cisco" : String(c.username ?? ""), password: String(c.password ?? "") }))}
          preferred={lastGood.current?.name ?? (credName || null)}
          resetName={reset ? String(reset.name) : null}
        />
      )}
    </section>
  );
}
