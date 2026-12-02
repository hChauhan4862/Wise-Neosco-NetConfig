import { describe, expect, it } from "vitest";
import { debugRx, debugTx, setDebugEnabled, setSecrets, takeQueued } from "./debuglog";

const enc = new TextEncoder();
const rx = (s: string) => debugRx("COM5", enc.encode(s));
const lines = () =>
  takeQueued()
    .trim()
    .split("\n")
    .map((l) => l.replace(/^\S+\s+/, ""));

describe("debug log of console traffic", () => {
  setDebugEnabled(true);
  setSecrets([]);

  it("a password typed key by key is never logged, even though the device echoes *", () => {
    takeQueued();
    rx("\r\nUser Name:");
    for (const c of "netops") debugTx("COM5", c), rx(c);
    debugTx("COM5", "\r");
    rx("\r\nPassword:");
    for (const c of "Blue#Harbor-58z") debugTx("COM5", c), rx("*");
    debugTx("COM5", "\r");
    rx("\r\nswitch#");
    const log = lines();
    expect(log.join("\n")).not.toContain("Blue#Harbor-58z");
    expect(log.join("\n")).not.toMatch(/Harbor|58z/);
    expect(log).toContain("tx      COM5 | netops\\r");
    expect(log).toContain("tx      COM5 | •••• (15 characters typed at a password prompt)\\r");
  });

  it("typed commands are one entry per line; lines the app sends stay whole", () => {
    takeQueued();
    for (const c of "show run") debugTx("COM5", c), rx(c);
    debugTx("COM5", "\r");
    debugTx("COM5", "terminal length 0\r");
    const tx = lines().filter((l) => l.startsWith("tx"));
    expect(tx).toEqual(["tx      COM5 | show run\\r", "tx      COM5 | terminal length 0\\r"]);
  });

  it("a new prompt after a password line is not masked any more", () => {
    takeQueued();
    rx("\r\nEnter new password: ");
    debugTx("COM5", "secret#Pass1\r");
    rx("\r\nConfirm new password: ");
    debugTx("COM5", "secret#Pass1\r");
    rx("\r\nswitch#");
    debugTx("COM5", "show clock\r");
    const tx = lines().filter((l) => l.startsWith("tx"));
    expect(tx.join("\n")).not.toContain("secret#Pass1");
    expect(tx[tx.length - 1]).toBe("tx      COM5 | show clock\\r");
  });
});
