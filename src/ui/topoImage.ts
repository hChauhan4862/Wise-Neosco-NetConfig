import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { devicePorts, diagramLayout } from "../core/diagram";
import type { DiagramPositions, Tables } from "../core/schema";
import { TopologySvg, type DiagramView } from "./components/TopologySvg";

export function topologySvg(t: Tables, title: string, positions?: DiagramPositions, options: { mode?: DiagramView; compact?: boolean } = {}): string | null {
  const layout = diagramLayout(t, positions, "", { compact: options.compact, showAreas: true });
  if (!layout.cards.length) return null;
  const portsByDevice = options.mode === "equipment" ? new Map(layout.nodes.filter(n => !n.id.startsWith("endpoint:"))
    .map(n => [n.id, devicePorts(t, n.sw.name).map(port => port.name)])) : undefined;
  return renderToStaticMarkup(createElement(TopologySvg, { layout, title, labels: true, mode: options.mode, portsByDevice }));
}
