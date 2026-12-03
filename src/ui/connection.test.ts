import { describe, expect, it } from "vitest";
import { markOf, type Connected } from "./connection";

const c = (over: Partial<Connected> = {}): Connected => ({ siteId: "s", model: "C1300-24XTS", family: "c1300", identified: "SW-A", by: "serial number", chosen: null, ...over });

describe("connected device marks", () => {
  it("green for the identified switch, grey for the same model, none for others", () => {
    expect(markOf(c(), { name: "SW-A", model: "C1300-24XTS" })).toBe("connected");
    expect(markOf(c(), { name: "SW-B", model: "C1300-24XTS" })).toBe("same");
    expect(markOf(c(), { name: "CORE", model: "C9300X-24Y-E" })).toBeNull();
  });
  it("dark grey for a switch chosen instead of the identified one", () => {
    const x = c({ chosen: "SW-B" });
    expect(markOf(x, { name: "SW-B", model: "C1300-24XTS" })).toBe("chosen");
    expect(markOf(x, { name: "sw-a", model: "C1300-24XTS" })).toBe("connected");
  });
  it("matches model licence suffixes and falls back to the command family", () => {
    const x = c({ model: "C9300X-24Y", family: "iosxe", identified: null, by: null });
    expect(markOf(x, { name: "CORE", model: "C9300X-24Y-E" })).toBe("same");
    expect(markOf(c({ model: null }), { name: "SW-C", model: "C1300-8FP-2G" })).toBe("same");
  });
});
