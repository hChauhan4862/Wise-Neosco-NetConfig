import { describe, expect, it } from "vitest";
import { CliSession, clean, parsePrompt } from "./session";
import { SimSwitch } from "./sim";
import { resetCredentialProblems } from "../rules";

const factory = { name: "Factory default", username: "cisco", password: "cisco" };
const reset = { name: "Plant admin", username: "netadmin", password: "Neo#Plant-27x" };
const check = (r: typeof reset) => resetCredentialProblems(r.username, r.password)[0] ?? null;

describe("prompt", () => {
  it("parses prompts", () => {
    expect(parsePrompt("SW1#")).toEqual({ host: "SW1", mode: "privileged" });
    expect(parsePrompt("Switch>")).toEqual({ host: "Switch", mode: "user" });
    expect(parsePrompt("B1-SW(config-if)#")).toEqual({ host: "B1-SW", mode: "config" });
    expect(parsePrompt("% Invalid input #")).toBeNull();
    expect(parsePrompt("#")).toBeNull();
  });
  it("cleans escapes", () => {
    expect(clean("\x1b[2Jab\r\nc\bd")).toBe("ab\nd");
  });
});

describe("login", () => {
  it("logs in with a working credential", async () => {
    const sim = new SimSwitch({ hostname: "CORE", users: { admin: "Adm1n#Pass" } });
    const s = new CliSession(sim);
    const r = await s.login({ login: { name: "Admin", username: "admin", password: "Adm1n#Pass" }, reset });
    expect(r).toMatchObject({ hostname: "CORE", mode: "privileged", changed: false });
    expect(r.credential.name).toBe("Admin");
    expect(r.persisted).toBeNull();
    expect(sim.log.some((l) => l.includes("copy running-config"))).toBe(false);
    expect(sim.log).toContain("cli:terminal datadump");
  });

  it("factory C1300: sets the reset credential when the switch forces a change", async () => {
    const sim = new SimSwitch({ hostname: "switch", factory: true, accept: (u, p) => !check({ name: "", username: u, password: p }) });
    const s = new CliSession(sim);
    const r = await s.login({ login: factory, reset, checkReset: check });
    expect(r.changed).toBe(true);
    expect(r.credential).toEqual(reset);
    expect(sim.users).toEqual({ netadmin: "Neo#Plant-27x" });
    expect(r.mode).toBe("privileged");
    expect(r.usedLogin.name).toBe("Factory default");
    // The new account is saved so it survives a reboot.
    expect(r.persisted).toBe("saved");
    expect(sim.startupUsers).toEqual(["netadmin"]);
  });

  it("factory C1300 without a reset credential stops with a clear message", async () => {
    const s = new CliSession(new SimSwitch({ factory: true }));
    await expect(s.login({ login: factory, reset: null })).rejects.toThrow(/Use for Reset/);
  });

  it("refuses to type a reset password that breaks the switch rules", async () => {
    const s = new CliSession(new SimSwitch({ factory: true }));
    const weak = { name: "Weak", username: "netadmin", password: "Cisco123" };
    await expect(s.login({ login: factory, reset: weak, checkReset: check })).rejects.toThrow(/does not meet the switch rules/);
  });

  it("reports a rejected credential instead of looping", async () => {
    const s = new CliSession(new SimSwitch({ users: { admin: "Right#Pass9" } }));
    await expect(s.login({ login: { name: "Old", username: "admin", password: "wrong" }, reset })).rejects.toThrow(/rejected “Old”/);
  });

  it("stops when the switch refuses the new password", async () => {
    const s = new CliSession(new SimSwitch({ factory: true, accept: () => false }));
    await expect(s.login({ login: factory, reset, checkReset: check })).rejects.toThrow(/did not accept the password/);
  });

  it("a console still logged in is logged out and the credential is really tested", async () => {
    const sim = new SimSwitch({ users: { admin: "Right#Pass9" }, loggedInAs: "admin" });
    const ok = await new CliSession(sim).login({ login: { name: "A", username: "admin", password: "Right#Pass9" }, reset, reauthenticate: true });
    expect(ok).toMatchObject({ verified: true, wasLoggedIn: true });
    expect(sim.log).toContain("cli:exit");

    const sim2 = new SimSwitch({ users: { admin: "Right#Pass9" }, loggedInAs: "admin" });
    await expect(
      new CliSession(sim2).login({ login: { name: "Random", username: "test", password: "whatever" }, reset, reauthenticate: true }),
    ).rejects.toThrow(/rejected “Random”/);
  });

  it("a console without login does not verify the credential", async () => {
    const sim = new SimSwitch({ loggedInAs: "x", noLogin: true });
    const r = await new CliSession(sim).login({ login: { name: "T", username: "test", password: "x" }, reset, reauthenticate: true });
    expect(r.verified).toBe(false);
  });

  it("logout is confirmed, and the C1300 'press Enter twice' prompt is answered at the next login", async () => {
    const sim = new SimSwitch({ hostname: "B2-OA-SW", users: { hs: "Neo#Plant-27x" }, loggedInAs: "hs", autobaud: true });
    expect(await CliSession.logout(sim)).toBe(true);
    const s = new CliSession(sim);
    const r = await s.login({ login: { name: "Plant login", username: "hs", password: "Neo#Plant-27x" }, reset, reauthenticate: true });
    expect(r).toMatchObject({ hostname: "B2-OA-SW", verified: true });
  }, 30_000);

  it("logout without an answer is reported", async () => {
    const quiet = new SimSwitch({ loggedInAs: "x" });
    quiet.write = async () => {};
    expect(await CliSession.logout(quiet)).toBe(false);
  });

  it("enters enable mode with the login password", async () => {
    const sim = new SimSwitch({ hostname: "ACC", users: { admin: "Adm1n#Pass" }, userMode: true, ios: true });
    const r = await new CliSession(sim).login({ login: { name: "A", username: "admin", password: "Adm1n#Pass" }, reset });
    expect(r.mode).toBe("privileged");
    expect(sim.log).toContain("cli:terminal length 0");
    expect(sim.log).not.toContain("cli:terminal datadump");
  });
});
