/**
 * One icon per kind of device, used everywhere a device is shown (diagram, inventory,
 * overview, connect, legend), so a camera or an access point looks the same on every page.
 * Line shapes in a 24-unit box; plain paths, so they also go into exported SVG and PDF.
 */
import type { Row } from "../core/schema";

export const DEVICE_GLYPHS: Record<string, string> = {
  Switch: "M2 7h20v10H2z M5 11v2m4-2v2m4-2v2m4-2v2",
  "Core switch": "M2 4h20v7H2z M2 13h20v7H2z M5 7v1m4-1v1m4-1v1 M5 16v1m4-1v1m4-1v1 M18 7.5h1 M18 16.5h1",
  "Unmanaged Switch": "M2 8h20v8H2z M5 11v2m4-2v2m4-2v2",
  Camera: "M3 7h12v10H3z M15 10l6-3v10l-6-3z",
  "IP Phone": "M5 3l4 1 1 5-3 1q2 5 7 7l2-3 5 2-1 5Q6 21 3 7z",
  "Wi-Fi AP": "M2 9q10-10 20 0 M5 13q7-7 14 0 M8 17q4-4 8 0 M12 20h.01",
  PC: "M2 4h20v13H2z M12 17v4m-5 0h10",
  Server: "M3 3h18v7H3z M3 14h18v7H3z M6 6h2m-2 11h2",
  NVR: "M2 7h20v11H2z M5 11h8m3 3h2",
  Printer: "M6 7V2h12v5 M5 17H2V8h20v9h-3 M6 14h12v8H6z",
  "Access Reader": "M6 2h12v20H6z M9 6h6m-6 4h6m-6 5h2",
  UPS: "M5 3h14v18H5z M13 6l-4 6h5l-3 6",
  Firewall: "M2 5h20v14H2z M2 12h20 M8 5v7m8-7v7m-4 0v7",
  Router: "M2 10h20v9H2z M5 10V3m14 7V3 M6 15h3",
  Other: "M4 4h16v16H4z M8 12h8",
};

/** The icon for a device row: core switches get their own, endpoints use their type, else the model kind. */
export function glyphKind(row: Row, kind?: string): string {
  if (!kind || kind === "Switch") return row.role === "Core L3" ? "Core switch" : kind && DEVICE_GLYPHS[kind] ? kind : row.type && DEVICE_GLYPHS[String(row.type)] ? String(row.type) : "Switch";
  return DEVICE_GLYPHS[kind] ? kind : "Other";
}

/** The device icon as an HTML element (tables, lists, panels). */
export function DeviceIcon({ kind, size = 16, title, className }: { kind: string; size?: number; title?: string; className?: string }) {
  return (
    <svg
      className={`dev-icon${className ? " " + className : ""}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      <path d={DEVICE_GLYPHS[kind] ?? DEVICE_GLYPHS.Other} />
    </svg>
  );
}

/** Colour of a VLAN (port frames on front panels, chips in the details panel). */
const VLAN_COLORS = ["#e8a33d", "#3b82f6", "#f97316", "#22c55e", "#a855f7", "#14b8a6", "#ef4444", "#eab308", "#ec4899", "#0ea5e9", "#84cc16", "#8b5cf6"];
export function vlanColor(vlan: unknown): string | null {
  const n = Number(vlan);
  if (!Number.isFinite(n) || n <= 0) return null;
  return VLAN_COLORS[n % VLAN_COLORS.length];
}
