/**
 * Shown when the connected device asks for a login (or forces a new one): pick one of the
 * credentials, or type it yourself in the console. A new login is only typed after it is
 * confirmed here. Rendered inside the Connect page, so it stays hidden while the app is
 * locked or another page is open.
 */
import { useEffect, useMemo, useState } from "react";
import type { Login } from "../../core/cli/session";
import { DEFAULT_CREDENTIAL } from "../../core/schema";
import { resetCredentialProblems } from "../../core/rules";
import { Icon } from "./Icon";

export type Ask =
  | { kind: "login"; ssh?: boolean; rejected: Login | null; reason: string | null; resolve: (l: Login | null) => void }
  | { kind: "new"; step: "username" | "password"; rejected: string | null; keepUsername: string | null; resolve: (l: Login | null) => void };

export function LoginAsk({
  ask,
  credentials,
  resetName,
}: {
  ask: Ask;
  /** User-defined credentials. */
  credentials: Login[];
  /** The credential marked "Use for Reset" (pre-selected for a forced change). */
  resetName: string | null;
}) {
  if (ask.kind === "login") return <AskLogin ask={ask} credentials={credentials} />;
  return <AskNew ask={ask} credentials={credentials.filter((c) => c.username.toLowerCase() !== "cisco")} resetName={resetName} />;
}

function Frame({ title, children, onSubmit }: { title: string; children: React.ReactNode; onSubmit: () => void }) {
  return (
    <div className="modal-back dialog-back login-ask-back">
      <form
        className="modal card action-dialog login-ask"
        role="dialog"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <h3>{title}</h3>
        {children}
      </form>
    </div>
  );
}

function AskLogin({ ask, credentials }: { ask: Extract<Ask, { kind: "login" }>; credentials: Login[] }) {
  const first = credentials.find((c) => c.name !== ask.rejected?.name) ?? credentials[0];
  const [name, setName] = useState(first?.name ?? "");
  const [typing, setTyping] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const chosen = credentials.find((c) => c.name === name) ?? null;
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && ask.resolve(null);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [ask]);
  return (
    <Frame
      title="The device asks for a login"
      onSubmit={() => (typing ? username && password && ask.resolve({ name: "Manual login", username, password }) : chosen && ask.resolve(chosen))}
    >
      {ask.rejected && (
        <div className="banner bad">
          <span>
            “{ask.rejected.name}” (user {ask.rejected.username}) was refused{ask.reason ? `: ${ask.reason}` : ""}. Choose another one.
          </span>
        </div>
      )}
      {typing ? (
        <div className="form-grid">
          <label>
            SSH username
            <input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <label>
            SSH password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        </div>
      ) : (
        <div className="cred-list" role="radiogroup" aria-label="Credential">
          {credentials.map((c) => (
            <label key={c.name} className={`cred-item${name === c.name ? " active" : ""}`}>
              <input type="radio" name="login-cred" checked={name === c.name} onChange={() => setName(c.name)} />
              <span>
                <b>{c.name}</b> <span className="muted">user {c.username}</span>
                {ask.rejected?.name === c.name && (
                  <span className="cred-icon bad" title="Refused just now" aria-label="Refused just now">
                    <Icon name="x-circle" size={14} />
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
      )}
      <div className="actions">
        {typing ? (
          <button type="button" onClick={() => setTyping(false)}>
            Back
          </button>
        ) : (
          <>
            <button type="button" onClick={() => (ask.ssh ? setTyping(true) : ask.resolve(null))}>
              I'll type it
            </button>
            <button
              type="button"
              onClick={() =>
                ask.resolve({
                  name: String(DEFAULT_CREDENTIAL.name),
                  username: String(DEFAULT_CREDENTIAL.username),
                  password: String(DEFAULT_CREDENTIAL.password),
                })
              }
            >
              Use default
            </button>
          </>
        )}
        <button className="primary" disabled={typing ? !username || !password : !chosen}>
          Log in
        </button>
      </div>
    </Frame>
  );
}

function AskNew({ ask, credentials, resetName }: { ask: Extract<Ask, { kind: "new" }>; credentials: Login[]; resetName: string | null }) {
  const rows = useMemo(
    () =>
      credentials.map((c) => {
        const problems = resetCredentialProblems(c.username, c.password);
        const why =
          ask.keepUsername && c.username !== ask.keepUsername
            ? `The username “${ask.keepUsername}” was already typed: only a credential with that username fits.`
            : (problems[0] ?? null);
        return { c, why };
      }),
    [credentials, ask.keepUsername],
  );
  const first = rows.find((r) => !r.why && r.c.name === resetName) ?? rows.find((r) => !r.why);
  const [name, setName] = useState(first?.c.name ?? "");
  const [show, setShow] = useState(false);
  const chosen = rows.find((r) => r.c.name === name && !r.why)?.c ?? null;
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && ask.resolve(null);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [ask]);
  return (
    <Frame title="The device requires a new username and password" onSubmit={() => chosen && ask.resolve(chosen)}>
      <p className="muted small">
        A factory-new device (or an expired login) must get a new login before it can be used. Choose the one to set: nothing is typed until you
        confirm. The password must follow the device rules (8+ characters, 3 kinds of characters, no username, no “cisco”…).
      </p>
      {ask.rejected && (
        <div className="banner bad">
          <span>The device refused it: {ask.rejected}</span>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="banner warn">Add a credential under Inventory → Credentials first, or type the new login yourself.</p>
      ) : (
        <div className="cred-list" role="radiogroup" aria-label="New login">
          {rows.map(({ c, why }) => (
            <label key={c.name} className={`cred-item${name === c.name ? " active" : ""}${why ? " unfit" : ""}`} title={why ?? ""}>
              <input type="radio" name="new-cred" checked={name === c.name} disabled={!!why} onChange={() => setName(c.name)} />
              <span>
                <b>{c.name}</b> <span className="muted">user {c.username}</span>
                {c.name === resetName && (
                  <span className="cred-icon" title="Use for Reset" aria-label="Use for Reset">
                    <Icon name="key" size={14} />
                  </span>
                )}
                {why && <small className="error"> {why}</small>}
              </span>
            </label>
          ))}
        </div>
      )}
      {chosen && (
        <table className="grid compact kv">
          <tbody>
            <tr>
              <th>Username</th>
              <td>
                <b>{chosen.username}</b>
              </td>
            </tr>
            <tr>
              <th>Password</th>
              <td>
                <code>{show ? chosen.password : "•".repeat(Math.min(chosen.password.length, 16))}</code>{" "}
                <button type="button" className="linkish small" onClick={() => setShow(!show)}>
                  {show ? "hide" : "show"}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      )}
      <p className="muted small">After it is set, the app saves the configuration so the new login survives a restart.</p>
      <div className="actions">
        <button type="button" onClick={() => ask.resolve(null)} title="Type the new username and password in the console yourself">
          I'll type it
        </button>
        <button className="primary" disabled={!chosen}>
          Set this login
        </button>
      </div>
    </Frame>
  );
}
