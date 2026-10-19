import { describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { resetCredentialProblems } from "./rules";
import { validate } from "./validate";
import { applyDiff, diffTables, totals } from "./diff";
import { exportWorkbook, parseWorkbook } from "./excel";
import { emptyTables, newSite, type Tables } from "./schema";
import { Store } from "./store";
import { WrongPassword } from "./vault";
import { idbKV } from "../platform/kv";
import { sampleSite } from "./sample";

describe("C1300 password rules", () => {
  const p = (u: string, pw: string) => resetCredentialProblems(u, pw);
  it("accepts a good password", () => expect(p("netadmin", "Neo#Plant-27x")).toEqual([]));
  it("rule 1 length", () => expect(p("netadmin", "Ab#1x")[0]).toMatch(/Rule 1/));
  it("rule 2 classes", () => expect(p("netadmin", "neoplantkwzq")).toEqual([expect.stringMatching(/Rule 2/)]));
  it("rule 3 repeats", () => expect(p("netadmin", "Neo#Paaaa-27x").join()).toMatch(/Rule 3/));
  it("rule 4 sequences, both directions", () => {
    expect(p("netadmin", "Neo#Plant-123").join()).toMatch(/Rule 4/);
    expect(p("netadmin", "Neo#Plant-321").join()).toMatch(/Rule 4/);
    expect(p("netadmin", "Neo#Plant-xyz").join()).toMatch(/Rule 4/);
  });
  it("rule 5 username and reverse", () => {
    expect(p("plant", "Neo#Plant-27x").join()).toMatch(/Rule 5/);
    expect(p("tnalp", "Neo#Plant-27x").join()).toMatch(/Rule 5/);
  });
  it("rule 6 vendor words and reverse", () => {
    expect(p("netadmin", "Cisco#Plant-27x").join()).toMatch(/Rule 6/);
    expect(p("netadmin", "Ocsic#Plant-27x").join()).toMatch(/Rule 6/);
  });
  it("rule 7 dictionary", () => expect(p("netadmin", "Welcome#2468").join()).toMatch(/Rule 7/));
  it("username cannot stay cisco", () => expect(p("cisco", "Neo#Plant-27x").join()).toMatch(/factory default/));
  it("CLI characters", () => expect(p("netadmin", "Neo Plant-27x?").join()).toMatch(/spaces|help key/));
});

