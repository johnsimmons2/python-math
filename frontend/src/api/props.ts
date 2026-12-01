// Which properties a tab can see: every global property plus that tab's own formulas (a tab
// formula hides a global property with the same name inside its tab), and every instance of a
// parameterized property: its default, the global ones, and the tab's own.
import { useMemo } from "react";
import type { Meta, PropMeta } from "./client";
import { expansionKey, useInstances, type Domains, type Expansion } from "./instances";
import { useApp } from "./live";

export const displayOf = (p: PropMeta) => p.display ?? p.name;

export function visibleProps(all: PropMeta[], tabId: string | null): PropMeta[] {
  const mine = all.filter((p) => tabId && p.scope === `tab:${tabId}`);
  const shadowed = new Set(mine.map(displayOf));
  return all.filter((p) => (p.scope === "global" && !shadowed.has(displayOf(p))) || (tabId && p.scope === `tab:${tabId}`));
}

/** Each base property followed by its instances (entries with `instance` set). */
export function withInstances(
  base: PropMeta[],
  cls: string,
  meta: Meta | null,
  tabId: string | null,
  domains: Domains | undefined,
  cache: Record<string, Expansion>,
): PropMeta[] {
  const out: PropMeta[] = [];
  for (const p of base) {
    out.push(p);
    if (!p.params.length) continue;
    const seen = new Set([p.ref]);
    const add = (e: Expansion | undefined, scope: string) => {
      for (const i of e?.instances ?? []) {
        if (seen.has(i.ref)) continue;
        seen.add(i.ref);
        out.push({ ...p, ref: i.ref, label: i.label, scope, instance: i.params });
      }
    };
    add(meta?.instances?.[cls]?.[p.name], "global");
    if (domains?.[p.name]) add(cache[expansionKey(cls, p.name, domains[p.name])], `tab:${tabId}`);
  }
  return out;
}

export function useTabProps(cls: string, tabId: string | null): PropMeta[] {
  const meta = useApp((s) => s.meta);
  const tab = useInstances((s) => (tabId ? s.tabs[tabId] : undefined));
  const cache = useInstances((s) => s.cache);
  return useMemo(
    () => withInstances(visibleProps(meta?.props[cls] ?? [], tabId), cls, meta, tabId, tab?.domains, cache),
    [meta, cls, tabId, tab, cache],
  );
}

/** "n mod {m}" + "mod(m=6)" -> "n mod 6" */
function labelForRef(p: PropMeta, ref: string): string {
  const args = Object.fromEntries(
    ref.slice(ref.indexOf("(") + 1, -1).split(",").map((a) => a.split("=").map((x) => x.trim())).filter((a) => a.length === 2),
  );
  return p.label_template.replace(/\{(\w+)\}/g, (m, k) => args[k] ?? m);
}

/** Add entries for saved refs whose instance is no longer listed, so they still show (and can be removed). */
export function withRefs(props: PropMeta[], refs: string[]): PropMeta[] {
  const have = new Set(props.map((p) => p.ref));
  const extra: PropMeta[] = [];
  for (const ref of new Set(refs)) {
    if (have.has(ref) || !ref.includes("(")) continue;
    const base = props.find((p) => !p.instance && p.params.length > 0 && p.name === ref.split("(")[0]);
    if (base) extra.push({ ...base, ref, label: labelForRef(base, ref), instance: {} });
  }
  return extra.length ? [...props, ...extra] : props;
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
