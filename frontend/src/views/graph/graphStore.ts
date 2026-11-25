// Per-tab bridge between a node graph view and its "Graph info" sub-tab: the graph publishes a
// snapshot of its nodes/edges; the info panel publishes highlights (hover = transient,
// pinned = sticky) that the graph renders.
import { useSyncExternalStore } from "react";
import type { Item } from "../../api/wire";
import type { Compiled, Obj } from "../../formula/expr";
import type { Edge, EdgeRule } from "./edges";

export type GraphSnapshot = {
  cls: string;
  items: Item[]; // node i -> object
  labels: string[];
  edges: Edge[];
  objs: Obj[]; // evaluated objects (values + referenced property values)
  rules: { rule: EdgeRule; compiled: Compiled }[];
  version: number;
};

export type Highlight = { key: string; label: string; nodes: number[]; edges?: number[] } | null;
type HL = { hover: Highlight; pinned: Highlight };

const snaps = new Map<string, GraphSnapshot>();
const hls = new Map<string, HL>();
const listeners = new Set<() => void>();
let version = 0;
const notify = () => {
  version++;
  listeners.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

export function publishSnapshot(tabId: string, s: Omit<GraphSnapshot, "version"> | null) {
  if (!s) snaps.delete(tabId);
  else {
    const prev = snaps.get(tabId);
    snaps.set(tabId, { ...s, version: (prev?.version ?? 0) + 1 });
  }
  hls.delete(tabId); // node indices may have changed
  notify();
}

export function setHighlight(tabId: string, which: "hover" | "pinned", h: Highlight) {
  const cur = hls.get(tabId) ?? { hover: null, pinned: null };
  hls.set(tabId, { ...cur, [which]: h });
  notify();
}

export function useGraphSnapshot(tabId: string): GraphSnapshot | undefined {
  useSyncExternalStore(subscribe, () => version);
  return snaps.get(tabId);
}

export function useGraphHighlight(tabId: string): HL {
  useSyncExternalStore(subscribe, () => version);
  return hls.get(tabId) ?? { hover: null, pinned: null };
}
