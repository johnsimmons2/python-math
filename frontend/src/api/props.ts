// Which properties a tab can see: every global property plus that tab's own formulas. A tab
// formula hides a global property with the same name inside its tab.
import { useMemo } from "react";
import type { PropMeta } from "./client";
import { useApp } from "./live";

export const displayOf = (p: PropMeta) => p.display ?? p.name;

export function visibleProps(all: PropMeta[], tabId: string | null): PropMeta[] {
  const mine = all.filter((p) => tabId && p.scope === `tab:${tabId}`);
  const shadowed = new Set(mine.map(displayOf));
  return all.filter((p) => (p.scope === "global" && !shadowed.has(displayOf(p))) || (tabId && p.scope === `tab:${tabId}`));
}

export function useTabProps(cls: string, tabId: string | null): PropMeta[] {
  const meta = useApp((s) => s.meta);
  return useMemo(() => visibleProps(meta?.props[cls] ?? [], tabId), [meta, cls, tabId]);
}

/** A tab formula that was applied to all ("mod4@tab" -> "mod4"): find what a stored name now refers to. */
export function currentName(name: string, all: PropMeta[]): string | null {
  // plain names and refs of parameterized properties ("mod(m=6)") stay as they are
  const base = name.split("(")[0];
  if (all.some((p) => p.name === name || p.ref === name || (p.name === base && p.params.length > 0))) return name;
  const display = name.split("@")[0];
  const promoted = all.find((p) => p.scope === "global" && displayOf(p) === display);
  return promoted ? promoted.name : null;
}
