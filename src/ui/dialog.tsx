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
  /**
   * Prompt mode: `expect` is the text the user must type; `check` validates a password
   * (the dialog stays open, with an error, until it passes or is cancelled).
   */
  input: { expect?: string; placeholder?: string; check?: (v: string) => Promise<boolean> } | null;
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

export async function confirmDialog(message: string, opts: { title?: string; okText?: string; danger?: boolean } = {}): Promise<boolean> {
  return (await open({ title: opts.title ?? "Please confirm", message, okText: opts.okText ?? "OK", danger: !!opts.danger, input: null })) === true;
}

/** Ask for the app password before a risky action; true once the right one is entered. */
export async function passwordConfirm(
  message: string,
  check: (password: string) => Promise<boolean>,
  opts: { title?: string; okText?: string } = {},
): Promise<boolean> {
  const v = await open({ title: opts.title ?? "Confirm with the app password", message, okText: opts.okText ?? "Confirm", danger: true, input: { check } });
  return typeof v === "string";
}

/** Ask the user to type `expect` exactly (e.g. ERASE or a site name). */
export async function typeToConfirm(message: string, expect: string, opts: { title?: string; okText?: string } = {}): Promise<boolean> {
  const v = await open({ title: opts.title ?? "Please confirm", message, okText: opts.okText ?? "Delete", danger: true, input: { expect, placeholder: expect } });
  return v === expect;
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
  const [err, setErr] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const ok = useRef<HTMLButtonElement>(null);
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setText("");
    setErr(null);
    setTimeout(() => (r?.input ? inp.current?.focus() : ok.current?.focus()), 0);
  }, [r?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return null;
  const secret = !!r.input?.check;
  const blocked = (!!r.input?.expect && text !== r.input.expect) || (secret && (!text || checking));
  const done = async () => {
    if (r.input?.check) {
      setChecking(true);
      const good = await r.input.check(text);
      setChecking(false);
      debug("confirm", good ? "app password accepted" : "wrong app password");
      if (!good) {
        setErr("That is not the app password.");
        inp.current?.select();
        return;
      }
    }
    close(r.input ? text : true);
  };
  return (
    <div className="modal-back dialog-back" onMouseDown={(e) => e.target === e.currentTarget && close(r.input ? null : false)}>
      <form
        className="modal card dialog"
        role="alertdialog"
        aria-labelledby="dlg-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) void done();
        }}
        onKeyDown={(e) => e.key === "Escape" && close(r.input ? null : false)}
      >
        <h3 id="dlg-title">{r.title}</h3>
        <p className="dialog-msg">{r.message}</p>
        {r.input && (
          <label>
            {r.input.expect && (
              <span>
                Type <b>{r.input.expect}</b> to confirm
              </span>
            )}
            {secret && <span>App password</span>}
            <input
              ref={inp}
              type={secret ? "password" : "text"}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setErr(null);
              }}
              placeholder={r.input.placeholder}
              autoComplete={secret ? "current-password" : "off"}
              aria-invalid={!!err}
            />
            {err && <small className="error">{err}</small>}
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
