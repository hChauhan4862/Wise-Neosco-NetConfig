/** The topology drawing (plain SVG with fixed colours, so it also exports as a picture). */
import { memo } from "react";
import { NODE_H, NODE_W, rootColor, type Layout } from "../../core/topoLayout";

export const ROLE_COLOR: Record<string, string> = {
  "Core L3": "#c62828",
  Distribution: "#6a1b9a",
  Access: "#1565c0",
  Field: "#2e7d32",
  Other: "#546e7a",
};
const SHORT: Record<string, string> = {
  Camera: "Cam",
  "Access Reader": "Reader",
  "IP Phone": "Phone",
  "Wi-Fi AP": "AP",
  "Unmanaged Switch": "Unmgd SW",
};

/** Drawing colours (Ocean theme). The picture export always uses light. */
export interface TopoPalette {
  paper: string;
  card: string;
  coreCard: string;
  cardLine: string;
  cardTitle: string;
  node: string;
  nodeLine: string;
  selected: string;
  text: string;
  sub: string;
  sub2: string;
  halo: string;
  neutral: string;
}
export const TOPO_LIGHT: TopoPalette = {
  paper: "#ffffff",
  card: "#f5f7f8",
  coreCard: "#e8eff4",
  cardLine: "#cdd4dc",
  cardTitle: "#746c75",
  node: "#ffffff",
  nodeLine: "#c0c9d4",
  selected: "#2672af",
  text: "#241523",
  sub: "#746c75",
  sub2: "#4f4752",
  halo: "#ffffff",
  neutral: "#746c75",
};
export const TOPO_DARK: TopoPalette = {
  paper: "#17212b",
  card: "#1e2d3b",
  coreCard: "#233544",
  cardLine: "#405567",
  cardTitle: "#8d8f97",
  node: "#252e38",
  nodeLine: "#4c6275",
  selected: "#70b9ee",
  text: "#fffaff",
  sub: "#8d8f97",
  sub2: "#b9bcc4",
  halo: "#17212b",
  neutral: "#8d8f97",
};

