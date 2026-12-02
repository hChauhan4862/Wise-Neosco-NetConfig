import { describe, expect, it } from "vitest";
import { consoleKey, isPaste, pasteLines } from "./keys";

describe("console keys for Cisco CLIs", () => {
  it("editing keys become the control keys every Cisco CLI knows", () => {
    expect(consoleKey("\x7f")).toBe("\b"); // Backspace
    expect(consoleKey("\x1b[3~")).toBe("\x04"); // Delete
    expect(consoleKey("\x1b[A")).toBe("\x10"); // Up: previous command
    expect(consoleKey("\x1bOA")).toBe("\x10"); // Up in application cursor mode
    expect(consoleKey("\x1b[B")).toBe("\x0e");
    expect(consoleKey("\x1b[C")).toBe("\x06");
    expect(consoleKey("\x1b[D")).toBe("\x02");
    expect(consoleKey("\x1b[H")).toBe("\x01"); // Home
    expect(consoleKey("\x1b[F")).toBe("\x05"); // End
    expect(consoleKey("\x1b[1;3D")).toBe("\x1bb"); // Option+Left: word back
    expect(consoleKey("\x1b[1;5C")).toBe("\x1bf"); // Ctrl+Right: word forward
    expect(consoleKey("\x1b\x7f")).toBe("\x17"); // Option+Backspace: delete word
  });
  it("control keys, Tab, ? and characters pass unchanged", () => {
    for (const k of ["\x03", "\x1a", "\x1e", "\x15", "\x0b", "\t", "?", "a", "#", "\r"]) expect(consoleKey(k)).toBe(k);
  });
  it("function keys and other unknown sequences are dropped", () => {
    for (const k of ["\x1bOP", "\x1b[15~", "\x1b[5~", "\x1b[6~", "\x1b[2~", "\x1b[24~"]) expect(consoleKey(k)).toBe("");
  });
  it("non-ASCII characters (Mac Option+letter) are not sent", () => {
    for (const k of ["∫", "ƒ", "é", "€"]) expect(consoleKey(k)).toBe("");
  });
  it("pasted text from documents becomes plain ASCII; tabs do not complete commands", () => {
    expect(pasteLines("description \u201cCAM \u2013 01\u201d\u00a0x\n")).toEqual(['description "CAM - 01" x\r']);
    expect(pasteLines("interface\tgi1/0/1\n")).toEqual(["interface gi1/0/1\r"]);
  });
  it("pastes are sent line by line with Enter", () => {
    expect(isPaste("interface gi1/0/1\r description X\r")).toBe(true);
    expect(isPaste("\x1b[A")).toBe(false);
    expect(isPaste("a")).toBe(false);
    expect(pasteLines("conf t\ninterface gi1/0/1\r\n description CAM\nend")).toEqual(["conf t\r", "interface gi1/0/1\r", " description CAM\r", "end"]);
    expect(pasteLines("show run\n")).toEqual(["show run\r"]);
  });
});
