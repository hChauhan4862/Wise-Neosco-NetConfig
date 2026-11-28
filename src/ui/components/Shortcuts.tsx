import { useEffect, type ReactNode } from "react";
import { SHORTCUTS } from "../shortcuts";

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-back dialog-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card dialog" role="dialog" aria-label="Keyboard shortcuts">
        <h3>Keyboard shortcuts</h3>
        <ShortcutList />
        <div className="actions">
          <button className="primary" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export function ShortcutList() {
  return (
    <table className="shortcuts">
      {SHORTCUTS.map((g) => (
        <tbody key={g.group}>
          <tr>
            <th colSpan={2}>{g.group}</th>
          </tr>
          {g.items.map((i) => (
            <tr key={i.what + i.keys.join()}>
              <td>
                {i.keys.map((k, n) => (k === "…" ? <span key={n}> … </span> : <kbd key={n}>{k}</kbd>)).reduce<ReactNode[]>((a, x, n) => (n ? [...a, " ", x] : [x]), [])}
              </td>
              <td>{i.what}</td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}
