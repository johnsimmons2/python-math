// Property documentation: fetched lazily, cached, and refreshed after edits.
import { useEffect, useSyncExternalStore } from "react";
import type { PropMeta } from "./client";

export type DocFields = {
  summary: string;
  meaning: string;
  calculation: string;
  notes: string;
  oeis: string;
  extra?: { title: string; body: string }[]; // custom sections added over time
};
export type PropDoc = {
  meta: PropMeta;
  defaults: DocFields;
  doc: DocFields;
  edited: string[];
  updated_at: number | null;
  code: string | null;
  module: string | null;
  used_by: string[];
};

const cache = new Map<string, PropDoc>();
const inflight = new Map<string, Promise<PropDoc>>();
const listeners = new Set<() => void>();
let version = 0;
const key = (cls: string, name: string) => `${cls}|${name}`;
const notify = () => {
  version++;
  listeners.forEach((f) => f());
};

async function call(method: string, cls: string, name: string, body?: unknown): Promise<PropDoc> {
  const r = await fetch(`/api/props/${cls}/${name}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error ?? `${r.status}`);
  return r.json();
}

export function loadDoc(cls: string, name: string): Promise<PropDoc> {
  const k = key(cls, name);
  const hit = cache.get(k);
  if (hit) return Promise.resolve(hit);
  let p = inflight.get(k);
  if (!p) {
    p = call("GET", cls, name).then((d) => {
      cache.set(k, d);
      inflight.delete(k);
      notify();
      return d;
    });
    inflight.set(k, p);
  }
  return p;
}

export async function saveDoc(cls: string, name: string, fields: Partial<DocFields>) {
  const d = await call("PUT", cls, name, fields);
  cache.set(key(cls, name), d);
  notify();
  return d;
}

export async function resetDoc(cls: string, name: string) {
  const d = await call("DELETE", cls, name);
  cache.set(key(cls, name), d);
  notify();
  return d;
}

/** Subscribe to a property's documentation (loads it on first use). */
export function usePropDoc(cls: string, name: string | null): PropDoc | undefined {
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => version,
  );
  useEffect(() => {
    if (name) loadDoc(cls, name).catch(() => {});
  }, [cls, name]);
  return name ? cache.get(key(cls, name)) : undefined;
}

// ------------------------------------------------------------------ all properties of a class
const allOrder = new Map<string, string[]>();
const allInflight = new Map<string, Promise<void>>();

export function loadAllDocs(cls: string): Promise<void> {
  let p = allInflight.get(cls);
  if (!p) {
    p = fetch(`/api/props/${cls}`)
      .then((r) => r.json())
      .then((d: { docs: PropDoc[] }) => {
        for (const doc of d.docs) cache.set(key(cls, doc.meta.name), doc);
        allOrder.set(cls, d.docs.map((x) => x.meta.name));
        notify();
      })
      .finally(() => allInflight.delete(cls));
    allInflight.set(cls, p);
  }
  return p;
}

/** Every property's documentation for a class (kept current as pages are edited). */
export function useAllDocs(cls: string): PropDoc[] | undefined {
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => version,
  );
  useEffect(() => {
    loadAllDocs(cls).catch(() => {});
  }, [cls]);
  const order = allOrder.get(cls);
  return order?.map((n) => cache.get(key(cls, n))!).filter(Boolean);
}
