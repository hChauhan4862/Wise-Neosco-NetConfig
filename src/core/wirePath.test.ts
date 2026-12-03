import { describe, expect, it } from "vitest";
import { bridgedPath, bridgedPaths, segmentCrossing, wireSegments, type BridgeEdge } from "./wirePath";

const edge = (id: string, d: string, root: string | null): BridgeEdge => ({ id, d, root, a: `${id}-a`, b: `${id}-b` });

describe("cable crossings", () => {
  it("parses M/H/V paths into segments", () => {
    const s = wireSegments("M0 10 H20 V30 H0");
    expect(s).toEqual([
      { x1: 0, y1: 10, x2: 20, y2: 10, horizontal: true },
      { x1: 20, y1: 10, x2: 20, y2: 30, horizontal: false },
      { x1: 20, y1: 30, x2: 0, y2: 30, horizontal: true },
    ]);
  });

  it("finds a horizontal/vertical crossing and ignores parallel lines", () => {
    const h = wireSegments("M0 50 H100")[0];
    const v = wireSegments("M50 0 V100")[0];
    expect(segmentCrossing(h, v)).toEqual({ x: 50, y: 50 });
    expect(segmentCrossing(h, wireSegments("M0 40 H100")[0])).toBeNull();
    expect(segmentCrossing(h, wireSegments("M120 0 V100")[0])).toBeNull();
  });

  it("opens the cable drawn on top, keeping the one below continuous", () => {
    const blue = edge("blue", "M0 50 H100", "oa");
    const green = edge("green", "M50 0 V100", "fa");
    const result = bridgedPaths([blue, green], new Map([["blue", 0], ["green", 1]]), 3);
    expect(result.get("blue")).toBe("M0 50 H100");
    expect(result.get("green")).toBe("M50 0 V47 M50 53 V100");
  });

  it("opens the other cable when the draw order is reversed", () => {
    const blue = edge("blue", "M0 50 H100", "oa");
    const green = edge("green", "M50 0 V100", "fa");
    const result = bridgedPaths([blue, green], new Map([["blue", 1], ["green", 0]]), 3);
    expect(result.get("blue")).toBe("M0 50 H47 M53 50 H100");
    expect(result.get("green")).toBe("M50 0 V100");
  });

  it("bridges same-colour crossings too", () => {
    const a = edge("a", "M0 50 H100", "oa");
    const b = edge("b", "M50 0 V100", "oa");
    expect(bridgedPaths([a, b], new Map([["a", 0], ["b", 1]]), 3).get("b")).toBe("M50 0 V47 M50 53 V100");
  });

  it("does not bridge cables that never cross", () => {
    const c = edge("c", "M50 0 V100", "fa");
    const d = edge("d", "M0 20 H100", "oa");
    expect(bridgedPaths([c, d], new Map([["c", 0], ["d", 1]]), 3).get("c")).toBe("M50 0 V100");
  });

  it("leaves a path without gaps untouched", () => {
    expect(bridgedPath("M0 50 H100", [])).toBe("M0 50 H100");
  });
});
