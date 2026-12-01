// Instances of parameterized properties. A tab's domains ({prop: {param: "[1,5];1"}}) live in its
// saved state; the server expands them into instances, which are cached here. Global domains
// ("Apply all") arrive already expanded with /api/meta.
import { create } from "zustand";
import { api } from "./client";
import { useSettings } from "./settings";

export type Instance = { ref: string; label: string; params: Record<string, string> };
export type Expansion = { instances: Instance[]; notes: string[]; count: number; error?: string };
/** property -> parameter -> domain text */
export type Domains = Record<string, Record<string, string>>;

type State = { tabs: Record<string, { cls: string; domains: Domains }>; cache: Record<string, Expansion> };
export const useInstances = create<State>(() => ({ tabs: {}, cache: {} }));

export const expansionKey = (cls: string, prop: string, d: Record<string, string>) =>
  JSON.stringify([cls, prop, Object.entries(d).sort()]);

const loading = new Set<string>();
async function load(cls: string, domains: Domains) {
  const todo = Object.entries(domains).filter(([p, d]) => {
    const k = expansionKey(cls, p, d);
    return !useInstances.getState().cache[k] && !loading.has(k);
  });
  if (!todo.length) return;
  const keys = todo.map(([p, d]) => expansionKey(cls, p, d));
  keys.forEach((k) => loading.add(k));
  try {
    const r = await api.expandInstances(cls, todo.map(([prop, d]) => ({ prop, domains: d })));
    useInstances.setState((s) => ({ cache: { ...s.cache, ...Object.fromEntries(keys.map((k, i) => [k, r.results[i]])) } }));
  } catch {
    /* offline: asked again on the next change */
  } finally {
    keys.forEach((k) => loading.delete(k));
  }
}

/** A collection tab publishes its domains (null when it closes). */
export function setTabDomains(tabId: string, cls: string, domains: Domains | null) {
  useInstances.setState((s) => {
    const tabs = { ...s.tabs };
    if (domains) tabs[tabId] = { cls, domains };
    else delete tabs[tabId];
    return { tabs };
  });
  if (domains) load(cls, domains);
}

// limits (Options) and parameter defaults change what a domain expands to
useSettings.subscribe((s, prev) => {
  if (s.epoch === prev.epoch) return;
  useInstances.setState({ cache: {} });
  for (const t of Object.values(useInstances.getState().tabs)) load(t.cls, t.domains);
});

/** Add domain texts to a tab's existing ones (union), keeping them editable. */
export function mergeDomains(old: Record<string, string> | undefined, add: Record<string, string>): Record<string, string> {
  const out = { ...(old ?? {}) };
  for (const [k, v] of Object.entries(add)) {
    if (!v.trim()) continue;
    const parts = (out[k] ?? "").split("∪").map((x) => x.trim()).filter(Boolean);
    for (const x of v.split("∪").map((y) => y.trim()).filter(Boolean)) if (!parts.includes(x)) parts.push(x);
    out[k] = parts.join(" ∪ ");
  }
  return out;
}
