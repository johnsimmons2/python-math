import type { Expansion } from "./instances";
import type { Item, Wire } from "./wire";

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: any) {
    super(message);
  }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data: any = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* plain text */
  }
  if (!r.ok) {
    const msg = (data && (data.error || (typeof data.detail === "string" ? data.detail : null))) || `${r.status} ${r.statusText}`;
    throw new ApiError(msg, r.status, data);
  }
  return data as T;
}

export type CollectionSpec =
  | { kind: "explicit"; ids: string[]; source?: string; cls?: string }
  | { kind: "range"; start: string; stop: string; step: string; cls?: string }
  | { kind: "sequence"; name: string; params: Record<string, any>; cls?: string }
  | { kind: "filter"; base: CollectionSpec; where: Cond[]; mode?: "all" | "any"; negate?: boolean; cls?: string }
  | { kind: "setop"; op: SetOp; a: CollectionSpec; b: CollectionSpec; names?: string[]; cls?: string }
  | { kind: "oeis"; anum: string; cls?: string }
  | { kind: "ranges"; source: string; ranges?: { start: string; stop: string; step: string }[]; cls?: string }
  | { kind: "formula"; expr: string; start: string; stop: string; cls?: string }
  | { kind: "recurrence"; expr: string; initial: string | string[]; start: string; count: string | number; cls?: string };

export type OeisStatus = {
  installed: boolean;
  files: Record<string, number | null>;
  index: { sequences: number; windows: number; built_at: number; version: number } | null;
  job: JobInfo | null;
  last_error: string | null;
  sources: Record<string, string>;
};

export type OeisResult = {
  anum: string;
  name: string;
  variant: string;
  kind: "aligned" | "same-values" | "subset" | "superset" | "partial";
  score: number;
  stored_terms: number;
  stored_max: Wire;
  alignment: { overlap: number; agree: number; mismatch: number; run: number; start: number; t_start: number; offset: number;
    first_bad: { index: number; yours: Wire; oeis: Wire; oeis_index: number } | null };
  value_range: { lo: Wire; hi: Wire; both: number; only_yours: number; only_oeis: number; relation: string;
    examples_only_yours: Wire[]; examples_only_oeis: Wire[] } | null;
  coverage: { checked: number; query_items: number; total_items: number; unchecked: number; checked_upto_value: Wire };
  preview: Wire[];
};

export type OeisMatch = { results: OeisResult[]; sequences: number; index_version: number; query_terms: number; total_items: number; cached: boolean };

export type SetOp = "and" | "or" | "a_minus_b" | "b_minus_a" | "xor";

export type Comparison = {
  a: { spec: CollectionSpec; title: string; stats: Stats };
  b: { spec: CollectionSpec; title: string; stats: Stats };
  counts: { both: number; a_only: number; b_only: number };
  preview: { both: Item[]; a_only: Item[]; b_only: Item[] };
  distinct: { a: number; b: number };
};

export type Op = "true" | "false" | "eq" | "ne" | "lt" | "le" | "gt" | "ge" | "defined" | "error";
export type Cond = { prop: string; op: Op; value?: Wire };

export type NumericSummary = {
  count: number;
  min?: Wire;
  max?: Wire;
  mean?: Wire;
  median?: Wire;
  std?: number | null;
  distinct?: number;
  top?: [Wire, number][];
  hist?:
    | { kind: "values"; labels: Wire[]; counts: number[] }
    | { kind: "bins"; edges: number[]; counts: number[]; log: boolean }
    | { kind: "none" };
  log?: boolean;
  series?: [number, number | null, number][];
  values?: [Wire, number][] | null;
};

export type PropStats = {
  type: string;
  count: number;
  defined: number;
  errors: number;
  true?: number;
  false?: number;
  series?: [number, number | null, number][];
  numeric?: NumericSummary;
  numeric_of?: string;
  categories?: [string, number][];
};

export type Stats = {
  length: number;
  scanned: number;
  failed: number;
  sampled: boolean;
  sample_note: string | null;
  range: { min: Wire; max: Wire };
  x: NumericSummary;
  props: Record<string, PropStats>;
  absent: { prop: string; reason: string }[];
};

export type ParamMeta = {
  name: string;
  type: "int" | "rational" | "str" | "enum";
  default: string;
  setting: string | null;
  min: number | string | null;
  max: number | string | null;
  choices: string[] | null;
  prime: boolean;
  label: string;
  description: string;
};

export type DomainPreview = { param: string; count: number; values: Wire[]; refs: string[]; skipped: number; notes: string[] };

export type PropMeta = {
  name: string;
  /** canonical reference of the default instance, e.g. mod(m=4); the key of its values */
  ref: string;
  label_template: string;
  params: ParamMeta[];
  cls: string;
  label: string;
  result_type: "int" | "bool" | "float" | "str" | "int_list" | "factorization" | "enum" | "rational";
  cost: string;
  deps: string[];
  group: string;
  description: string;
  scope: string;
  kind: string;
  hash: string;
  display?: string;
  /** set on instances of a parameterized property: its parameter values */
  instance?: Record<string, string>;
  source?: string | null;
  trajectory?: { sequence: string; param: string; label: string } | null; // iterated process: its steps as a sequence
};

export type FormulaIn = { cls?: string; display: string; source: string; kind: "formula" | "python"; scope: string; label?: string; result_type?: string; ids?: string[] };
export type Metric = { id: string; label: string; agg: "count" | "share" | "sum" | "mean" | "min" | "max"; expr?: string; where?: string };
export type MetricResult = { id: string; value: Wire; count: number; note: string | null };

export type SequenceMeta = {
  name: string;
  label: string;
  cls: string;
  description: string;
  params: { name: string; label: string; type: string; default: any; description: string }[];
};

export type Meta = {
  /** global instances: class -> property -> domains and what they expand to */
  instances?: Record<string, Record<string, Expansion & { domains: Record<string, string> }>>;
  classes: Record<string, { name: string; label: string; description: string }>;
  props: Record<string, PropMeta[]>;
  sequences: SequenceMeta[];
};

export type JobInfo = {
  id: string;
  label: string;
  task: string;
  pool: string;
  owner: string | null;
  state: "queued" | "running" | "done" | "failed" | "cancelled";
  done: number;
  total: number;
  message: string | null;
  error: string | null;
  error_kind: string | null;
  created: number;
  started: number | null;
  finished: number | null;
  worker: string | null;
};

export type Health = {
  version: string;
  cpu_count: number;
  pools: Record<string, { workers: number; busy: number; ready: number; restarts: number; queued: number }>;
  gpu: null | { available: boolean; name?: string; memory_gb?: number; error?: string };
  cached_values: number;
  primes_sieved_upto: number;
};

export const api = {
  meta: () => req<Meta>("GET", "/api/meta"),
  health: () => req<Health>("GET", "/api/health"),
  parse: (text: string, force = false) => req<{ items: Item[] }>("POST", "/api/parse", { text, force }),
  describe: (spec: CollectionSpec, owner?: string) =>
    req<{ spec: CollectionSpec; title: string; length: number; failed: number; hash: string }>("POST", "/api/collections/describe", { spec, owner }),
  compare: (body: { a: CollectionSpec; b: CollectionSpec; props?: string[] | null; sample?: number; owner?: string }) =>
    req<Comparison>("POST", "/api/collections/compare", body),
  oeisStatus: () => req<OeisStatus>("GET", "/api/oeis/status"),
  oeisInstall: (rebuildOnly = false) => req<{ job: JobInfo }>("POST", "/api/oeis/install", { rebuild_only: rebuildOnly }),
  oeisMatch: (spec: CollectionSpec, owner?: string, limit = 10_000) => req<OeisMatch>("POST", "/api/oeis/match", { spec, owner, limit }),
  formulaPreview: (f: FormulaIn) =>
    req<{ values: Record<string, Wire>; result_type: string; deps: Record<string, string> }>("POST", "/api/formulas/preview", f),
  formulaCreate: (f: FormulaIn) => req<PropMeta>("POST", "/api/formulas", f),
  formulaUpdate: (name: string, f: FormulaIn) => req<PropMeta>("PUT", `/api/formulas/${encodeURIComponent(name)}`, f),
  formulaDelete: (name: string) => req("DELETE", `/api/formulas/${encodeURIComponent(name)}`),
  formulaPromote: (name: string, display?: string) => req<PropMeta>("POST", `/api/formulas/${encodeURIComponent(name)}/promote`, { display }),
  metrics: (spec: CollectionSpec, metrics: Metric[], scope: string, owner?: string, sample = 10_000) =>
    req<{ length: number; scanned: number; sampled: boolean; failed: number; results: MetricResult[] }>("POST", "/api/collections/metrics", { spec, metrics, scope, owner, sample }),
  stats: (body: { spec: CollectionSpec; props?: string[] | null; scope: "page" | "all"; offset?: number; limit?: number; sample?: number; owner?: string }) =>
    req<Stats>("POST", "/api/collections/stats", body),
  window: (spec: CollectionSpec, offset: number, limit: number, owner?: string) =>
    req<{ length: number; offset: number; items: Item[] }>("POST", "/api/collections/window", { spec, offset, limit, owner }),
  values: (body: { cls: string; ids: string[]; props?: string[] | null; pool?: string; owner?: string; retry?: boolean }) =>
    req<{ values: Record<string, Record<string, Wire>>; pending: number }>("POST", "/api/values", body),
  digits: (cls: string, id: string) => req<string>("GET", `/api/object/${cls}/${encodeURIComponent(id)}/digits`),
  jobs: () => req<{ jobs: JobInfo[] }>("GET", "/api/jobs"),
  cancelJob: (id: string) => req("POST", `/api/jobs/${id}/cancel`),
  cancelOwner: (owner: string) => req("POST", `/api/jobs/cancel-owner/${encodeURIComponent(owner)}`),
  debug: (kind: string, seconds?: number) => req("POST", `/api/debug/${kind}${seconds ? `?seconds=${seconds}` : ""}`),
  settings: () => req<unknown>("GET", "/api/settings"),
  putSettings: (s: Record<string, any>) => req<unknown>("PUT", "/api/settings", s),
  expandInstances: (cls: string, items: { prop: string; domains: Record<string, string> }[]) =>
    req<{ results: Expansion[] }>("POST", "/api/instances/expand", { cls, items }),
  putInstances: (cls: string, prop: string, domains: Record<string, string>, merge = false) =>
    req<Expansion & { domains: Record<string, string> }>("PUT", `/api/instances/${cls}/${prop}`, { domains, merge }),
  domainPreview: (body: { cls: string; prop: string; param?: string; text: string }) =>
    req<DomainPreview>("POST", "/api/domain/preview", body),
  workspace: (id: string) => req<{ id: string; name: string; state: any }>("GET", `/api/workspace/${id}`),
  putWorkspace: (id: string, state: any) => req("PUT", `/api/workspace/${id}`, { name: id, state }),
  workspaceHistory: (id: string) =>
    req<{ history: { hid: number; saved_at: number; titles: string[] }[] }>("GET", `/api/workspace/${id}/history`),
  restoreWorkspace: (id: string, hid: number) => req("POST", `/api/workspace/${id}/restore/${hid}`),
};
