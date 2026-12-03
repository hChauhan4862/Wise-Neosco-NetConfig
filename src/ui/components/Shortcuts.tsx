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
      <div className="card dialog shortcuts-dialog" role="dialog" aria-label="Keyboard shortcuts">
        <h3>Keyboard shortcuts</h3>
        <div className="shortcuts-scroll">
          <ShortcutList />
        </div>
        <div className="actions">
          <button className="primary" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export function Keys({ keys }: { keys: string[] }) {
  return <>{keys.map((k, n) => (k === "…" ? <span key={n}> … </span> : <kbd key={n}>{k}</kbd>)).reduce<ReactNode[]>((a, x, n) => (n ? [...a, " ", x] : [x]), [])}</>;
}

/** Every shortcut, one block per group; the blocks flow into columns as wide as the dialog allows. */
export function ShortcutList() {
  return (
    <div className="shortcuts">
      {SHORTCUTS.map((g) => (
        <section key={g.group}>
          <h4>{g.group}</h4>
          <dl>
            {g.items.map((i) => (
              <div key={i.what + i.keys.join()} style={{ display: "contents" }}>
                <dt>
                  <Keys keys={i.keys} />
                </dt>
                <dd>{i.what}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
