import { useState } from "react";
import { TABLE, rowKey, type Row } from "../../core/schema";
import { changeCable, devicePorts, endpointId, same, samePort } from "../../core/diagram";
import { cascadeRename } from "../../core/lists";
import { useApp } from "../state";
import { setParams } from "../url";
import { RowEditor } from "./RowEditor";
import { useSuggestions } from "./suggest";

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
  onDelete,
}: {
  /** Edit mode: the device and its cables can be changed. Otherwise read only. */
  editing: boolean;
  /** The "parents and children" view of this device is on. */
  line: boolean;
  onLine: () => void;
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
  const issues = app.issues.filter(
    (i) => (i.table === table && i.row === rowKey(TABLE[table], device)) || (row && i.table === "ports" && i.row === rowKey(TABLE.ports, row)),
  );
  return (
    <aside className="topo-panel card" aria-label="Device details">
      <div className="topo-panel-head">
        <h3>{String(device.name)}</h3>
        <button onClick={onClose} aria-label="Close details">
          ✕
        </button>
      </div>
      <p>{[device.type || device.role, device.model, device.location].filter(Boolean).join(" · ")}</p>
      <p className="muted small">
        {[device.ip || device.mgmtIp, (device.vlan || device.mgmtVlan) && `VLAN ${device.vlan || device.mgmtVlan}`].filter(Boolean).join(" · ")}
      </p>
      <div className="row-actions wrap">
        <button onClick={onFocus}>Zoom to it</button>
        <button aria-pressed={line} onClick={onLine} title="Show only the devices in a direct line with it: its uplinks up to the core, and everything below it">
          {line ? "Show everything" : "Parents and children"}
        </button>
        {!endpoint && !editing && (
          <button onClick={() => setParams({ page: "connect", sw: String(device.name), sel: null }, { push: true })}>Connect console</button>
        )}
        {editing && <button onClick={() => setEdit(true)}>Edit device</button>}
        {editing && (
          <button className="ghost-danger" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
      {!endpoint && (
        <>
          <h4>Ports</h4>
          <div className="diagram-ports">
            {ports.map((slot) => {
              const used =
                t.ports.some((r) => same(r.switch, sw) && samePort(r.port, slot.name) && r.peerSwitch) ||
                t.endpoints.some((e) => same(e.switch, sw) && samePort(e.port, slot.name));
              return (
                <button
                  key={slot.name}
                  aria-pressed={samePort(port, slot.name)}
                  className={samePort(port, slot.name) ? "primary" : ""}
                  title={[slot.capability, used && "Connected"].filter(Boolean).join(" · ")}
                  onClick={() => {
                    onPort(slot.name);
                    setRewire(false);
                  }}
                >
                  {slot.name}
                  {used ? " ●" : ""}
                </button>
              );
            })}
          </div>
          {!ports.length && <p>No port layout or recorded ports.</p>}
        </>
      )}
      {(endpoint || port) && (
        <>
          <h4>{endpoint ? "Upstream connection" : port}</h4>
          <p>
            {[
              ports.find((slot) => samePort(slot.name, p))?.capability,
              row?.mode,
              row?.accessVlan && `Access VLAN ${row.accessVlan}`,
              row?.nativeVlan && `Native VLAN ${row.nativeVlan}`,
              row?.mode === "trunk" && `Allowed VLANs ${row.allowedVlans || "all"}`,
              row?.poe && "PoE enabled",
              row?.lag && `Po${row.lag}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {peer && (
            <button onClick={() => onSelect(String(peer).toLowerCase(), String(peerPort || ""))}>
              {String(peer)} {String(peerPort || "· port unknown")} ↗
            </button>
          )}
          {!endpoint &&
            peers.map((e) => (
              <button key={String(e.name)} onClick={() => onSelect(endpointId(e.name))}>
                {String(e.name)} ↗
              </button>
            ))}
          {!peer && !peers.length && <p>No recorded connection.</p>}
          {editing && (!peers.length || endpoint || peer) && (
            <button
              onClick={() => {
                setRewire(!rewire);
                setTarget("");
                setDest("");
              }}
            >
              {rewire ? "Cancel" : attached ? "Change or disconnect" : "Connect port"}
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
        </>
      )}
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
    </aside>
  );
}
