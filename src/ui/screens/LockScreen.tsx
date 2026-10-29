import { useEffect, useState, type FormEvent } from "react";
import { Store } from "../../core/store";
import { masterPasswordProblem, WrongPassword } from "../../core/vault";
import type { KV } from "../../platform/kv";
import { Brand } from "../components/Brand";
import { isNative } from "../../platform/native";

type Mode = "loading" | "setup" | "unlock" | "forgot";

export function LockScreen({
  kv,
  relock,
  onUnlocked,
  onErased,
}: {
  kv: KV;
  relock: boolean;
  onUnlocked: (s: Store) => void;
  onErased: () => void;
}) {
  const [mode, setMode] = useState<Mode>("loading");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void Store.meta(kv)
      .then((m) => setMode(m ? "unlock" : "setup"))
      .catch((e) => setErr(String(e)));
  }, [kv]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof WrongPassword ? "Wrong password." : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === "setup") {
      const p = masterPasswordProblem(pw);
      if (p) return setErr(p);
      if (pw !== pw2) return setErr("The two passwords are different.");
      void run(async () => onUnlocked(await Store.setup(kv, pw)));
    } else if (mode === "unlock") {
      void run(async () => {
        const s = await Store.unlock(kv, pw);
        setPw("");
        onUnlocked(s);
      });
    } else if (mode === "forgot") {
      if (confirm !== "ERASE") return setErr("Type ERASE in capitals to confirm.");
      void run(async () => {
        await Store.erase(kv);
        setPw("");
        setConfirm("");
        setMode("setup");
        onErased();
      });
    }
  };

  return (
    <div className="lockscreen">
      <form className="card lockcard" onSubmit={submit}>
        <Brand big size={44} sub={`${isNative() ? "Desktop" : "Web"} · data stays on this ${isNative() ? "computer" : "browser"}`} />
        {mode === "loading" && <p>Loading…</p>}
        {mode === "setup" && (
          <>
            <h2>Set a password</h2>
            <p className="muted">
              All data is encrypted with a key that only this password unlocks. <b>There is no way to recover it</b>: if you forget the
              password, the only option is to erase everything and start again (from your Excel export).
            </p>
            <label>
              Password
              <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
            </label>
            <label>
              Repeat password
              <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? "Encrypting…" : "Set password"}
            </button>
          </>
        )}
        {mode === "unlock" && (
          <>
            <h2>{relock ? "Locked" : "Unlock"}</h2>
            {relock && <p className="muted">Locked after inactivity. A console session stays connected in the background.</p>}
            <label>
              Password
              <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
            </label>
            <button className="primary" disabled={busy || !pw}>
              {busy ? "Unlocking…" : "Unlock"}
            </button>
            <button type="button" className="link" onClick={() => (setMode("forgot"), setErr(null))}>
              Forgot password?
            </button>
          </>
        )}
        {mode === "forgot" && (
          <>
            <h2>Erase everything</h2>
            <p className="muted">
              The password cannot be reset. Erasing deletes all sites, credentials and history stored {isNative() ? "on this computer" : "in this browser"}. You can
              then set a new password and import your last Excel export.
            </p>
            <label>
              Type <b>ERASE</b> to confirm
              <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoFocus />
            </label>
            <button className="danger" disabled={busy || confirm !== "ERASE"}>
              Erase all data
            </button>
            <button type="button" className="link" onClick={() => (setMode("unlock"), setErr(null))}>
              Back
            </button>
          </>
        )}
        {err && <p className="error">{err}</p>}
      </form>
    </div>
  );
}
