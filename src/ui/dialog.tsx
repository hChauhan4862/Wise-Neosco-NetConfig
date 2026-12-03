/**
 * In-app confirm / prompt dialogs. The browser's confirm() and prompt() are not
 * available in every desktop webview, so the app uses its own.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { debug } from "../platform/debuglog";

interface Request {
  id: number;
  title: string;
  message: string;
  okText: string;
  danger: boolean;
  /** Prompt mode: the text the user must type, or "" for free text. */
  notes?: string;
  input: { expect?: string; placeholder?: string; secret?: boolean } | null;
  resolve: (v: string | boolean | null) => void;
}

let current: Request | null = null;
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

function open(r: Omit<Request, "id" | "resolve">): Promise<string | boolean | null> {
  return new Promise((resolve) => {
    current?.resolve(current.input ? null : false);
    current = { ...r, id: ++seq, resolve };
    debug("dialog", `${r.title}: ${r.message}`);
    emit();
  });
}

function close(v: string | boolean | null) {
  const r = current;
  debug("dialog", `${r?.title ?? ""} → ${v === true ? "OK" : v === false || v === null ? "Cancel" : r?.input?.expect ? "typed the confirmation" : "entered text"}`);
  current = null;
  emit();
  r?.resolve(v);
}

export async function confirmDialog(message: string, opts: { title?: string; okText?: string; danger?: boolean; notes?: string } = {}): Promise<boolean> {
  return (await open({ title: opts.title ?? "Please confirm", message, okText: opts.okText ?? "OK", danger: !!opts.danger, notes: opts.notes, input: null })) === true;
}

/** Ask the user to type `expect` exactly (e.g. ERASE or a site name). */
export async function typeToConfirm(message: string, expect: string, opts: { title?: string; okText?: string } = {}): Promise<boolean> {
  const v = await open({ title: opts.title ?? "Please confirm", message, okText: opts.okText ?? "Delete", danger: true, input: { expect, placeholder: expect } });
  return v === expect;
}

export async function confirmPassword(message: string, title: string): Promise<string | null> {
  const value = await open({ title, message, okText: "Confirm", danger: true, input: { secret: true, placeholder: "App password" } });
  return typeof value === "string" ? value : null;
}

export function DialogHost() {
  const r = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => current,
  );
  const [text, setText] = useState("");
  const ok = useRef<HTMLButtonElement>(null);
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setText("");
    setTimeout(() => (r?.input ? inp.current?.focus() : ok.current?.focus()), 0);
  }, [r?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return null;
  const blocked = r.input?.secret ? !text : !!r.input?.expect && text !== r.input.expect;
  const done = () => { close(r.input ? text : true); setText(""); };
  return (
    <div className="modal-back dialog-back" onMouseDown={(e) => e.target === e.currentTarget && close(r.input ? null : false)}>
      <form
        className="modal card dialog"
        role="alertdialog"
        aria-labelledby="dlg-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) done();
        }}
        onKeyDown={(e) => e.key === "Escape" && close(r.input ? null : false)}
      >
        <h3 id="dlg-title">{r.title}</h3>
        <p className="dialog-msg">{r.message}</p>
        {r.notes !== undefined && <div className="update-notes" aria-label="Release notes" tabIndex={0}>{r.notes || "No release notes provided."}</div>}
        {r.input && (
          <label>
            {r.input.expect && (
              <span>
                Type <b>{r.input.expect}</b> to confirm
              </span>
            )}
            <input aria-label={r.input.secret ? "App password" : undefined} type={r.input.secret ? "password" : "text"} ref={inp} value={text} onChange={(e) => setText(e.target.value)} placeholder={r.input.placeholder} autoComplete="off" />
          </label>
        )}
        <div className="actions">
          <button type="button" onClick={() => close(r.input ? null : false)}>
            Cancel
          </button>
          <button ref={ok} className={r.danger ? "danger" : "primary"} disabled={blocked}>
            {r.okText}
          </button>
        </div>
      </form>
    </div>
  );
}
