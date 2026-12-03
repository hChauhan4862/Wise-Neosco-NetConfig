import { describe, expect, it } from "vitest";
import { sampleSite } from "./sample";
import { changeCable, diagramLayout, devicePorts, endpointId, lineOf, panelOf, PORT_H, PORT_W, removeDevice, vlanMembers } from "./diagram";

describe("inventory diagram", () => {
  it("draws all devices and traces the gate camera through its actual uplink", () => {
    const { tables } = sampleSite();
    const layout = diagramLayout(tables);
    expect(layout.nodes).toHaveLength(tables.switches.length + tables.endpoints.length);
    expect(layout.edges).toHaveLength(6);
    expect(layout.edges).toContainEqual(
      expect.objectContaining({
        a: "access-2",
        b: endpointId("CAM-001"),
        link: expect.objectContaining({ aPort: "gi1/0/1" }),
      }),
    );
    const gate = diagramLayout(tables, {}, "Gate");
    expect(gate.nodes.map((n) => n.sw.name)).toEqual(["CAM-001"]);
    expect(gate.edges).toHaveLength(0);
    const moved = diagramLayout(tables, { [endpointId("CAM-001")]: { x: 150, y: 280 } });
    const camera = moved.nodes.find((n) => n.id === endpointId("CAM-001"))!;
    expect(camera.y - moved.cards[camera.card].y).toBe(280);
  });
  it("uses model ports and preserves port configuration when changing a cable", () => {
    const { tables } = sampleSite();
    const core = tables.switches[0];
    expect(devicePorts(tables, "ACCESS-2")).toHaveLength(52);
    expect(() => changeCable(tables, core, false, "te1/0/13", "ACCESS-2", "gi1/0/1")).toThrow("occupied");
    const next = changeCable(tables, core, false, "te1/0/13", "ACCESS-2", "te1/0/3");
    expect(next.ports.find((p) => p.switch === "ACCESS-1" && p.port === "te1/0/1")).toMatchObject({
      mode: "trunk",
      peerSwitch: null,
    });
    expect(next.ports.find((p) => p.switch === "ACCESS-2" && p.port === "te1/0/3")).toMatchObject({
      peerSwitch: "CORE-L3",
      peerPort: "te1/0/13",
    });
    expect(tables.ports[0].peerSwitch).toBe("ACCESS-1");
  });
  it("keeps standalone endpoints visible and resolves icons from custom models", () => {
    const { tables } = sampleSite();
    tables.switches = [];
    tables.ports = [];
    tables.models.push({ model: "Gate reader", kind: "Access Reader" });
    tables.endpoints = [{ name: "Gate A", model: "Gate reader", type: "Other", location: "Gate" }];
    const layout = diagramLayout(tables);
    expect(layout.nodes[0]).toMatchObject({ kind: "Access Reader", id: endpointId("Gate A") });
    expect(layout.edges).toHaveLength(0);
  });
  it("treats long and short port names as one socket when checking occupancy", () => {
    const { tables } = sampleSite();
    tables.endpoints[2].port = "GigabitEthernet1/0/1";
    expect(() => changeCable(tables, tables.endpoints[3], true, "", "ACCESS-2", "gi1/0/1")).toThrow("occupied");
  });
  it("disconnects an endpoint without dropping the device from the drawing", () => {
    const { tables } = sampleSite();
    const camera = tables.endpoints.find((e) => e.name === "CAM-001")!;
    const next = changeCable(tables, camera, true, "", "", "");
    expect(next.endpoints.find((e) => e.name === camera.name)).toMatchObject({ switch: null, port: null, vlan: 50 });
    expect(diagramLayout(next).edges).toHaveLength(5);
    expect(diagramLayout(next).nodes).toHaveLength(7);
  });
});

describe("diagram views", () => {
  it("draws a switch as its front panel: copper in two rows, then the SFP cages", () => {
    const { tables } = sampleSite();
    const p = panelOf(tables, "ACCESS-2")!;
    expect(p.ports).toHaveLength(52);
    const [g1, g2, g3] = p.ports;
    expect([g1.name, g2.name, g3.name]).toEqual(["gi1/0/1", "gi1/0/2", "gi1/0/3"]);
    expect(g1.y).toBeLessThan(g2.y);
    expect(g3.x).toBeGreaterThan(g1.x);
    const sfp = p.ports.filter((x) => x.sfp);
    expect(sfp.map((x) => x.name)).toEqual(["te1/0/1", "te1/0/2", "te1/0/3", "te1/0/4"]);
    expect(Math.min(...sfp.map((x) => x.x))).toBeGreaterThan(Math.max(...p.ports.filter((x) => !x.sfp).map((x) => x.x)));
    expect(panelOf(tables, "no such switch")).toBeNull();
    // The "full" style puts the details first: the ports move right by the details column.
    const full = panelOf(tables, "ACCESS-2", true)!;
    expect(full.ports[0].x - p.ports[0].x).toBe(full.chassisX);
    expect(full.face.series).toBe("Catalyst 1300");
  });

  it("knows well-known models and their faces", async () => {
    const { catalogModel } = await import("./catalog");
    const { faceOf } = await import("./hardware");
    expect(catalogModel("C9200L-24P-4G-E")?.ports).toBe("gi1/0/1-24 poe; gi1/1/1-4 sfp");
    expect(catalogModel("WS-C2960X-48FPS-L")?.poeBudget).toBe(740);
    expect(faceOf("C9300-48P").mgmt).toBe(true);
    expect(faceOf("C1300-24FP-4X").console).toBe("usbc");
    expect(faceOf("Something else").series).toBe("Switch");
  });

  it("starts each front-panel wire at its port", () => {
    const { tables } = sampleSite();
    const l = diagramLayout(tables, {}, "", { device: "panel" });
    const acc2 = l.nodes.find((n) => n.id === "access-2")!;
    const cam = l.edges.find((e) => e.b === endpointId("CAM-001"))!;
    const g1 = acc2.ports!.find((x) => x.name === "gi1/0/1")!;
    const [, x, y] = /^M([\d.]+) ([\d.]+)/.exec(cam.d)!.map(Number);
    expect(x).toBeCloseTo(acc2.x + g1.x + PORT_W / 2);
    expect(y).toBe(acc2.y + g1.y);
    // gi1/0/2 is in the bottom row: its wire leaves from the bottom edge of the port.
    const cam2 = l.edges.find((e) => e.b === endpointId("CAM-002"))!;
    const g2 = acc2.ports!.find((x) => x.name === "gi1/0/2")!;
    expect(Number(/^M[\d.]+ ([\d.]+)/.exec(cam2.d)![1])).toBe(acc2.y + g2.y + PORT_H);
  });

  it("hangs end devices under their switch in the same area, cables in port order without crossing", () => {
    const { tables } = sampleSite();
    // Six cameras on ACCESS-2, in its own area: three on the top row of ports, three on the bottom row.
    tables.endpoints = tables.endpoints.filter((e) => e.switch !== "ACCESS-2");
    for (let i = 1; i <= 6; i++)
      tables.endpoints.push({ name: `CAM-${i}`, type: "Camera", location: "Production", vlan: 50, switch: "ACCESS-2", port: `gi1/0/${i + 4}` });
    for (const device of ["panel", "full", "detailed", "compact"] as const) {
      const l = diagramLayout(tables, {}, "", { device });
      const sw = l.nodes.find((n) => n.id === "access-2")!;
      const cams = l.nodes.filter((n) => n.anchor === "access-2");
      expect(cams).toHaveLength(6);
      for (const c of cams) expect(c.y).toBeGreaterThan(sw.y + sw.h!);
      const wires = l.edges.filter((e) => e.a === "access-2" && e.b.startsWith("endpoint:"));
      expect(wires).toHaveLength(6);
      // No two of these cables cross (axis-parallel segments; touching ends do not count).
      const segs = wires.map((w) => {
        const pts: [number, number][] = [];
        let x = 0,
          y = 0;
        for (const [, cmd, v] of w.d.matchAll(/([MHV])\s*([\d.-]+)(?:\s+([\d.-]+))?/g)) {
          if (cmd === "M") [x, y] = [Number(v), Number(/M[\d.-]+ ([\d.-]+)/.exec(w.d)![1])];
          else if (cmd === "H") x = Number(v);
          else y = Number(v);
          pts.push([x, y]);
        }
        return pts.slice(1).map((p, i) => [pts[i], p] as const);
      });
      const cross = (a: readonly [[number, number], [number, number]], b: readonly [[number, number], [number, number]]) => {
        const [h, v] = a[0][1] === a[1][1] ? [a, b] : [b, a];
        if (h[0][1] !== h[1][1] || v[0][0] !== v[1][0]) return false;
        const [x1, x2] = [Math.min(h[0][0], h[1][0]), Math.max(h[0][0], h[1][0])];
        const [y1, y2] = [Math.min(v[0][1], v[1][1]), Math.max(v[0][1], v[1][1])];
        return v[0][0] > x1 && v[0][0] < x2 && h[0][1] > y1 && h[0][1] < y2;
      };
      if (device === "panel" || device === "full")
        for (let i = 0; i < segs.length; i++)
          for (let j = i + 1; j < segs.length; j++)
            for (const a of segs[i]) for (const b of segs[j]) expect(cross(a, b), `${device}: ${wires[i].b} × ${wires[j].b}`).toBe(false);
      // Front panels: port names run vertically along the cable.
      if (device === "panel") expect(wires.every((w) => w.la.vertical)).toBe(true);
    }
    // The camera elsewhere (another area) is not hung under its switch.
    const other = sampleSite().tables;
    expect(diagramLayout(other).nodes.find((n) => n.id === endpointId("CAM-001"))!.anchor).toBeUndefined();
  });

  it("puts more room between devices and cables with wide spacing", () => {
    const { tables } = sampleSite();
    const normal = diagramLayout(tables);
    const tight = diagramLayout(tables, {}, "", { spacing: "tight" });
    const wide = diagramLayout(tables, {}, "", { spacing: "wide" });
    expect(tight.width * tight.height).toBeLessThan(normal.width * normal.height);
    expect(wide.width * wide.height).toBeGreaterThan(normal.width * normal.height);
  });

  it("keeps a device's parents and children, not its siblings", () => {
    const { tables } = sampleSite();
    expect([...lineOf(tables, "access-2")].sort()).toEqual([endpointId("CAM-001"), endpointId("CAM-002"), "access-2", "core-l3"].sort());
    expect([...lineOf(tables, endpointId("PC-01"))].sort()).toEqual([endpointId("PC-01"), "access-1", "core-l3"].sort());
    const only = lineOf(tables, "access-1");
    expect(diagramLayout(tables, {}, "", { only }).nodes.map((n) => n.id).sort()).toEqual([...only].sort());
  });
});

describe("diagram edits", () => {
  it("finds the devices that carry a VLAN", () => {
    const { tables } = sampleSite();
    expect([...vlanMembers(tables, 50)].sort()).toEqual([endpointId("CAM-001"), endpointId("CAM-002"), "access-1", "access-2", "core-l3"].sort());
    expect([...vlanMembers(tables, 30)].sort()).toEqual([endpointId("PHONE-01"), "access-1", "access-2", "core-l3"].sort());
  });
  it("removes a switch with its ports and unplugs what was connected to it", () => {
    const { tables } = sampleSite();
    const acc2 = tables.switches.find((s) => s.name === "ACCESS-2")!;
    const next = removeDevice(tables, acc2, false);
    expect(next.switches.map((s) => s.name)).toEqual(["CORE-L3", "ACCESS-1"]);
    expect(next.ports.some((p) => p.switch === "ACCESS-2")).toBe(false);
    expect(next.ports.find((p) => p.switch === "CORE-L3" && p.port === "te1/0/14")).toMatchObject({ peerSwitch: null, peerPort: null, mode: "trunk" });
    expect(next.endpoints.find((e) => e.name === "CAM-001")).toMatchObject({ switch: null, port: null });
    const cam = tables.endpoints.find((e) => e.name === "CAM-001")!;
    expect(removeDevice(tables, cam, true).endpoints.map((e) => e.name)).not.toContain("CAM-001");
  });
});

describe("diagram export colours", () => {
  it("never draws a paper casing over another cable, even while highlighted", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { TopologySvg } = await import("../ui/components/TopologySvg");
    const { tables } = sampleSite();
    const layout = diagramLayout(tables);
    const casings = (svg: string) => (svg.match(/<path[^>]*stroke="#ffffff"/g) ?? []).length;
    expect(casings(renderToStaticMarkup(createElement(TopologySvg, { layout, selected: null, legend: false })))).toBe(0);
    const highlighted = renderToStaticMarkup(createElement(TopologySvg, { layout, selected: "core-l3", legend: false }));
    expect(casings(highlighted)).toBe(0);
    expect(highlighted).toMatch(/stroke-width="3.2"/);
  });
});
