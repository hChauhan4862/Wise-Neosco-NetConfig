import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sampleSite } from "../core/sample";
import { diagramLayout, vlanMembers } from "../core/diagram";
import { topologySvg } from "./topoImage";
import { TopologySvg } from "./components/TopologySvg";

describe("diagram drawing", () => {
  it("draws every view", () => {
    const { tables } = sampleSite();
    for (const device of ["compact", "detailed", "panel", "full"] as const) {
      const svg = topologySvg(tables, "Site", {}, { device })!;
      expect(svg).toContain("<svg");
      expect(svg).toContain("ACCESS-2");
      // Port names on every cable in exports.
      expect(svg).toContain("te1/0/13");
    }
    // Front panels: one socket per port (52 on ACCESS-2, 28 on ACCESS-1, 24 on CORE-L3).
    const panel = topologySvg(tables, "Site", {}, { device: "panel" })!;
    expect(panel.match(/data-port=/g)?.length).toBe(52 + 28 + 24);
    expect(panel).toContain("link (cabled)");
    expect(panel).toContain("Catalyst 1300");
    // The legend names the kinds of devices drawn.
    expect(panel).toContain("Camera");
  });

  it("draws marks, the VLAN highlight and edit handles", () => {
    const { tables } = sampleSite();
    const layout = diagramLayout(tables);
    const html = renderToStaticMarkup(
      createElement(TopologySvg, {
        layout,
        marks: new Map([["access-1", "connected" as const], ["access-2", "same" as const]]),
        highlight: vlanMembers(tables, 30),
        editing: true,
      }),
    );
    expect(html).toContain("Connected device");
    expect(html).toContain("Same model");
    expect(html.match(/data-handle=/g)?.length).toBe(layout.nodes.length);
  });
});
