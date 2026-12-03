/**
 * Connect page, right side: read the switch's running configuration, show it
 * as tables, compare it with the inventory, download the generated config and
 * apply the differences (then save on the switch).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Link } from "../../core/cli/link";
import { CliError, CliSession, type Login } from "../../core/cli/session";
import { parseIdentity, parseRunningConfig } from "../../core/config/parse";
import { configText, intendedFor, type Intended } from "../../core/config/intended";
import { checkIdentity, compareConfig, deltaCommands, describeIf, summarize, type Diff } from "../../core/config/compare";
import type { DeviceConfig } from "../../core/config/model";
import { normKey, type Row } from "../../core/schema";
import { saveFile } from "../../platform/native";
import { fileStamp, safeName, useApp } from "../state";
import { setParams, useParam } from "../url";
import { debug } from "../../platform/debuglog";
import { DeviceActions } from "./DeviceActions";

type Tab = "overview" | "vlans" | "ports" | "compare" | "intended" | "raw";

/** What the connected switch says about itself (from the configuration read). */
export interface DeviceInfo {
  model: string | null;
  serial: string | null;
  hostname: string | null;
  family: DeviceConfig["family"];
}

interface Read {
  at: number;
  running: string;
  cfg: DeviceConfig;
  identity: { model: string | null; serial: string | null; version: string | null };
}

export function DeviceConfigPanel({
  link,
  canRun,
  switchName,
  setBusyTerminal,
  note,
  readRequest = 0,
  onDevice,
  login = null,
  credentials = [],
  testLogin,
  onCredentialChanged,
  onReset,
}: {
  /** The login used for this connection (null after a manual login). */
  login?: Login | null;
  /** Inventory credentials, for "Change login". */
  credentials?: Login[];
  /** Prove a login works (serial: log out and in again; SSH / Telnet: a second connection). */
  testLogin: (l: Login, s: CliSession) => Promise<void>;
  onCredentialChanged: (c: Login) => void;
  /** The switch was reset and is restarting: disconnect without logging out. */
  onReset: (host: string) => void;
  /** Goes up when the page wants a read (automatic read after login). */
  readRequest?: number;
  link: Link | null;
  /** Logged in and not busy with something else. */
  canRun: boolean;
  /** Switch picked in the sidebar (inventory name). */
  switchName: string;
  /** Called with the connected switch's identity after a read, and null when it is gone. */
  onDevice: (d: DeviceInfo | null) => void;
  /** Block typing in the terminal while the app drives the console. */
  setBusyTerminal: (busy: boolean) => void;
  note: (text: string) => void;
}) {
  const app = useApp();
  const site = app.site!;
  const [tabParam, setTab] = useParam("cfgtab", "overview");
  const tab = tabParam as Tab;
  const [read, setRead] = useState<Read | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<string[] | null>(null);
  const panel = useRef<HTMLElement>(null);
  useFillHeight(panel);

  // Inventory switch: only the one picked on the left (picked after connecting, from the
  // switches of the connected model).
  const target: Row | undefined = switchName ? site.tables.switches.find((s) => normKey(s.name) === normKey(switchName)) : undefined;

  // Disconnected: forget everything read from that switch.
  useEffect(() => {
    if (link) return;
    setRead(null);
    setSkip(new Set());
    setError(null);
    setPending(null);
  }, [link]);
  const onDeviceRef = useRef(onDevice);
  onDeviceRef.current = onDevice;
  useEffect(() => {
    onDeviceRef.current(read ? { model: read.identity.model, serial: read.identity.serial, hostname: read.cfg.hostname, family: read.cfg.family } : null);
  }, [read]);
  const intended: Intended | null = useMemo(() => (target ? intendedFor(site.tables, site.info, String(target.name)) : null), [site.tables, site.info, target]);
  // Never compare or apply against the wrong switch: model, serial and command family must fit.
  const ident = useMemo(
    () => (intended && read ? checkIdentity(intended.sw, read.cfg, read.identity, site.tables.switches, intended.config.family) : null),
    [intended, read, site.tables.switches],
  );
  const diffs: Diff[] = useMemo(
    () => (intended && read && !intended.factoryDefault && ident?.ok ? compareConfig(intended.config, read.cfg) : []),
    [intended, read, ident],
  );
  const chosen = diffs.filter((d) => d.kind !== "extra" ? !skip.has(d.id) : skip.has(`+${d.id}`));

  const withSession = async (label: string, fn: (s: CliSession) => Promise<void>): Promise<boolean> => {
    if (!link) return false;
    debug("action", label);
    setBusy(label);
    setError(null);
    setBusyTerminal(true);
    const s = new CliSession(link);
    try {
      await fn(s);
      return true;
    } catch (e) {
      const msg = e instanceof CliError ? e.message : `Stopped: ${(e as Error).message}`;
      debug("action", `failed: ${msg}`);
      setError(msg);
      return false;
    } finally {
      s.detach();
      setBusyTerminal(false);
      setBusy(null);
    }
  };

  const readNow = (s?: CliSession) => {
    const go = async (x: CliSession) => {
      const r = await x.readConfig();
      const cfg = parseRunningConfig(r.running);
      setRead({ at: Date.now(), running: r.running, cfg, identity: parseIdentity(r.version, r.inventory) });
      setSkip(new Set());
      note(`Read the running configuration (${r.running.split("\n").length} lines)`);
    };
    return s ? go(s) : withSession("Reading the configuration…", go).then(() => undefined);
  };

  // Automatic read after login: once per request, as soon as the console is free.
  const handled = useRef(readRequest);
  useEffect(() => {
    if (readRequest > handled.current && canRun && !busy) {
      handled.current = readRequest;
      void readNow();
    }
  }, [readRequest, canRun, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  // Apply: first show the complete script in a dialog, then send it.
  const apply = () => {
    if (!ident?.ok) return;
    const cmds = deltaCommands(chosen);
    if (cmds.length) setPending(cmds);
  };
  const runApply = async (cmds: string[]) => {
    setPending(null);
    await withSession("Applying…", async (s) => {
      await s.configure(cmds, (done, total) => setBusy(`Applying ${done}/${total}…`));
      setBusy("Saving on the switch…");
      await s.save();
      note(`Applied ${cmds.length} lines and saved the configuration`);
      setBusy("Reading the configuration again…");
      await readNow(s);
      app.toast("Applied and saved. The comparison is updated.");
    });
  };

  const saveOnSwitch = () =>
    withSession("Saving on the switch…", async (s) => {
      await s.ready();
      await s.save();
      note("Saved: copy running-config startup-config");
      app.toast("Configuration saved on the switch.");
    });

  const download = async (name: string, text: string) => {
    await saveFile(`${safeName(name)}_${fileStamp()}.txt`, new TextEncoder().encode(text), "text/plain");
  };

  const recordSerial = async () => {
    if (!target || !read?.identity.serial) return;
    const cur = app.site!;
    await app.saveSite(
      { ...cur, tables: { ...cur.tables, switches: cur.tables.switches.map((s) => (s === target ? { ...s, serial: read.identity.serial } : s)) } },
      `Before recording the serial number of ${target.name}`,
    );
    app.toast(`Saved serial ${read.identity.serial} for ${target.name}.`);
  };

  const s = read ? summarize(read.cfg) : null;
  const counts = { missing: diffs.filter((d) => d.kind === "missing").length, different: diffs.filter((d) => d.kind === "different").length, extra: diffs.filter((d) => d.kind === "extra").length };

  return (
    <aside ref={panel} className="cfg-panel card" aria-label="Device configuration">
      <div className="cfg-head">
        <div className="cfg-title">
          <b>Device configuration</b>
          <div className="muted small">
            {target ? (
              <>
                Inventory: <b>{String(target.name)}</b> ({String(target.model ?? "?")})
              </>
            ) : (
              read ? "Pick this device in the list on the left to compare it with the inventory." : "Connect, then read the configuration: the list on the left then offers the devices of this model."
            )}
          </div>
        </div>
        <div className="split">
          <button className="primary" disabled={!canRun || !!busy} onClick={() => void readNow()} title={canRun ? "" : "Connect and log in first"}>
            {read ? "Read again" : "Read config"}
          </button>
          <DeviceActions
            ready={canRun && !busy}
            read={read}
            login={login}
            credentials={credentials}
            run={withSession}
            reread={(s) => readNow(s)}
            setBusyText={(t) => setBusy(t)}
            testLogin={testLogin}
            downloadRunning={() => (read ? download(`${read.cfg.hostname ?? "switch"}_running_before_reset`, read.running) : Promise.resolve())}
            onCredentialChanged={onCredentialChanged}
            onReset={onReset}
            note={note}
            via={link?.kind ?? "serial"}
          />
        </div>
      </div>
      {busy && (
        <div className="status busy">
          <span className="spinner" /> {busy}
        </div>
      )}
      {error && <div className="status error">{error}</div>}
      {intended?.factoryDefault && <div className="banner warn">{intended.notes[0]}</div>}
      {ident && !ident.ok && (
        <div className="banner bad ident">
          <div>
            <b>Wrong switch? Nothing will be applied.</b>
            <ul>
              {ident.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            {ident.candidates.length > 0 ? (
              <div className="small">
                Inventory switches of this model:{" "}
                {ident.candidates.map((c) => (
                  <button key={c} className="linkish ident-pick" onClick={() => setParams({ sw: c })}>
                    {c}
                  </button>
                ))}
              </div>
            ) : (
              <div className="small">No inventory switch has this model. Check the Models / Switches sheets.</div>
            )}
          </div>
        </div>
      )}
      {ident?.ok && ident.warnings.map((w) => <div key={w} className="banner warn">{w}</div>)}

      <div className="tabs compact cfg-tabs">
        {(
          [
            ["overview", "Overview"],
            ["vlans", "VLANs"],
            ["ports", "Ports"],
            ["compare", `Compare${read && intended && !intended.factoryDefault ? ` (${diffs.length})` : ""}`],
            ["intended", "Generated"],
            ["raw", "Raw"],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      <div className="cfg-body">
        {!read && tab !== "intended" && (
          <p className="muted">
            {canRun ? "Click “Read config” to load the running configuration from the switch." : "Connect and log in, then read the running configuration."}
          </p>
        )}

        {read && s && tab === "overview" && (
          <table className="grid compact kv">
            <tbody>
              <tr><th>Hostname</th><td>{s.hostname ?? "—"}</td></tr>
              <tr><th>Model / serial</th><td>{read.identity.model ?? "—"} · {read.identity.serial ?? "—"}{target && read.identity.serial && read.identity.serial !== target.serial && <button className="linkish small" onClick={() => void recordSerial()}> save serial to inventory</button>}</td></tr>
              <tr><th>Software</th><td>{read.identity.version ?? "—"} ({read.cfg.family === "iosxe" ? "IOS-XE" : "Catalyst 1300"})</td></tr>
              <tr><th>Management</th><td>{s.svis.join(", ") || "—"}</td></tr>
              <tr><th>Default gateway</th><td>{s.gateway ?? "—"}</td></tr>
              <tr><th>VLANs</th><td>{s.vlans}</td></tr>
              <tr><th>Ports configured</th><td>{s.ports} ({s.access} access, {s.trunks} trunk, {s.shutdown} shut down)</td></tr>
              <tr><th>Port-channels</th><td>{s.lags.length ? s.lags.map((l) => `Po${l}`).join(", ") : "—"}</td></tr>
              <tr><th>Spanning tree</th><td>{s.stp}</td></tr>
              <tr><th>Domain / DNS</th><td>{read.cfg.domain ?? "—"} · {read.cfg.dns.join(", ") || "—"}</td></tr>
              <tr><th>Users</th><td>{read.cfg.users.join(", ") || "—"}</td></tr>
              <tr><th>Read at</th><td>{new Date(read.at).toLocaleString()}</td></tr>
            </tbody>
          </table>
        )}

        {read && tab === "vlans" && (
          <table className="grid compact">
            <thead><tr><th>VLAN</th><th>On the switch</th><th>Inventory</th><th /></tr></thead>
            <tbody>
              {[...new Set([...read.cfg.vlans.keys(), ...(intended?.config.vlans.keys() ?? [])])].sort((a, b) => a - b).map((v) => {
                const on = read.cfg.vlans.has(v);
                const want = intended?.config.vlans.has(v);
                const ok = on && want && (!intended!.config.vlans.get(v) || intended!.config.vlans.get(v) === read.cfg.vlans.get(v));
                return (
                  <tr key={v} className={ok ? "" : on && !want ? "row-warn" : "row-bad"}>
                    <td>{v}</td>
                    <td>{on ? read.cfg.vlans.get(v) ?? "(no name)" : "—"}</td>
                    <td>{want ? intended!.config.vlans.get(v) ?? "(no name)" : "—"}</td>
                    <td className="small">{ok ? "✓" : on && !want ? "extra" : !on ? "missing" : "name"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {read && tab === "ports" && (
          <table className="grid compact">
            <thead><tr><th>Port</th><th>On the switch</th><th>Description</th><th>Inventory</th></tr></thead>
            <tbody>
              {[...new Set([...read.cfg.interfaces.keys(), ...(intended?.config.interfaces.keys() ?? [])])]
                .sort((a, b) => Number(a.startsWith("po")) - Number(b.startsWith("po")) || a.localeCompare(b, undefined, { numeric: true }))
                .map((p) => {
                  const h = read.cfg.interfaces.get(p);
                  const w = intended?.config.interfaces.get(p);
                  const diff = diffs.find((d) => d.area === "Port" && d.item === p);
                  return (
                    <tr key={p} className={diff ? "row-bad" : ""} title={diff?.actual}>
                      <td><code>{p}</code></td>
                      <td>{h ? describeIf(h) : "default"}</td>
                      <td>{h?.description ?? ""}</td>
                      <td>{w ? describeIf(w) : "—"}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        )}

        {tab === "compare" && read && intended && !intended.factoryDefault && ident && !ident.ok && (
          <p className="muted">The comparison is hidden because this is not {String(intended.sw.name)} (see above). Pick the right switch on the left.</p>
        )}
        {tab === "compare" && read && intended && !intended.factoryDefault && ident?.ok && (
          <>
            <div className="summary">
              <span className="chip deleted">{counts.missing} missing</span>
              <span className="chip changed">{counts.different} different</span>
              <span className="chip same">{counts.extra} extra on switch</span>
            </div>
            {diffs.length === 0 ? (
              <p>✓ The switch matches the inventory.</p>
            ) : (
              <>
                <p className="muted small">Ticked items are applied. Extra settings on the switch are not removed unless you tick them.</p>
                <table className="grid compact diffs">
                  <tbody>
                    {diffs.map((d) => {
                      const key = d.kind === "extra" ? `+${d.id}` : d.id;
                      const on = d.kind === "extra" ? skip.has(key) : !skip.has(key);
                      return (
                        <tr key={d.id} className={`k-${d.kind}`}>
                          <td>
                            <input
                              type="checkbox"
                              checked={on}
                              aria-label={`Apply ${d.item}`}
                              onChange={() => setSkip((x) => (x.has(key) ? (x.delete(key), new Set(x)) : new Set(x).add(key)))}
                            />
                          </td>
                          <td>
                            <b>{d.area}</b> {d.item}
                            <div className="small">
                              <span className="muted">switch:</span> {d.actual}
                              <br />
                              <span className="muted">inventory:</span> {d.intended}
                            </div>
                            <details>
                              <summary className="small">commands</summary>
                              <pre className="cmds">{d.fix.join("\n")}</pre>
                            </details>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </>
            )}
            {intended.notes.length > 0 && (
              <details className="issues">
                <summary>Not generated ({intended.notes.length})</summary>
                <ul>
                  {intended.notes.map((n) => (
                    <li key={n} className="warning">{n}</li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        {tab === "compare" && !intended && <p className="muted">Pick the switch in the list on the left to compare (only switches of the connected model can be picked).</p>}

        {tab === "intended" && intended && (
          <>
            <div className="actions left">
              <button onClick={() => void download(`${intended.sw.name}_generated`, configText(intended.config, intended.notes))}>Download generated config</button>
            </div>
            <pre className="cfg-text">{intended.factoryDefault ? `! ${intended.notes[0]}` : configText(intended.config, intended.notes)}</pre>
          </>
        )}
        {tab === "intended" && !intended && <p className="muted">Pick the switch on the left to see the configuration generated from the inventory.</p>}

        {tab === "raw" && read && (
          <>
            <div className="actions left">
              <button onClick={() => void download(`${read.cfg.hostname ?? "switch"}_running`, read.running)}>Download running config</button>
            </div>
            <pre className="cfg-text">{read.running}</pre>
          </>
        )}
      </div>
      {tab === "compare" && read && intended && !intended.factoryDefault && ident?.ok && (
        <div className="cfg-foot">
          <button className="primary" disabled={!canRun || !!busy || chosen.length === 0} onClick={apply}>
            Apply {chosen.length} and save
          </button>
          <button disabled={!canRun || !!busy} onClick={() => void saveOnSwitch()}>
            Save on switch
          </button>
          <span className="muted small">{chosen.length} of {diffs.length} ticked</span>
        </div>
      )}
      {pending && (
        <ApplyDialog
          cmds={pending}
          changes={chosen.length}
          host={read?.cfg.hostname ?? "the switch"}
          onCancel={() => setPending(null)}
          onApply={() => void runApply(pending)}
          onDownload={() => void download(`${intended?.sw.name ?? "switch"}_changes`, pending.join("\n") + "\n")}
        />
      )}
    </aside>
  );
}

/** Keep the panel exactly as tall as the visible window below its top edge. */
function useFillHeight(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scroller = el.closest(".main-scroll") ?? window;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (getComputedStyle(el).position !== "sticky" || el.offsetParent === null) {
          el.style.height = "";
          return;
        }
        const top = Math.max(16, el.getBoundingClientRect().top);
        el.style.height = `${Math.max(360, window.innerHeight - top - 16)}px`;
      });
    };
    fit();
    scroller.addEventListener("scroll", fit, { passive: true });
    window.addEventListener("resize", fit);
    // Also when the page is shown (it stays mounted while hidden) or the layout above changes.
    const ro = new ResizeObserver(fit);
    if (el.parentElement) ro.observe(el.parentElement);
    const main = el.closest(".main-scroll");
    if (main) ro.observe(main);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
    };
  }, [ref]);
}

/** The complete script that will be sent, scrollable, with line numbers. */
function ApplyDialog({
  cmds,
  changes,
  host,
  onCancel,
  onApply,
  onDownload,
}: {
  cmds: string[];
  changes: number;
  host: string;
  onCancel: () => void;
  onApply: () => void;
  onDownload: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmds.join("\n") + "\n");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };
  return createPortal(
    <div className="modal-back dialog-back" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal card apply-dialog" role="dialog" aria-labelledby="apply-title" onKeyDown={(e) => e.key === "Escape" && onCancel()}>
        <h3 id="apply-title">Apply {changes} change{changes === 1 ? "" : "s"} to {host}</h3>
        <p className="muted small">
          All {cmds.length} lines below are sent in this order, one at a time. The app stops at the first line the switch rejects; after the last line it saves
          (copy running-config startup-config).
        </p>
        <ol className="script">
          {cmds.map((c, i) => (
            <li key={i} className={/^\s/.test(c) ? "in" : c === "exit" ? "exit" : ""}>
              {c}
            </li>
          ))}
        </ol>
        <div className="actions">
          <button onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</button>
          <button onClick={onDownload}>Download</button>
          <span className="grow" />
          <button onClick={onCancel}>Cancel</button>
          <button className="primary" onClick={onApply} autoFocus>
            Apply and save
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
