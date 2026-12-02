import { describe, expect, it } from "vitest";
import { CliSession, type Login, type LoginPolicy } from "./session";
import { SimSwitch } from "./sim";
import { resetCredentialProblems } from "../rules";

const old: Login = { name: "Old", username: "hs", password: "Old#Plant-49k" };
const ops: Login = { name: "Ops", username: "netops", password: "Blue#Harbor-58z" };
const accept = (u: string, p: string) => resetCredentialProblems(u, p).length === 0;

// The real Catalyst 1300 boot after a factory reset (shortened).
const BOOT = [
  "BOOTP ubi: StartAllocated DMA buffer from mvDmaDrv (v1)",
  "*** Running SW Ver. 4.1.3.36  Date May 19 2024  Time 11:30:08 ***",
  "HW Revision is V01",
  "19-May-2024 11:32:21 %INIT-I-InitCompleted: Initialization task is completed",
  ">",
  "Unit number 1 active enabled",
  "The SSH Server is generating a default RSA key.",
  "Generating RSA private key, 2048 bit long modulus",
  ">lcli",
];

/** A policy that answers from a list and records what it was asked. */
function asker(creds: (Login | null)[], fresh: (Login | null)[] = []) {
  const asked: { rejected: string | null }[] = [];
  const askedNew: { step: string; rejected: string | null; keep: string | null }[] = [];
  const policy: LoginPolicy = {
    timeoutMs: 20_000,
    credential: async ({ rejected }) => {
      asked.push({ rejected: rejected?.name ?? null });
      return creds.shift() ?? null;
    },
    newCredential: async ({ step, rejected, keepUsername }) => {
      askedNew.push({ step, rejected, keep: keepUsername });
      return fresh.shift() ?? null;
    },
  };
  return { policy, asked, askedNew };
}

describe("login by what the console shows", () => {
  it("waits for a booting switch without pressing keys, then logs in", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: old.password }, boot: BOOT, bootMs: 900, emptyUserFails: true });
    const { policy, asked } = asker([old]);
    const r = await new CliSession(sim).loginWith(policy);
    expect(r).toMatchObject({ hostname: "SW", verified: true });
    expect(sim.log.filter((l) => l.startsWith("boot:"))).toEqual([]);
    expect(sim.failures).toBe(0);
    expect(asked).toHaveLength(1);
  }, 30_000);

  it("the 'User Name:' printed during baud-rate detection does not ask twice", async () => {
    // Starts in the baud-rate detection (boot finished): its first Enter prints "User Name:" early.
    const sim = new SimSwitch({ hostname: "SW", users: { hs: old.password }, emptyUserFails: true, boot: [], bootMs: 10 });
    const { policy, asked } = asker([old, old]);
    const r = await new CliSession(sim).loginWith(policy);
    expect(r.verified).toBe(true);
    expect(asked).toHaveLength(1);
    expect(sim.failures, JSON.stringify(sim.log)).toBe(0);
  });

  it("a login prompt already on screen (seen while finding the baud rate) costs no failed attempt", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: old.password }, emptyUserFails: true });
    const r = await new CliSession(sim).loginWith({ ...asker([old]).policy, seed: "\r\n\r\nUser Name:" });
    expect(r.verified).toBe(true);
    expect(sim.failures).toBe(0);
    expect(sim.log[0]).toBe("user:hs");
  });

  it("after 'authentication failed / press ENTER key to retry' it presses Enter and asks again", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { netops: ops.password }, emptyUserFails: true });
    const { policy, asked } = asker([old, ops]);
    const r = await new CliSession(sim).loginWith({ ...policy, seed: "User Name:" });
    expect(r.credential.name).toBe("Ops");
    expect(asked).toEqual([{ rejected: null }, { rejected: "Old" }]);
  });

  it("forced change: the new login is asked for (confirmed) and set", async () => {
    const sim = new SimSwitch({ hostname: "SW", factory: true, accept });
    const factory: Login = { name: "default", username: "cisco", password: "cisco" };
    const { policy, askedNew } = asker([factory], [ops]);
    const r = await new CliSession(sim).loginWith(policy);
    expect(r).toMatchObject({ changed: true, persisted: "saved", verified: true });
    expect(r.credential.name).toBe("Ops");
    expect(sim.users).toEqual({ netops: ops.password });
    expect(askedNew[0]).toMatchObject({ step: "username", rejected: null });
    // The rules the device prints before asking are not a refusal: asked only once.
    expect(askedNew).toHaveLength(1);
  });

  it("forced change: a refused password asks again, keeping the username", async () => {
    const sim = new SimSwitch({ hostname: "SW", factory: true, accept });
    const weak: Login = { name: "Weak", username: "netops", password: "short" };
    const good: Login = { name: "Good", username: "netops", password: "Blue#Harbor-58z" };
    const { policy, askedNew } = asker([{ name: "default", username: "cisco", password: "cisco" }], [weak, good]);
    const r = await new CliSession(sim).loginWith(policy);
    expect(r.credential.name).toBe("Good");
    expect(askedNew[1]).toMatchObject({ step: "password", keep: "netops" });
    expect(askedNew[1].rejected).toMatch(/complexity/);
  });

  it("the person types the login: the app does not type, and finishes when the prompt appears", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: old.password } });
    const { policy } = asker([null]);
    const s = new CliSession(sim);
    const done = s.loginWith({ ...policy, seed: "User Name:" });
    await new Promise((r) => setTimeout(r, 900));
    await sim.write("hs\r");
    await new Promise((r) => setTimeout(r, 50));
    await sim.write(`${old.password}\r`);
    const r = await done;
    expect(r).toMatchObject({ manual: true, verified: false, hostname: "SW" });
    expect(sim.log.filter((l) => l.startsWith("user:") || l.startsWith("pass:"))).toEqual(["user:hs", `pass:${old.password}`]);
  });

  it("never types into a boot countdown or boot menu", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: old.password } });
    const s = new CliSession(sim);
    const done = s.loginWith({ ...asker([old]).policy, timeoutMs: 2500, seed: "Autoboot in 3 seconds - press RETURN or Esc. to abort and enter prom." });
    await expect(done).rejects.toThrow(/in time/);
    expect(sim.log).toEqual([]);
    const s2 = new CliSession(new SimSwitch());
    await expect(s2.loginWith({ ...asker([old]).policy, seed: "switch: " })).rejects.toThrow(/boot menu/);
  });
});
