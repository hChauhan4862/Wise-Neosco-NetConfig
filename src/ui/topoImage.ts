import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { layoutTopology } from "../core/topoLayout";
import type { Tables } from "../core/schema";
import { TopologySvg } from "./components/TopologySvg";

/** The topology as SVG markup (all port labels shown). */
export function topologySvg(t: Tables, title: string, location = ""): string | null {
  const layout = layoutTopology(t, { location: location || undefined, aspect: 16 / 10 });
  if (!layout.nodes.length) return null;
  return renderToStaticMarkup(createElement(TopologySvg, { layout, title, labels: true }));
}
