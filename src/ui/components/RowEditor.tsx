import { useMemo, useState, type FormEvent } from "react";
import { parseCell } from "../../core/net";
import { resetCredentialProblems, RESET_EXAMPLE } from "../../core/rules";
import { cellText, rowKey, type Row, type TableDef } from "../../core/schema";
import type { Suggest } from "./suggest";

/** Add/edit form for one row of any table. */
export function RowEditor({
  def,
  row,
  existing,
  suggest,
  onSave,
  onClose,
  adding = false,
}: {
  /** A new row with some values filled in already (the title then says Add). */
  adding?: boolean;
  /** Values from the other tables, offered while typing. */
  suggest?: Suggest;
  def: TableDef;
  row: Row | null;
  /** Other rows' keys, to block duplicates. */
  existing: Set<string>;
  onSave: (r: Row) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState<Record<string, string>>(() =>
    Object.fromEntries(def.columns.map((c) => [c.key, row ? cellText(c, row[c.key]) : c.type === "bool" ? "No" : ""])),
  );
  const [showPw, setShowPw] = useState(false);
  const parsed = useMemo(() => {
    const out: Row = {};
    const problems: Record<string, string> = {};
    for (const c of def.columns) {
      const { value, problem } = parseCell(c, text[c.key]);
      out[c.key] = value;
      if (problem) problems[c.key] = problem;
      else if (c.required && (value === null || value === "")) problems[c.key] = `${c.header} is required.`;
    }
    const k = rowKey(def, out);
    if (!problems[def.key[0]] && existing.has(k)) problems[def.key[0]] = "Another row already uses this.";
    return { out, problems };
  }, [text, def, existing]);

  const resetProblems = def.id === "credentials" && parsed.out.reset === true ? resetCredentialProblems(String(parsed.out.username ?? ""), String(parsed.out.password ?? "")) : [];
  const ok = Object.keys(parsed.problems).length === 0 && resetProblems.length === 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ok) onSave(parsed.out);
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal card" onSubmit={submit}>
        <h3>
          {row && !adding ? "Edit" : "Add"} {def.title.replace(/s$/, "").toLowerCase()}
        </h3>
        <div className="form-grid">
          {def.columns.map((c) => (
            <label key={c.key} className={c.key === "notes" || c.key === "description" ? "wide" : ""}>
              <span>
                {c.header}
                {c.required && " *"}
              </span>
              {c.type === "bool" ? (
                <select value={text[c.key]} onChange={(e) => setText({ ...text, [c.key]: e.target.value })}>
                  <option>No</option>
                  <option>Yes</option>
                </select>
              ) : c.type === "enum" ? (
                <select value={text[c.key]} onChange={(e) => setText({ ...text, [c.key]: e.target.value })}>
                  <option value="">—</option>
                  {c.options!.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <div className={c.type === "password" ? "pw" : ""}>
                  <input
                    list={suggest?.(def.id, c.key, text)?.length ? `dl-${c.key}` : undefined}
                    type={c.type === "password" && !showPw ? "password" : "text"}
                    value={text[c.key]}
                    placeholder={c.example !== undefined && c.example !== null ? String(c.example) : ""}
                    onChange={(e) => setText({ ...text, [c.key]: e.target.value })}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {(() => {
                    const opts = suggest?.(def.id, c.key, text);
                    return opts?.length ? (
                      <datalist id={`dl-${c.key}`}>
                        {opts.slice(0, 500).map((o) => (
                          <option key={o} value={o} />
                        ))}
                      </datalist>
                    ) : null;
                  })()}
                  {c.type === "password" && (
                    <button type="button" onClick={() => setShowPw(!showPw)}>
                      {showPw ? "Hide" : "Show"}
                    </button>
                  )}
                </div>
              )}
              <small className={parsed.problems[c.key] ? "error" : "muted"}>{parsed.problems[c.key] ?? c.help}</small>
            </label>
          ))}
        </div>
        {def.id === "credentials" && parsed.out.reset === true && (
          <div className={`rules ${resetProblems.length ? "bad" : "good"}`}>
            <b>Reset credential – Catalyst 1300 rules</b>
            {resetProblems.length === 0 ? (
              <p>✓ Meets all rules. The switch also checks its own breached-password list.</p>
            ) : (
              <ul>
                {resetProblems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            <small className="muted">Example of a valid password: {RESET_EXAMPLE} (don’t use the example itself).</small>
          </div>
        )}
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={!ok}>
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
