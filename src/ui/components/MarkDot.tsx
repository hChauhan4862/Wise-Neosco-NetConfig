import type { Row } from "../../core/schema";
import { markOf, markText, type Connected } from "../connection";

/** Green: the connected device. Dark grey: chosen in Connect instead. Grey: same model. */
export function MarkDot({ c, sw }: { c: Connected | null; sw: Row }) {
  const m = markOf(c, sw);
  if (!c || !m) return null;
  const t = markText(c, m);
  return <span className={`mark-dot ${m}`} role="img" aria-label={t} title={t} />;
}

/** Toggle: show only the connected device and the switches of its model. */
export function MarkFilter({ c, on, set, count }: { c: Connected | null; on: boolean; set: (v: boolean) => void; count: number }) {
  if (!c) return null;
  const what = c.model ?? "connected device";
  return (
    <button
      type="button"
      className="mark-filter"
      aria-pressed={on}
      onClick={() => set(!on)}
      title={on ? "Show every switch again" : `Show only the connected device and the other ${what} switches`}
    >
      <span className={`mark-dot ${c.identified ? "connected" : "chosen"}`} aria-hidden />
      Connected: {what} <span className="count">{count}</span>
    </button>
  );
}
