/** Diagram edit mode: a cable dragged from one device to another. Pick the ports, then save. */
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { changeCable, devicePorts, same, samePort } from "../../core/diagram";
import type { Row, Tables } from "../../core/schema";

interface Side {
  row: Row;
  endpoint: boolean;
  /** Port picked by dropping on a front-panel port, or "". */
  port: string;
}

/** Ports of a switch, each marked when something is already plugged into it. */
function portList(t: Tables, sw: Row) {
  return devicePorts(t, sw.name).map((p) => {
    const cable = t.ports.find((r) => same(r.switch, sw.name) && samePort(r.port, p.name) && r.peerSwitch);
    const device = t.endpoints.find((e) => same(e.switch, sw.name) && samePort(e.port, p.name));
    const to = cable ? `${String(cable.peerSwitch)} ${String(cable.peerPort ?? "")}`.trim() : device ? String(device.name) : "";
    return { ...p, to, sfp: p.capability.includes("SFP") };
  });
}

export function CableDialog({
  tables: t,
  a,
  b,
  onSave,
  onClose,
}: {
  tables: Tables;
  a: Side;
  b: Side;
  onSave: (tables: Tables, what: string) => void;
  onClose: () => void;
}) {
  // Endpoint ↔ switch: the switch side is the one with ports to pick.
  const [sw1, sw2] = a.endpoint && !b.endpoint ? [b, a] : [a, b];
  const ports1 = useMemo(() => (sw1.endpoint ? [] : portList(t, sw1.row)), [t, sw1]);
  const ports2 = useMemo(() => (sw2.endpoint ? [] : portList(t, sw2.row)), [t, sw2]);
  // Switch to switch: an uplink, so free SFP ports come first.
  const firstFree = (list: ReturnType<typeof portList>, wanted: string) =>
    (wanted && list.find((p) => samePort(p.name, wanted) && !p.to)?.name) ||
    (!sw1.endpoint && !sw2.endpoint ? list.find((p) => p.sfp && !p.to)?.name : undefined) ||
    list.find((p) => !p.to)?.name ||
    "";
  const [p1, setP1] = useState(() => firstFree(ports1, sw1.port));
  const [p2, setP2] = useState(() => firstFree(ports2, sw2.port));

  const both = a.endpoint && b.endpoint;
  let result: Tables | null = null;
  let problem = "";
  if (both) problem = "Two end devices cannot be cabled to each other here: connect each one to a switch.";
  else
    try {
      result = sw2.endpoint ? changeCable(t, sw2.row, true, "", String(sw1.row.name), p1) : changeCable(t, sw1.row, false, p1, String(sw2.row.name), p2);
    } catch (e) {
      problem = (e as Error).message;
    }
  const ep = sw2.endpoint ? sw2.row : null;
  const moves = ep && ep.switch && !(same(ep.switch, sw1.row.name) && samePort(ep.port, p1)) ? `${String(ep.name)} is now on ${String(ep.switch)} ${String(ep.port ?? "")}: it moves.` : "";
  const what = `${String(sw1.row.name)} ${p1} to ${String(sw2.row.name)}${sw2.endpoint ? "" : ` ${p2}`}`;

  const pick = (list: ReturnType<typeof portList>, v: string, set: (v: string) => void, label: string) => (
    <select value={v} onChange={(e) => set(e.target.value)} aria-label={label}>
      <option value="">Choose a port</option>
      {list.map((p) => (
        <option key={p.name} value={p.name} disabled={!!p.to}>
          {p.name}
          {p.sfp ? " (SFP)" : ""}
          {p.to ? ` – in use: ${p.to}` : ""}
        </option>
      ))}
    </select>
  );

  return createPortal(
    <div className="modal-back dialog-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal card action-dialog cable-dialog"
        role="dialog"
        aria-label="New cable"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        onSubmit={(e) => {
          e.preventDefault();
          if (result) onSave(result, what);
        }}
      >
        <h3>New cable</h3>
        {!both && (
          <div className="cable-ends">
            <label>
              <b>{String(sw1.row.name)}</b>
              <span className="muted small">{String(sw1.row.model ?? "")}</span>
              {ports1.length ? pick(ports1, p1, setP1, `Port on ${String(sw1.row.name)}`) : <span className="muted small">No port layout: add the model under Inventory → Models.</span>}
            </label>
            <span className="cable-arrow" aria-hidden>
              ⟷
            </span>
            <label>
              <b>{String(sw2.row.name)}</b>
              <span className="muted small">{sw2.endpoint ? String(sw2.row.type ?? "Device") : String(sw2.row.model ?? "")}</span>
              {sw2.endpoint ? (
                <span className="muted small">Its network port</span>
              ) : ports2.length ? (
                pick(ports2, p2, setP2, `Port on ${String(sw2.row.name)}`)
              ) : (
                <span className="muted small">No port layout: add the model under Inventory → Models.</span>
              )}
            </label>
          </div>
        )}
        {moves && <p className="banner warn">{moves}</p>}
        {problem && <p className="error">{problem}</p>}
        {!both && !sw2.endpoint && <p className="muted small">Both port rows are created (or updated) so each end points to the other. Their VLAN and mode stay as they are.</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={!result}>
            Add cable
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
