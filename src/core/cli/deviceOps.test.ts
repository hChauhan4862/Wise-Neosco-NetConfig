import { describe, expect, it } from "vitest";
import { CliSession, promptCovered, type Login } from "./session";
import { SimSwitch } from "./sim";
import { clockSetCommand, newLoginProblems, parseTimezone, timezoneCommand } from "./actions";
import { changeCredential, syncClock } from "./deviceOps";
import { resetCredentialProblems } from "../rules";

const admin: Login = { name: "Old", username: "hs", password: "Old#Plant-49k" };
const next: Login = { name: "New", username: "netops", password: "Blue#Harbor-58z" };
const accept = (u: string, p: string) => resetCredentialProblems(u, p).length === 0;

async function loggedIn(sim: SimSwitch) {
  const s = new CliSession(sim);
  await s.login({ login: admin, reset: null });
  return s;
}

describe("actions", () => {
  it("builds clock commands", () => {
    const d = new Date(Date.UTC(2026, 11, 2, 7, 24, 5));
    expect(clockSetCommand(d, 0)).toBe("clock set 07:24:05 2 Dec 2026");
    expect(clockSetCommand(d, 330)).toBe("clock set 12:54:05 2 Dec 2026");
    expect(clockSetCommand(d, -480)).toBe("clock set 23:24:05 1 Dec 2026");
    expect(timezoneCommand("c1300", "IST", 330)).toBe("clock timezone IST +5 minutes 30");
    expect(timezoneCommand("c1300", "CET", 60)).toBe("clock timezone CET +1");
    expect(timezoneCommand("iosxe", "PST", -480)).toBe("clock timezone PST -8 0");
  });
  it("reads the time zone of a running config", () => {
    expect(parseTimezone("hostname X\nclock timezone IST +5 minutes 30\n")).toEqual({ name: "IST", minutesEast: 330 });
    expect(parseTimezone("clock timezone PST -8 0")).toEqual({ name: "PST", minutesEast: -480 });
    expect(parseTimezone("hostname X")).toBeNull();
  });
  it("checks a new login against the switch rules", () => {
    expect(newLoginProblems("c1300", "netops", "short")).not.toHaveLength(0);
    expect(newLoginProblems("c1300", next.username, next.password)).toHaveLength(0);
    expect(newLoginProblems("iosxe", "a b", "x")[0]).toMatch(/Username/);
  });
});

describe("factory reset", () => {
  it("C1300: reload factory-default, answers Y", async () => {
    const sim = new SimSwitch({ hostname: "BKP-SW", users: { hs: admin.password } });
    const s = await loggedIn(sim);
    const out = await s.factoryReset("c1300");
    expect(sim.factoryResets).toBe(1);
    expect(sim.users).toEqual({ cisco: "cisco" });
    expect(out).toMatch(/Resetting device/);
  }, 20_000);
});

describe("clock", () => {
  it("sets the zone and the local time, then saves", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: admin.password } });
    const s = await loggedIn(sim);
    const now = new Date(Date.UTC(2026, 11, 2, 7, 24, 5));
    const r = await syncClock(s, { family: "c1300", now: () => now, setZone: { name: "IST", minutesEast: 330 }, switchZone: 0 });
    expect(r.sent).toEqual(["clock timezone IST +5 minutes 30", "clock set 12:54:05 2 Dec 2026"]);
    expect(sim.timezone).toBe("IST +5 minutes 30");
    expect(sim.clock).toBe("12:54:05 2 Dec 2026");
    expect(sim.log).toContain("cli:copy running-config startup-config");
    expect(r.clock).toContain("12:54:05");
  });
  it("continues when a log message covers the prompt after the time zone", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: admin.password }, coverPrompt: true });
    const s = await loggedIn(sim);
    const now = new Date(Date.UTC(2026, 11, 2, 7, 24, 5));
    await syncClock(s, { family: "c1300", now: () => now, setZone: { name: "IST", minutesEast: 330 }, switchZone: 0 });
    expect(sim.clock).toBe("12:54:05 2 Dec 2026");
    expect(sim.log).toContain("cli:copy running-config startup-config");
  });
  it("detects a covered prompt", () => {
    expect(promptCovered("x\nSW(config)#02-Dec-2026 21:34:12 %TIMEMANAGE-N: done\n\n")).toBe(true);
    expect(promptCovered("SW(config)#")).toBe(false);
    expect(promptCovered("show\nline one\n")).toBe(false);
  });
  it("without a zone: the switch's own zone, nothing saved", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: admin.password } });
    const s = await loggedIn(sim);
    const now = new Date(Date.UTC(2026, 11, 2, 7, 24, 5));
    await syncClock(s, { family: "c1300", now: () => now, setZone: null, switchZone: 0 });
    expect(sim.clock).toBe("07:24:05 2 Dec 2026");
    expect(sim.log).not.toContain("cli:copy running-config startup-config");
  });
});

describe("change credential", () => {
  const serialTest = (sim: SimSwitch) => async (l: Login, s: CliSession) => void (await s.relogin(sim, l));

  it("adds the user, proves it, then removes the old one", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: admin.password }, accept });
    const s = await loggedIn(sim);
    const r = await changeCredential(s, { family: "c1300", next, remove: ["hs"], testLogin: serialTest(sim) });
    expect(r.removed).toEqual(["hs"]);
    expect(sim.users).toEqual({ netops: next.password });
    expect(sim.startupUsers).toEqual(["netops"]);
  }, 20_000);

  it("never removes the old user when the new login fails", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: admin.password }, accept });
    const s = await loggedIn(sim);
    await expect(
      changeCredential(s, {
        family: "c1300",
        next,
        remove: ["hs"],
        testLogin: async () => {
          throw new Error("rejected");
        },
      }),
    ).rejects.toThrow(/No account was removed/);
    expect(sim.users.hs).toBe(admin.password);
  });

  it("refuses a password the switch would reject, before sending anything", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: admin.password }, accept });
    const s = await loggedIn(sim);
    await expect(changeCredential(s, { family: "c1300", next: { ...next, password: "abc12345" }, remove: [], testLogin: serialTest(sim) })).rejects.toThrow(/cannot be set/);
    expect(sim.applied).toHaveLength(0);
  });

  it("only changes the password when the username stays", async () => {
    const sim = new SimSwitch({ hostname: "SW", users: { hs: admin.password }, accept });
    const s = await loggedIn(sim);
    const same = { ...next, username: "hs" };
    const r = await changeCredential(s, { family: "c1300", next: same, remove: ["hs"], testLogin: serialTest(sim) });
    expect(r.removed).toEqual([]);
    expect(sim.users).toEqual({ hs: next.password });
  });
});
