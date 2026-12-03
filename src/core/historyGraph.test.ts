import { describe, expect, it } from "vitest";
import { historyGraph } from "./historyGraph";

const n = (key: string, parent: string | null) => ({ key, parent });
const show = (rows: ReturnType<typeof historyGraph>) => rows.map((r) => `${r.node.key}@${r.lane}${r.through.length ? ` |${r.through.join(",")}` : ""}${r.from.length ? ` <${r.from.join(",")}` : ""}${r.down ? " v" : ""}`);

describe("history graph", () => {
  it("draws a straight line for a simple history", () => {
    expect(show(historyGraph([n("1", null), n("2", "1"), n("3", "2")], "3"))).toEqual(["3@0 v", "2@0 <0 v", "1@0 <0"]);
  });

  it("puts undone steps above the current version, one lane to the right", () => {
    // 3 was undone: the current version is 2.
    expect(show(historyGraph([n("1", null), n("2", "1"), n("3", "2")], "2"))).toEqual(["3@1 v", "2@0 <1 v", "1@0 <0"]);
  });

  it("keeps the main line through a side branch", () => {
    // 1 ─ 2 ─ 4 (current), and 3 branched from 2 and was left.
    expect(show(historyGraph([n("1", null), n("2", "1"), n("3", "2"), n("4", "2")], "4"))).toEqual(["4@0 v", "3@1 |0 v", "2@0 <0,1 v", "1@0 <0"]);
  });

  it("gives two branches from one version separate lanes", () => {
    // From 1: 2 and 3 were left; 4 is current.
    const rows = historyGraph([n("1", null), n("2", "1"), n("3", "1"), n("4", "1")], "4");
    expect(show(rows)).toEqual(["4@0 v", "3@2 |0 v", "2@1 |0,2 v", "1@0 <0,2,1"]);
  });

  it("shows a version whose parent was removed as its own tree", () => {
    expect(show(historyGraph([n("5", "gone"), n("6", "5")], "6"))).toEqual(["6@0 v", "5@0 <0"]);
  });
});
