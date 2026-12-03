/**
 * How a switch looks from the front, by product family: chassis colours, the label area,
 * system LEDs, console and management ports, and how the copper ports are grouped.
 * Port layouts themselves come from the model (Models sheet or the built-in catalog).
 *
 * Families follow the Cisco data sheets: Catalyst 9000 (9200, 9300, 9500), 2960-X,
 * Catalyst 1000 / 1200 / 1300 and Business 250 / 350. Anything else gets a plain face.
 */
import { normKey } from "./schema";

export interface Face {
  /** "Catalyst 1300" */
  series: string;
  brand: string;
  /** Chassis, rack ears, label text. */
  body: string;
  ear: string;
  text: string;
  sub: string;
  console: "rj45" | "usbc" | "none";
  /** Out-of-band management port (Catalyst 9000). */
  mgmt: boolean;
  /** Copper ports per group (a gap between groups, as on the hardware). */
  block: number;
  /** System LEDs, left to right. */
  leds: string[];
  /** Blue identification beacon (Catalyst 9000). */
  beacon: boolean;
}

const FAMILIES: { test: RegExp; face: Face }[] = [
  {
    test: /^c9500/,
    face: { series: "Catalyst 9500", brand: "CISCO", body: "#262b31", ear: "#3a4149", text: "#ffffff", sub: "#a9b4bf", console: "rj45", mgmt: true, block: 12, leds: ["SYST", "ACTV", "STAT"], beacon: true },
  },
  {
    test: /^c9300/,
    face: { series: "Catalyst 9300", brand: "CISCO", body: "#262b31", ear: "#3a4149", text: "#ffffff", sub: "#a9b4bf", console: "rj45", mgmt: true, block: 12, leds: ["SYST", "ACTV", "STCK", "PoE"], beacon: true },
  },
  {
    test: /^c9200/,
    face: { series: "Catalyst 9200", brand: "CISCO", body: "#2a3037", ear: "#3d454e", text: "#ffffff", sub: "#a9b4bf", console: "rj45", mgmt: false, block: 12, leds: ["SYST", "ACTV", "STCK", "PoE"], beacon: true },
  },
  {
    test: /^(ws-)?c2960/,
    face: { series: "Catalyst 2960-X", brand: "CISCO", body: "#d7dbe0", ear: "#b9bfc6", text: "#1d2329", sub: "#4f5964", console: "rj45", mgmt: true, block: 12, leds: ["SYST", "RPS", "STAT", "PoE"], beacon: false },
  },
  {
    test: /^c1000/,
    face: { series: "Catalyst 1000", brand: "CISCO", body: "#353b42", ear: "#474f58", text: "#ffffff", sub: "#b2bcc6", console: "rj45", mgmt: false, block: 12, leds: ["SYS", "PoE"], beacon: false },
  },
  {
    test: /^c1[23]00/,
    face: { series: "Catalyst 1300", brand: "CISCO", body: "#2f343a", ear: "#434a52", text: "#ffffff", sub: "#b2bcc6", console: "usbc", mgmt: false, block: 12, leds: ["SYS", "PoE", "FAN"], beacon: false },
  },
  {
    test: /^cbs[23]50/,
    face: { series: "Business 350", brand: "CISCO", body: "#30353b", ear: "#454c54", text: "#ffffff", sub: "#b2bcc6", console: "rj45", mgmt: false, block: 12, leds: ["SYS", "PoE"], beacon: false },
  },
];

const GENERIC: Face = { series: "Switch", brand: "", body: "#2f3944", ear: "#3f4b57", text: "#ffffff", sub: "#b8c2cc", console: "rj45", mgmt: false, block: 12, leds: ["SYS"], beacon: false };

export function faceOf(model: unknown): Face {
  const k = normKey(model);
  const f = FAMILIES.find((x) => x.test.test(k));
  if (!f) return GENERIC;
  // C1200 is the same chassis family as the C1300.
  return k.startsWith("c1200") ? { ...f.face, series: "Catalyst 1200" } : k.startsWith("cbs250") ? { ...f.face, series: "Business 250" } : f.face;
}

/**
 * Well-known models that are not in the main catalog, with their fixed ports
 * (modular uplinks are listed in the notes, add them to the model when fitted).
 */
export const MORE_MODELS: { model: string; ports: string; poe: number | null; notes: string }[] = [
  { model: "C9500-24Y4C", ports: "twe1/0/1-24 sfp; hu1/0/25-28 sfp", poe: null, notes: "Catalyst 9500, 24× 25G SFP28, 4× 100G QSFP28" },
  { model: "C9500-48Y4C", ports: "twe1/0/1-48 sfp; hu1/0/49-52 sfp", poe: null, notes: "Catalyst 9500, 48× 25G SFP28, 4× 100G QSFP28" },
  { model: "C9500-16X", ports: "te1/0/1-16 sfp", poe: null, notes: "Catalyst 9500, 16× 10G SFP+ (uplink module optional)" },
  { model: "C9300-24P", ports: "gi1/0/1-24 poe", poe: 437, notes: "Catalyst 9300, 24× 1G PoE+. Uplink module e.g. te1/1/1-4 sfp" },
  { model: "C9300-48P", ports: "gi1/0/1-48 poe", poe: 437, notes: "Catalyst 9300, 48× 1G PoE+. Uplink module e.g. te1/1/1-4 sfp" },
  { model: "C9300-24T", ports: "gi1/0/1-24", poe: null, notes: "Catalyst 9300, 24× 1G. Uplink module e.g. te1/1/1-4 sfp" },
  { model: "C9300-48T", ports: "gi1/0/1-48", poe: null, notes: "Catalyst 9300, 48× 1G. Uplink module e.g. te1/1/1-4 sfp" },
  { model: "C9300-24UX", ports: "te1/0/1-24 poe", poe: 490, notes: "Catalyst 9300, 24× mGig UPOE. Uplink module optional" },
  { model: "C9300-48U", ports: "gi1/0/1-48 poe", poe: 822, notes: "Catalyst 9300, 48× 1G UPOE. Uplink module optional" },
  { model: "C9300L-24P-4G", ports: "gi1/0/1-24 poe; gi1/1/1-4 sfp", poe: 505, notes: "Catalyst 9300L, 24× 1G PoE+, 4× 1G SFP" },
  { model: "C9300L-48P-4G", ports: "gi1/0/1-48 poe; gi1/1/1-4 sfp", poe: 505, notes: "Catalyst 9300L, 48× 1G PoE+, 4× 1G SFP" },
  { model: "C9300L-24P-4X", ports: "gi1/0/1-24 poe; te1/1/1-4 sfp", poe: 505, notes: "Catalyst 9300L, 24× 1G PoE+, 4× 10G SFP+" },
  { model: "C9300L-48P-4X", ports: "gi1/0/1-48 poe; te1/1/1-4 sfp", poe: 505, notes: "Catalyst 9300L, 48× 1G PoE+, 4× 10G SFP+" },
  { model: "C9200L-24P-4G", ports: "gi1/0/1-24 poe; gi1/1/1-4 sfp", poe: 370, notes: "Catalyst 9200L, 24× 1G PoE+, 4× 1G SFP" },
  { model: "C9200L-48P-4G", ports: "gi1/0/1-48 poe; gi1/1/1-4 sfp", poe: 370, notes: "Catalyst 9200L, 48× 1G PoE+, 4× 1G SFP" },
  { model: "C9200L-24T-4G", ports: "gi1/0/1-24; gi1/1/1-4 sfp", poe: null, notes: "Catalyst 9200L, 24× 1G, 4× 1G SFP" },
  { model: "C9200L-48T-4G", ports: "gi1/0/1-48; gi1/1/1-4 sfp", poe: null, notes: "Catalyst 9200L, 48× 1G, 4× 1G SFP" },
  { model: "C9200L-24P-4X", ports: "gi1/0/1-24 poe; te1/1/1-4 sfp", poe: 370, notes: "Catalyst 9200L, 24× 1G PoE+, 4× 10G SFP+" },
  { model: "C9200L-48P-4X", ports: "gi1/0/1-48 poe; te1/1/1-4 sfp", poe: 370, notes: "Catalyst 9200L, 48× 1G PoE+, 4× 10G SFP+" },
  { model: "C9200-24P", ports: "gi1/0/1-24 poe", poe: 370, notes: "Catalyst 9200, 24× 1G PoE+. Uplink module e.g. gi1/1/1-4 sfp" },
  { model: "C9200-48P", ports: "gi1/0/1-48 poe", poe: 370, notes: "Catalyst 9200, 48× 1G PoE+. Uplink module e.g. gi1/1/1-4 sfp" },
  { model: "WS-C2960X-24PS-L", ports: "gi1/0/1-24 poe; gi1/0/25-28 sfp", poe: 370, notes: "Catalyst 2960-X, 24× 1G PoE+, 4× 1G SFP" },
  { model: "WS-C2960X-48FPS-L", ports: "gi1/0/1-48 poe; gi1/0/49-52 sfp", poe: 740, notes: "Catalyst 2960-X, 48× 1G PoE+, 4× 1G SFP" },
  { model: "WS-C2960X-24TS-L", ports: "gi1/0/1-24; gi1/0/25-28 sfp", poe: null, notes: "Catalyst 2960-X, 24× 1G, 4× 1G SFP" },
  { model: "WS-C2960X-48TS-L", ports: "gi1/0/1-48; gi1/0/49-52 sfp", poe: null, notes: "Catalyst 2960-X, 48× 1G, 4× 1G SFP" },
  { model: "C1000-8P-2G-L", ports: "gi1/0/1-8 poe; gi1/0/9-10 sfp", poe: 67, notes: "Catalyst 1000, 8× 1G PoE+, 2× 1G SFP" },
  { model: "C1000-8FP-2G-L", ports: "gi1/0/1-8 poe; gi1/0/9-10 sfp", poe: 120, notes: "Catalyst 1000, 8× 1G PoE+, 2× 1G SFP" },
  { model: "C1000-16P-2G-L", ports: "gi1/0/1-16 poe; gi1/0/17-18 sfp", poe: 120, notes: "Catalyst 1000, 16× 1G PoE+, 2× 1G SFP" },
  { model: "C1000-24P-4G-L", ports: "gi1/0/1-24 poe; gi1/0/25-28 sfp", poe: 195, notes: "Catalyst 1000, 24× 1G PoE+, 4× 1G SFP" },
  { model: "C1000-24FP-4G-L", ports: "gi1/0/1-24 poe; gi1/0/25-28 sfp", poe: 370, notes: "Catalyst 1000, 24× 1G PoE+, 4× 1G SFP" },
  { model: "C1000-24T-4G-L", ports: "gi1/0/1-24; gi1/0/25-28 sfp", poe: null, notes: "Catalyst 1000, 24× 1G, 4× 1G SFP" },
  { model: "C1000-48P-4G-L", ports: "gi1/0/1-48 poe; gi1/0/49-52 sfp", poe: 370, notes: "Catalyst 1000, 48× 1G PoE+, 4× 1G SFP" },
  { model: "C1000-48FP-4G-L", ports: "gi1/0/1-48 poe; gi1/0/49-52 sfp", poe: 740, notes: "Catalyst 1000, 48× 1G PoE+, 4× 1G SFP" },
  { model: "C1000-48T-4G-L", ports: "gi1/0/1-48; gi1/0/49-52 sfp", poe: null, notes: "Catalyst 1000, 48× 1G, 4× 1G SFP" },
  { model: "C1000-24P-4X-L", ports: "gi1/0/1-24 poe; te1/0/1-4 sfp", poe: 195, notes: "Catalyst 1000, 24× 1G PoE+, 4× 10G SFP+" },
  { model: "C1000-48P-4X-L", ports: "gi1/0/1-48 poe; te1/0/1-4 sfp", poe: 370, notes: "Catalyst 1000, 48× 1G PoE+, 4× 10G SFP+" },
  { model: "CBS350-8P-2G", ports: "gi1/0/1-8 poe; gi1/0/9-10 sfp", poe: 67, notes: "Business 350, 8× 1G PoE+, 2× 1G combo" },
  { model: "CBS350-24P-4G", ports: "gi1/0/1-24 poe; gi1/0/25-28 sfp", poe: 195, notes: "Business 350, 24× 1G PoE+, 4× 1G SFP" },
  { model: "CBS350-24FP-4X", ports: "gi1/0/1-24 poe; te1/0/1-4 sfp", poe: 370, notes: "Business 350, 24× 1G PoE+, 4× 10G SFP+" },
  { model: "CBS350-48P-4G", ports: "gi1/0/1-48 poe; gi1/0/49-52 sfp", poe: 370, notes: "Business 350, 48× 1G PoE+, 4× 1G SFP" },
  { model: "CBS350-48FP-4X", ports: "gi1/0/1-48 poe; te1/0/1-4 sfp", poe: 740, notes: "Business 350, 48× 1G PoE+, 4× 10G SFP+" },
  { model: "CBS250-24P-4G", ports: "gi1/0/1-24 poe; gi1/0/25-28 sfp", poe: 195, notes: "Business 250, 24× 1G PoE+, 4× 1G SFP" },
  { model: "CBS250-48P-4G", ports: "gi1/0/1-48 poe; gi1/0/49-52 sfp", poe: 370, notes: "Business 250, 48× 1G PoE+, 4× 1G SFP" },
];
