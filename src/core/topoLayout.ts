/**
 * Deterministic topology layout for switch networks.
 *
 *  ┌──────────── core location (band at the top) ────────────┐
 *  │  [CORE-A]   [CORE-B]   [CORE-C]   [other switches…]      │
 *  └──────────────────────────────────────────────────────────┘
 *        │ │ │   bus lanes (one lane per core, one colour each)
 *  ┌─ Location ─┐  ┌─ Location ─┐  ┌─ Location ─┐
 *  ││ [SW-1]    │  ││ [SW-4]    │  ││ [SW-7]    │   links enter from the
 *  ││ [SW-2]    │  ││ [SW-5]    │  ││ [SW-8]  ┐ │   left gutter; links inside
 *  └────────────┘  └────────────┘  └─────────┘ ┘   one location use the right side
 *
 * Pure geometry: the same layout draws the app view, the PNG and the Excel picture.
 */
import { buildTree, endpointSummary, switchLinks, type GraphLink } from "./tree";
import { normKey, type Row, type Tables } from "./schema";

export const NODE_W = 210;
export const NODE_H = 62;
const ROW_GAP = 14; // between switches in a card
const CARD_PAD = 14;
const CARD_HEAD = 30;
const CARD_GAP = 46;
const LANE = 7;

export interface LNode {
  id: string; // normKey(name)
  sw: Row;
  x: number;
  y: number;
  card: number;
  /** Core switch this switch hangs off (for the link colour), or null. */
  root: string | null;
  core: boolean;
  summary: { type: string; count: number }[];
}

export interface LCard {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  core: boolean;
}

export interface LEdge {
  id: string;
  link: GraphLink;
  a: string;
  b: string;
  /** SVG path. */
  d: string;
  /** Colour group (a core switch id) or null for core-to-core links. */
  root: string | null;
  fiber: boolean;
  /** Label anchor points near each end. */
  la: { x: number; y: number; text: string; vertical?: boolean };
  lb: { x: number; y: number; text: string; vertical?: boolean };
}

export interface Layout {
  nodes: LNode[];
  cards: LCard[];
  edges: LEdge[];
  width: number;
  height: number;
  /** Core switch ids in colour order. */
  roots: string[];
}

const FIBER = /\b(fib(er|re)|sfp\+?|lr|lx|lh|sx|zx|sm|mm|dac|optic(al)?)\b/i;
const ROLE_RANK: Record<string, number> = { "Core L3": 0, Distribution: 1, Access: 2, Field: 3, Other: 4 };

