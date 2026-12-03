import { describe, expect, it } from "vitest";
import { sampleSite } from "./sample";
import { changeCable, diagramLayout, devicePorts, endpointId, relatedDevices } from "./diagram";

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
  it("follows ancestors and descendants without following sibling branches", () => {
    const layout = diagramLayout(sampleSite().tables);
    expect(relatedDevices(layout, "access-2")).toEqual(new Set(["access-2", "core-l3", endpointId("CAM-001"), endpointId("CAM-002")]));
    expect(relatedDevices(layout, endpointId("CAM-001"))).toEqual(new Set([endpointId("CAM-001"), "access-2", "core-l3"]));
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
