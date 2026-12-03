/** Details of the device selected in the diagram: actions (with their keys), ports, connections, edits. */
import { useEffect, useState } from "react";
import { TABLE, blankRow, rowKey, type Row } from "../../core/schema";
import { changeCable, devicePorts, endpointId, same, samePort } from "../../core/diagram";
import { cascadeRename } from "../../core/lists";
import { useApp } from "../state";
import { RowEditor } from "./RowEditor";
import { useSuggestions } from "./suggest";
import { Icon, type IconName } from "./Icon";
import { DeviceIcon, glyphKind, vlanColor } from "../deviceIcons";
import { dialogOpen, typing } from "../shortcuts";

/** One action, like a menu row: icon, short name, its key on the right; the full description shows on hover. */
function Action({ icon, name, label, keys, onClick, pressed, danger }: { icon: IconName; name: string; label: string; keys: string; onClick: () => void; pressed?: boolean; danger?: boolean }) {
  return (
    <button className={`insp-action${danger ? " danger" : ""}`} aria-pressed={pressed} aria-keyshortcuts={keys} title={`${label} (${keys})`} onClick={onClick}>
      <Icon name={icon} size={15} />
      <span>{name}</span>
      <kbd>{keys}</kbd>
    </button>
  );
}

function VlanChip({ vlan, trunk }: { vlan: unknown; trunk?: boolean }) {
  if (trunk) return <span className="vlan-chip trunk">trunk</span>;
  const c = vlanColor(vlan);
  if (!c) return <span className="muted">–</span>;
  return (
    <span className="vlan-chip" style={{ borderColor: c, color: c }}>
      {String(vlan)}
    </span>
  );
}

export function DiagramInspector({
  device,
  endpoint,
  port,
  onPort,
  onSelect,
  onClose,
  onFocus,
  editing,
  line,
  onLine,
  onConnect,
  onDelete,
}: {
  /** Edit mode: the device, its ports and its cables can be changed. Otherwise read only. */
  editing: boolean;
  /** The "parents and children" view of this device is on. */
  line: boolean;
  onLine: () => void;
  onConnect: () => void;
  onDelete: () => void;
  device: Row;
  endpoint: boolean;
  port: string;
  onPort: (p: string) => void;
  onSelect: (id: string, port?: string) => void;
  onClose: () => void;
  onFocus: () => void;
}) {
  const app = useApp(),
    site = app.site!,
    t = site.tables;
  const table = endpoint ? "endpoints" : "switches";
  const [edit, setEdit] = useState(false),
    [editPort, setEditPort] = useState(false),
    [rewire, setRewire] = useState(false);
  const [target, setTarget] = useState(""),
    [dest, setDest] = useState("");
  const [busy, setBusy] = useState(false);
  const suggest = useSuggestions(t);
  const sw = endpoint ? device.switch : device.name,
    p = endpoint ? device.port : port;
  const row = t.ports.find((r) => same(r.switch, sw) && samePort(r.port, p));
  const peers = t.endpoints.filter((e) => e.port && same(e.switch, sw) && samePort(e.port, p));
  const ports = devicePorts(t, sw);
  const peer = endpoint ? device.switch : row?.peerSwitch;
  const peerPort = endpoint ? device.port : row?.peerPort;
  const attached = Boolean(peer || peerPort);
  const destinationPorts = devicePorts(t, target);
  const preview = (to: string, which: string) => changeCable(t, device, endpoint, port, to, which);
  let problem = "";
  if (rewire && target && dest)
    try {
      preview(target, dest);
    } catch (e) {
      problem = (e as Error).message;
    }

  // Enter edits the device (edit mode); the other keys are on the diagram page.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !editing || e.ctrlKey || e.metaKey || e.altKey || typing(e) || dialogOpen()) return;
      if ((e.target as HTMLElement | null)?.closest?.("button, a, summary")) return;
      e.preventDefault();
      setEdit(true);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [editing]);

  async function save(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (e) {
      app.toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  const applyCable = () =>
    save(async () => {
      await app.saveSite({ ...site, tables: preview(target, dest) }, `Before changing connection for ${device.name}`);
      setRewire(false);
    });
  const editDevice = (next: Row) =>
    save(async () => {
      let tables = t;
      if (endpoint && (!same(next.switch, device.switch) || !same(next.port, device.port))) {
        if (next.port && !next.switch) throw new Error("Choose a switch for this port.");
        if (next.port) changeCable(t, device, true, "", String(next.switch), String(next.port));
      }
      tables = cascadeRename({ ...tables, [table]: tables[table].map((r) => (r === device ? next : r)) }, table, device, next);
      const oldId = endpoint ? endpointId(device.name) : String(device.name).toLowerCase();
      const nextId = endpoint ? endpointId(next.name) : String(next.name).toLowerCase();
      const positions = { ...site.diagramPositions };
      if (oldId !== nextId && Object.hasOwn(positions, oldId)) {
        positions[nextId] = positions[oldId];
        delete positions[oldId];
      }
      await app.saveSite({ ...site, tables, diagramPositions: positions }, `Before editing ${device.name}`);
      setEdit(false);
      onSelect(nextId);
    });
  /** Save a port row (created when the port had none). */
  const savePort = (next: Row) =>
    save(async () => {
      const ports = row ? t.ports.map((r) => (r === row ? next : r)) : [...t.ports, next];
      await app.saveSite({ ...site, tables: { ...t, ports } }, `Before editing port ${String(sw)} ${String(next.port)}`);
      setEditPort(false);
    });
  const quick = (patch: Row) => savePort({ ...(row ?? { ...blankRow(TABLE.ports), switch: sw, port: p }), ...patch });

  const issues = app.issues.filter(
    (i) => (i.table === table && i.row === rowKey(TABLE[table], device)) || (row && i.table === "ports" && i.row === rowKey(TABLE.ports, row)),
  );
  const kind = glyphKind(device, endpoint ? String(device.type || "Other") : t.models.find((m) => same(m.model, device.model))?.kind as string | undefined);
  const cableOf = (name: string) => {
    const cable = t.ports.find((r) => same(r.switch, sw) && samePort(r.port, name) && r.peerSwitch);
    const ep = t.endpoints.find((e) => same(e.switch, sw) && samePort(e.port, name));
    return cable ? `${String(cable.peerSwitch)} ${String(cable.peerPort ?? "")}` : ep ? String(ep.name) : "";
  };
  const portRow = (name: string) => t.ports.find((r) => same(r.switch, sw) && samePort(r.port, name));
  const vlans = t.vlans.map((v) => Number(v.vlan)).filter(Boolean);
  const mode = String(row?.mode ?? "");

  return (
    <aside className="topo-panel card insp" aria-label="Device details">
      <div className="insp-head">
        <DeviceIcon kind={kind} size={22} title={kind} />
        <div className="insp-title">
          <h3>{String(device.name)}</h3>
          <span className="muted small">{[device.type || device.role, device.model, device.location].filter(Boolean).join(" · ")}</span>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close details" title="Close (Esc)">
          <Icon name="x" />
        </button>
      </div>
      <p className="insp-facts">
        {(device.ip || device.mgmtIp) && <code>{String(device.ip || device.mgmtIp)}</code>}
        {(device.vlan || device.mgmtVlan) && (
          <span>
            VLAN <VlanChip vlan={device.vlan || device.mgmtVlan} />
          </span>
        )}
      </p>
      <div className="insp-actions" role="toolbar" aria-label="Actions">
        <Action icon="focus" name="Zoom to" label="Zoom to this device" keys="F" onClick={onFocus} />
        <Action icon="lineage" name="Lineage" label={line ? "Show everything again" : "Only its parents and children (uplinks to the core and everything below it)"} keys="L" onClick={onLine} pressed={line} />
        {!endpoint && <Action icon="terminal" name="Console" label="Connect to its console" keys="C" onClick={onConnect} />}
        {editing && <Action icon="pencil" name="Edit" label="Edit the device" keys="Enter" onClick={() => setEdit(true)} />}
        {editing && <Action icon="trash" name="Delete" label="Delete the device" keys="Del" onClick={onDelete} danger />}
      </div>
      {!endpoint && (
        <>
          <h4>
            Ports <span className="muted small">{ports.filter((s) => cableOf(s.name)).length} of {ports.length} cabled</span>
          </h4>
          {ports.length ? (
            <div className="insp-ports" role="listbox" aria-label="Ports">
              {ports.map((slot) => {
                const r = portRow(slot.name);
                const to = cableOf(slot.name);
                const picked = samePort(port, slot.name);
                const vlan = r?.mode === "trunk" ? null : r?.accessVlan || t.endpoints.find((e) => same(e.switch, sw) && samePort(e.port, slot.name))?.vlan;
                return (
                  <button
                    key={slot.name}
                    role="option"
                    aria-selected={picked}
                    className={`insp-port${picked ? " picked" : ""}${r?.mode === "shutdown" ? " shut" : ""}`}
                    title={[slot.name, slot.capability, r?.mode, to && `to ${to}`].filter(Boolean).join(" · ")}
                    onClick={() => {
                      onPort(picked ? "" : slot.name);
                      setRewire(false);
                      setEditPort(false);
                    }}
                  >
                    <span className={`led${to ? " on" : ""}${r?.mode === "shutdown" ? " shut" : ""}`} />
                    <code>{slot.name}</code>
                    <VlanChip vlan={vlan} trunk={r?.mode === "trunk"} />
                    <span className="insp-to">{to || <span className="muted">free</span>}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="muted small">No port layout or recorded ports: add the model under Inventory → Models.</p>
          )}
        </>
      )}
      {(endpoint || port) && (
        <div className="insp-port-detail">
          <h4>{endpoint ? "Upstream connection" : port}</h4>
          <p className="small">
            {[
              ports.find((slot) => samePort(slot.name, p))?.capability,
              row?.mode,
              row?.accessVlan && `Access VLAN ${row.accessVlan}`,
              row?.nativeVlan && `Native VLAN ${row.nativeVlan}`,
              row?.mode === "trunk" && `Allowed VLANs ${row.allowedVlans || "all"}`,
              row?.poe && "PoE enabled",
              row?.lag && `Po${row.lag}`,
              row?.description && `“${row.description}”`,
            ]
              .filter(Boolean)
              .join(" · ") || <span className="muted">No settings recorded for this port.</span>}
          </p>
          <div className="row-actions wrap">
            {peer && (
              <button onClick={() => onSelect(String(peer).toLowerCase(), String(peerPort || ""))}>
                {String(peer)} {String(peerPort || "· port unknown")} ↗
              </button>
            )}
            {!endpoint &&
              peers.map((e) => (
                <button key={String(e.name)} onClick={() => onSelect(endpointId(e.name))}>
                  <DeviceIcon kind={glyphKind(e, String(e.type || "Other"))} size={13} /> {String(e.name)} ↗
                </button>
              ))}
            {!peer && !peers.length && <span className="muted small">Nothing connected.</span>}
          </div>
          {editing && !endpoint && (
            <div className="insp-port-edit">
              <label>
                Mode
                <select value={mode} disabled={busy} onChange={(e) => void quick({ mode: e.target.value || null })}>
                  <option value="">(not set)</option>
                  <option value="access">access</option>
                  <option value="trunk">trunk</option>
                  <option value="routed">routed</option>
                  <option value="shutdown">shutdown</option>
                </select>
              </label>
              {mode !== "trunk" && mode !== "shutdown" && mode !== "routed" && (
                <label>
                  VLAN
                  <select value={String(row?.accessVlan ?? "")} disabled={busy} onChange={(e) => void quick({ accessVlan: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">(none)</option>
                    {vlans.map((v) => (
                      <option key={v} value={v}>
                        {v} {String(t.vlans.find((x) => Number(x.vlan) === v)?.name ?? "")}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button onClick={() => setEditPort(true)} title="Every setting of this port: native and allowed VLANs, PoE, port-channel, description">
                All settings…
              </button>
            </div>
          )}
          {editing && (!peers.length || endpoint || peer) && (
            <button
              onClick={() => {
                setRewire(!rewire);
                setTarget("");
                setDest("");
              }}
            >
              <Icon name="cable" size={14} /> {rewire ? "Cancel" : attached ? "Change or disconnect the cable" : "Connect a cable"}
            </button>
          )}
          {editing && rewire && (
            <div className="diagram-cable">
              <label>
                Destination switch
                <select
                  value={target}
                  onChange={(e) => {
                    setTarget(e.target.value);
                    setDest("");
                  }}
                >
                  <option value="">{attached ? "Disconnect" : "Choose a switch"}</option>
                  {t.switches
                    .filter((s) => endpoint || !same(s.name, sw))
                    .map((s) => (
                      <option key={String(s.name)}>{String(s.name)}</option>
                    ))}
                </select>
              </label>
              {target && (
                <label>
                  Destination port
                  <select value={dest} onChange={(e) => setDest(e.target.value)}>
                    <option value="">Choose a port</option>
                    {destinationPorts.map((p) => (
                      <option key={p.name}>{p.name}</option>
                    ))}
                  </select>
                </label>
              )}
              <p className="small">
                {String(device.name)} {port} · {attached ? `${peer} ${peerPort || ""} → ` : ""}
                {target ? `${target} ${dest}` : "Disconnected"}
              </p>
              {problem && <p className="error">{problem}</p>}
              <button className="primary" disabled={busy || !!problem || (target ? !dest : !attached)} onClick={() => void applyCable()}>
                Save connection
              </button>
            </div>
          )}
        </div>
      )}
      {!editing && <p className="muted small insp-hint">Press E (or Edit) to change the device, its ports or its cables.</p>}
      {issues.map((i, k) => (
        <p key={k} className="small">
          {i.message}
        </p>
      ))}
      {edit && (
        <RowEditor
          def={TABLE[table]}
          row={device}
          existing={new Set(t[table].filter((r) => r !== device).map((r) => rowKey(TABLE[table], r)))}
          suggest={suggest}
          onClose={() => setEdit(false)}
          onSave={(r) => void editDevice(r)}
        />
      )}
      {editPort && (
        <RowEditor
          def={TABLE.ports}
          row={row ?? { ...blankRow(TABLE.ports), switch: sw, port: p }}
          adding={!row}
          existing={new Set(t.ports.filter((r) => r !== row).map((r) => rowKey(TABLE.ports, r)))}
          suggest={suggest}
          onClose={() => setEditPort(false)}
          onSave={(r) => void savePort(r)}
        />
      )}
    </aside>
  );
}
