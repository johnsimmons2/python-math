// Live state pushed by the backend over WebSocket: computed property values and job updates.
import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { api, type JobInfo, type Meta } from "./client";
import { isError, type Wire } from "./wire";

// ------------------------------------------------------------------ value cache
// Object documents keyed by "cls|id". Each merge replaces that object's record (so React
// snapshots stay referentially stable) and notifies only its subscribers, plus a global
// rAF-batched version counter for views that render many objects.
type Rec = Record<string, Wire>;
const data = new Map<string, Rec>();
const listeners = new Map<string, Set<() => void>>();
const globalListeners = new Set<() => void>();
let globalVersion = 0;
let rafPending = false;

const k = (cls: string, id: string) => `${cls}|${id}`;

function notifyGlobal() {
  if (rafPending) return;
  rafPending = true;
  // Batch to the next frame, but never depend on frames alone: hidden or throttled pages may not
  // fire requestAnimationFrame, which would leave every view waiting forever.
  const flush = () => {
    if (!rafPending) return;
    rafPending = false;
    globalVersion++;
    globalListeners.forEach((f) => f());
  };
  requestAnimationFrame(flush);
  setTimeout(flush, 100);
}

export const values = {
  get(cls: string, id: string): Rec | undefined {
    return data.get(k(cls, id));
  },
  merge(cls: string, id: string, props: Rec) {
    if (!props || Object.keys(props).length === 0) return;
    const key = k(cls, id);
    data.set(key, { ...data.get(key), ...props });
    listeners.get(key)?.forEach((f) => f());
    notifyGlobal();
  },
  /** Forget errors of one kind (e.g. "limit" after an Options change) so they are asked for again. */
  dropErrors(kind: string) {
    for (const [key, rec] of data) {
      const kept = Object.entries(rec).filter(([, v]) => !(isError(v) && v.kind === kind));
      if (kept.length === Object.keys(rec).length) continue;
      data.set(key, Object.fromEntries(kept));
      listeners.get(key)?.forEach((f) => f());
    }
    notifyGlobal();
  },
  subscribe(cls: string, id: string, fn: () => void) {
    const key = k(cls, id);
    let s = listeners.get(key);
    if (!s) listeners.set(key, (s = new Set()));
    s.add(fn);
    return () => {
      s!.delete(fn);
      if (s!.size === 0) listeners.delete(key);
    };
  },
};

export function useObjectValues(cls: string, id: string | undefined): Rec | undefined {
  return useSyncExternalStore(
    (fn) => (id ? values.subscribe(cls, id, fn) : () => {}),
    () => (id ? values.get(cls, id) : undefined),
  );
}

/** Re-render (at most once per frame) whenever any value arrives. */
export function useValuesVersion(): number {
  return useSyncExternalStore(
    (fn) => {
      globalListeners.add(fn);
      return () => globalListeners.delete(fn);
    },
    () => globalVersion,
  );
}

/** Ask the backend for values; cached ones return now, the rest stream in over the socket. */
export async function requestValues(
  cls: string,
  ids: string[],
  props: string[] | null,
  opts: { pool?: string; owner?: string; retry?: boolean } = {},
) {
  if (!ids.length) return;
  for (let i = 0; i < ids.length; i += 5000) {
    const r = await api.values({ cls, ids: ids.slice(i, i + 5000), props, ...opts });
    for (const [id, rec] of Object.entries(r.values)) values.merge(cls, id, rec);
  }
}

// ------------------------------------------------------------------ app store (jobs, meta, connection)
/** Inspector hover: enlarge objects in the source tab that share this property value. */
export type Hover = { source: string; cls: string; prop: string; value: Wire } | null;

type AppState = {
  meta: Meta | null;
  hover: Hover;
  setHover: (h: Hover) => void;
  jobs: Record<string, JobInfo>;
  connected: boolean;
  setMeta: (m: Meta) => void;
  upsertJobs: (js: JobInfo[]) => void;
};

export const useApp = create<AppState>((set) => ({
  meta: null,
  hover: null,
  setHover: (hover) => set({ hover }),
  jobs: {},
  connected: false,
  setMeta: (meta) => set({ meta }),
  upsertJobs: (js) =>
    set((s) => {
      const jobs = { ...s.jobs };
      for (const j of js) jobs[j.id] = j;
      // keep the store bounded: drop finished jobs older than 10 minutes
      const cutoff = Date.now() / 1000 - 600;
      for (const [id, j] of Object.entries(jobs)) if (j.finished && j.finished < cutoff) delete jobs[id];
      return { jobs };
    }),
}));

// ------------------------------------------------------------------ socket
let pendingJobs: JobInfo[] = [];
let jobFlush = false;

function handle(msg: any) {
  if (msg.type === "values") {
    for (const it of msg.items) values.merge(msg.cls, it.id, it.props);
  } else if (msg.type === "job") {
    pendingJobs.push(msg.job);
    if (!jobFlush) {
      jobFlush = true;
      setTimeout(() => {
        jobFlush = false;
        const js = pendingJobs;
        pendingJobs = [];
        useApp.getState().upsertJobs(js);
      }, 150);
    }
  } else if (msg.type === "meta") {
    api.meta().then(useApp.getState().setMeta).catch(() => {});
  } else if (msg.type === "hello") {
    useApp.getState().upsertJobs(msg.jobs);
  } else if (msg.type === "batch") {
    msg.messages.forEach(handle);
  }
}

export function connectLive() {
  let delay = 500;
  const open = () => {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    ws.onopen = () => {
      delay = 500;
      useApp.setState({ connected: true });
    };
    ws.onmessage = (e) => handle(JSON.parse(e.data));
    ws.onclose = () => {
      useApp.setState({ connected: false });
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 8000);
    };
  };
  open();
}
