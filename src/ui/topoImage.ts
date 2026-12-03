import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { diagramLayout } from "../core/diagram";
import type { DiagramPositions, Tables } from "../core/schema";
import { TopologySvg } from "./components/TopologySvg";

export function topologySvg(t: Tables, title: string, positions?: DiagramPositions): string | null {
  const layout = diagramLayout(t, positions);
  if (!layout.nodes.length) return null;
  return renderToStaticMarkup(createElement(TopologySvg, { layout, title, labels: true }));
}
