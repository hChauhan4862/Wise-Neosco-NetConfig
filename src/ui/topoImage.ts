import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { diagramLayout, type DiagramOptions } from "../core/diagram";
import type { DiagramPositions, Tables } from "../core/schema";
import { TopologySvg } from "./components/TopologySvg";

/** The diagram as SVG markup (Excel picture, PNG and PDF export), with port names on every link. */
export function topologySvg(t: Tables, title: string, positions?: DiagramPositions, opts: DiagramOptions & { location?: string; labels?: boolean } = {}): string | null {
  const layout = diagramLayout(t, positions, opts.location ?? "", opts);
  if (!layout.nodes.length) return null;
  return renderToStaticMarkup(createElement(TopologySvg, { layout, title, labels: opts.labels ?? true, device: opts.device }));
}

/** SVG markup → a vector PDF, one page the size of the drawing (browser only). */
export async function svgToPdf(svg: string): Promise<Uint8Array> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
  // The PDF standard fonts: text stays text (searchable, sharp at any zoom).
  const markup = svg.replace(/font-family="[^"]*"/, 'font-family="helvetica"');
  const el = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement as unknown as SVGSVGElement;
  const w = Number(el.getAttribute("width"));
  const h = Number(el.getAttribute("height"));
  // svg2pdf reads computed styles: the element has to be in the document while it converts.
  const holder = document.createElement("div");
  holder.style.cssText = "position:fixed;left:-100000px;top:0;visibility:hidden";
  holder.appendChild(el);
  document.body.appendChild(holder);
  try {
    // 1 px = 0.75 pt; PDF pages stop at 14 400 pt, so very large drawings are scaled down.
    const k = Math.min(0.75, 14400 / w, 14400 / h);
    const pdf = new jsPDF({ orientation: w >= h ? "landscape" : "portrait", unit: "pt", format: [w * k, h * k], compress: true });
    await svg2pdf(el, pdf, { x: 0, y: 0, width: w * k, height: h * k });
    return new Uint8Array(pdf.output("arraybuffer"));
  } finally {
    holder.remove();
  }
}
