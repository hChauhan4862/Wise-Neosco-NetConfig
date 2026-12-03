/**
 * Desktop: before an update is installed, show what is new in it and ask. Opened from the
 * header's Update button and from Settings → Updates.
 */
import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { installUpdate, useUpdate } from "../updates";
import { getActiveConnection } from "../connection";
import pkg from "../../../package.json";

let open = false;
const subs = new Set<() => void>();
export function reviewUpdate() {
  open = true;
  subs.forEach((s) => s());
}
const close = () => {
  open = false;
  subs.forEach((s) => s());
};

/** The "What's new" part of the release notes (the rest is install help), else all of it. */
export function whatsNew(notes: string): string {
  const m = /^#{1,3}\s*What['’]s new\s*$([\s\S]*?)(?=^#{1,3}\s|(?![\s\S]))/im.exec(notes);
  return (m ? m[1] : notes).trim();
}

/** Small Markdown subset (headings, lists, paragraphs, bold, code) as React elements: never raw HTML. */
export function Notes({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] =>
    s
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
      .map((part, i) => (part.startsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : part.startsWith("`") ? <code key={i}>{part.slice(1, -1)}</code> : part));
  const out: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => {
    if (list.length) out.push(<ul key={out.length}>{list}</ul>);
    list = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const item = /^(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      list.push(<li key={list.length}>{inline(item[1])}</li>);
      continue;
    }
    flush();
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    if (h) out.push(<h4 key={out.length}>{inline(h[1])}</h4>);
    else if (line) out.push(<p key={out.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="update-notes">{out.length ? out : <p className="muted">No release notes were published with this version.</p>}</div>;
}

export function UpdateReview() {
  const isOpen = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => open,
  );
  const u = useUpdate();
  if (!isOpen || u.kind !== "available") return null;
  const c = getActiveConnection();
  const install = async () => {
    close();
    if (c) await c.disconnect();
    await installUpdate();
  };
  return createPortal(
    <div className="modal-back dialog-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className="modal card action-dialog update-review"
        role="dialog"
        aria-label={`Update to ${u.version}`}
        onKeyDown={(e) => e.key === "Escape" && close()}
        onSubmit={(e) => {
          e.preventDefault();
          void install();
        }}
      >
        <h3>
          Update to {u.version}
          <span className="muted small"> · you have {pkg.version}{u.date ? ` · released ${new Date(u.date).toLocaleDateString()}` : ""}</span>
        </h3>
        <Notes text={whatsNew(u.notes)} />
        <p className="muted small">
          The app downloads the signed update, installs it and restarts. Your sites and settings stay.
          {c ? ` ${c.label} is logged out and disconnected first.` : ""}
        </p>
        <div className="actions">
          <button type="button" onClick={close}>
            Later
          </button>
          <button className="primary" autoFocus>
            Install and restart
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
