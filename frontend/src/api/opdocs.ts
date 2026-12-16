// Matrix-lab operator documentation: loaded once, cached, refreshed after edits.
import { useEffect, useSyncExternalStore } from "react";

export type OpDocFields = { summary: string; definition: string; shape: string; example: string; notes: string; links: string };
export type OpDoc = {
  key: string;
  label: string;
  symbol: string;
  group: string;
  related: string[];
  defaults: OpDocFields;
  doc: OpDocFields;
  links: [string, string][]; // [title, url], parsed from doc.links
  edited: string[];
  updated_at: number | null;
};

let docs: Map<string, OpDoc> | null = null;
let order: string[] = [];
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
let version = 0;
const notify = () => {
  version++;
  listeners.forEach((f) => f());
};

export function loadOpDocs(force = false): Promise<void> {
  if (docs && !force) return Promise.resolve();
  inflight ??= fetch("/api/opdocs")
    .then((r) => r.json())
    .then((d: { docs: OpDoc[] }) => {
      docs = new Map(d.docs.map((x) => [x.key, x]));
      order = d.docs.map((x) => x.key);
      notify();
    })
    .finally(() => (inflight = null));
  return inflight;
}

async function call(method: string, key: string, body?: unknown): Promise<OpDoc> {
  const r = await fetch(`/api/opdocs/${key}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error ?? j?.detail ?? `${r.status}`);
  return j;
}
const put = (d: OpDoc) => {
  docs?.set(d.key, d);
  notify();
  return d;
};
export const saveOpDoc = async (key: string, fields: Partial<OpDocFields>) => put(await call("PUT", key, fields));
export const resetOpDoc = async (key: string) => put(await call("DELETE", key));

function useVersion() {
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => version,
  );
  useEffect(() => {
    loadOpDocs().catch(() => {});
  }, []);
}

export function useOpDoc(key: string | null): OpDoc | undefined {
  useVersion();
  return key ? docs?.get(key) : undefined;
}

export function useAllOpDocs(): OpDoc[] | undefined {
  useVersion();
  return docs ? order.map((k) => docs!.get(k)!) : undefined;
}
