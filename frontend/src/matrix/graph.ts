// The object graph of a matrix-lab tab: value objects, operator nodes and equations, the wires
// between them, evaluation in dependency order, and the check that accepts or rejects a new wire.
import * as N from "./num";
import * as T from "./tensor";
import type { Shape, Tensor } from "./tensor";
import { OP_BY_KEY, defaultParams } from "./ops";
import * as X from "./mexpr";

export type NodeBase = { id: string; label: string; x: number; y: number; slice?: number[]; fan?: boolean };
export type ValueNode = NodeBase & { kind: "value"; shape: Shape; data: string[] };
export type OpNode = NodeBase & { kind: "op"; op: string; params: Record<string, string> };
export type ExprNode = NodeBase & { kind: "expr"; text: string };
export type LabNode = ValueNode | OpNode | ExprNode;
export type LabEdge = { id: string; from: string; to: string; port: number };

export type LabState = {
  nodes: LabNode[];
  edges: LabEdge[];
  view: { x: number; y: number; zoom: number };
  split: number; // fraction of the height given to the canvas
  fmt: N.NumFormat;
  selected: string | null; // node or edge id
};

export type Result = {
  t?: Tensor;
  error?: string;
  errorKind?: "shape" | "math" | "input" | "syntax" | "cycle";
  caption?: string; // e.g. "A·B"
  deps: string[]; // node ids this one reads
};

/** Value objects are capped well below the evaluation limit so the editor stays usable. */
export const MAX_VALUE_ENTRIES = 4096;
export const MAX_AXIS = 256;

export const uid = (p: string) => `${p}${Math.random().toString(36).slice(2, 8)}`;

export function nextLabel(nodes: LabNode[]): string {
  const used = new Set(nodes.map((n) => n.label));
  for (let round = 0; ; round++)
    for (let c = 65; c <= 90; c++) {
      const l = String.fromCharCode(c) + (round ? round : "");
      if (!used.has(l) && l !== "I" && l !== "T" && l !== "H") return l;
    }
}

export function labelProblem(label: string, self: string, nodes: LabNode[]): string | null {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(label)) return "letters, digits and _ only, starting with a letter";
  if (label === "i") return "i is the imaginary unit";
  if (label in X.FUNCS) return `${label} is a function name`;
  if (nodes.some((n) => n.id !== self && n.label === label)) return `${label} is already used`;
  return null;
}

// value nodes keep their entries as exact text; parse once per node object
const parsed = new WeakMap<ValueNode, { t?: Tensor; error?: string }>();
export function valueTensor(n: ValueNode): { t?: Tensor; error?: string } {
  let r = parsed.get(n);
  if (!r) {
    const data: N.C[] = [];
    let bad = -1;
    n.data.forEach((s, k) => {
      const c = s.trim() === "" ? N.ZERO : N.parseC(s);
      if (!c && bad < 0) bad = k;
      data.push(c ?? N.ZERO);
    });
    r =
      bad >= 0
        ? { error: `entry ${T.unravel(bad, n.shape).map((v) => v + 1).join(",")} (“${n.data[bad]}”) is not a number` }
        : { t: { shape: n.shape, data } };
    parsed.set(n, r);
  }
  return r;
}

export function makeValue(label: string, x: number, y: number, shape: Shape, fill?: (idx: number[]) => string): ValueNode {
  const data = Array.from({ length: T.size(shape) }, (_, i) => (fill ? fill(T.unravel(i, shape)) : "0"));
  return { id: uid("v"), kind: "value", label, x, y, shape, data };
}
export function makeOp(op: string, label: string, x: number, y: number): OpNode {
  return { id: uid("o"), kind: "op", op, label, x, y, params: defaultParams(OP_BY_KEY.get(op)!) };
}
export function makeExpr(label: string, x: number, y: number, text = ""): ExprNode {
  return { id: uid("e"), kind: "expr", label, x, y, text };
}
export function tensorToData(t: Tensor): string[] {
  return t.data.map((c) => N.fmtC(c, "exact"));
}

// ------------------------------------------------------------------ evaluation

const exprCache = new Map<string, { ast?: X.Ast; error?: string }>();
export function parseExpr(text: string): { ast?: X.Ast; error?: string } {
  let r = exprCache.get(text);
  if (!r) {
    try {
      r = { ast: X.parse(text) };
    } catch (e: any) {
      r = { error: e.message };
    }
    if (exprCache.size > 500) exprCache.clear();
    exprCache.set(text, r);
  }
  return r;
}

/** Node ids a node reads, in port order for operators (missing ports are empty strings). */
export function depsOf(n: LabNode, s: { nodes: LabNode[]; edges: LabEdge[] }): string[] {
  if (n.kind === "op") {
    const def = OP_BY_KEY.get(n.op);
    const ports = new Array(def?.inputs.length ?? 0).fill("");
    for (const e of s.edges) if (e.to === n.id && e.port < ports.length) ports[e.port] = e.from;
    return ports;
  }
  if (n.kind === "expr") {
    const p = parseExpr(n.text);
    if (!p.ast) return [];
    const byLabel = new Map(s.nodes.map((m) => [m.label, m.id]));
    return [...X.refs(p.ast)].map((l) => byLabel.get(l) ?? "").filter(Boolean);
  }
  return [];
}

// results are reused while the node and everything it reads are unchanged
type Memo = { node: LabNode; deps: (Result | undefined)[]; edges: string; r: Result };
const memo = new WeakMap<object, Map<string, Memo>>();

export function evaluateAll(s: LabState, owner: object): Map<string, Result> {
  let cache = memo.get(owner);
  if (!cache) memo.set(owner, (cache = new Map()));
  const byId = new Map(s.nodes.map((n) => [n.id, n]));
  const out = new Map<string, Result>();
  const visiting = new Set<string>();

  const run = (id: string): Result => {
    const done = out.get(id);
    if (done) return done;
    const n = byId.get(id)!;
    if (visiting.has(id)) return { error: "depends on itself", errorKind: "cycle", deps: [] };
    visiting.add(id);
    const deps = depsOf(n, s);
    const depResults = deps.map((d) => (d ? run(d) : undefined));
    visiting.delete(id);
    const edgeKey = n.kind === "op" ? deps.join(",") : "";
    const m = cache!.get(id);
    let r: Result;
    if (m && m.node === n && m.edges === edgeKey && m.deps.length === depResults.length && m.deps.every((d, k) => d === depResults[k]))
      r = m.r;
    else {
      r = compute(n, deps, depResults, byId);
      cache!.set(id, { node: n, deps: depResults, edges: edgeKey, r });
    }
    out.set(id, r);
    return r;
  };
  for (const n of s.nodes) run(n.id);
  for (const id of [...cache.keys()]) if (!byId.has(id)) cache.delete(id);
  return out;
}

function compute(n: LabNode, deps: string[], ins: (Result | undefined)[], byId: Map<string, LabNode>): Result {
  const label = (id: string) => byId.get(id)?.label ?? "?";
  if (n.kind === "value") {
    const v = valueTensor(n);
    return v.t ? { t: v.t, deps } : { error: v.error, errorKind: "input", deps };
  }
  if (n.kind === "op") {
    const def = OP_BY_KEY.get(n.op);
    if (!def) return { error: `unknown operator ${n.op}`, errorKind: "syntax", deps };
    const labels = deps.map((d, k) => (d ? label(d) : def.inputs[k]));
    let caption: string;
    try {
      caption = def.caption(labels, n.params);
    } catch {
      caption = def.name;
    }
    const missing = def.inputs.filter((_, k) => !deps[k]);
    if (missing.length)
      return { error: `connect ${missing.length === def.inputs.length && missing.length > 1 ? "both inputs" : `input ${missing.join(", ")}`}`, errorKind: "input", caption, deps };
    const bad = ins.findIndex((r) => !r?.t);
    if (bad >= 0) return { error: `input ${labels[bad]} has no value`, errorKind: "input", caption, deps };
    const ts = ins.map((r) => r!.t!);
    try {
      def.shape(
        ts.map((t) => t.shape),
        n.params,
      );
      return { t: def.run(ts, n.params), caption, deps };
    } catch (e: any) {
      return { error: e.message, errorKind: e instanceof T.ShapeError ? "shape" : "math", caption, deps };
    }
  }
  // equation
  const p = parseExpr(n.text);
  if (!n.text.trim()) return { error: "type an equation", errorKind: "input", deps };
  if (!p.ast) return { error: p.error, errorKind: "syntax", deps };
  const byLabel = new Map([...byId.values()].map((m) => [m.label, m]));
  const resById = new Map(deps.map((d, k) => [d, ins[k]]));
  try {
    const t = X.evaluate(p.ast, (name) => {
      const m = byLabel.get(name);
      if (!m) throw new X.ExprError(`no object is labelled ${name}${name.length > 1 && /^[A-Z]+$/.test(name) ? ` (write ${name.split("").join("*")} for a product)` : ""}`);
      if (m.id === n.id) throw new X.ExprError(`${name} refers to this equation itself`);
      const r = resById.get(m.id);
      if (!r?.t) throw new X.ExprError(`${name} has no value${r?.error ? `: ${r.error}` : ""}`);
      return r.t;
    });
    return { t, caption: n.text.trim(), deps };
  } catch (e: any) {
    return { error: e.message, errorKind: e instanceof T.ShapeError ? "shape" : e instanceof T.MathError ? "math" : "syntax", deps };
  }
}

// ------------------------------------------------------------------ wiring

/** Does `id` (transitively) read `target`? Used to refuse wires that would make a loop. */
function reads(s: LabState, id: string, target: string, seen = new Set<string>()): boolean {
  if (id === target) return true;
  if (seen.has(id)) return false;
  seen.add(id);
  const n = s.nodes.find((m) => m.id === id);
  if (!n) return false;
  return depsOf(n, s).some((d) => d && reads(s, d, target, seen));
}

export type WireCheck = { ok: boolean; message: string };

/**
 * Would wiring `from` into input `port` of operator `to` work? Checks loops and, when the shapes
 * are known, the operator's shape rule with the other inputs as currently connected.
 */
export function checkWire(s: LabState, results: Map<string, Result>, from: string, to: string, port: number): WireCheck {
  const target = s.nodes.find((n) => n.id === to);
  const src = s.nodes.find((n) => n.id === from);
  if (!target || !src) return { ok: false, message: "" };
  if (target.kind !== "op") return { ok: false, message: "only operator nodes take inputs" };
  if (from === to) return { ok: false, message: "a node cannot feed itself" };
  if (reads(s, from, to)) return { ok: false, message: `${src.label} already depends on ${target.label}: this would make a loop` };
  const def = OP_BY_KEY.get(target.op)!;
  const shapes: (Shape | null)[] = depsOf(target, s).map((d) => (d ? results.get(d)?.t?.shape ?? null : null));
  shapes[port] = results.get(from)?.t?.shape ?? null;
  if (shapes[port] === null) return { ok: true, message: `${src.label} has no value yet` };
  if (shapes.some((x) => x === null)) {
    // binary op with one side open: unary checks only apply when every input is known
    return { ok: true, message: `${src.label} (${T.shapeText(shapes[port]!)}) → ${def.name} · ${def.inputs[port]}` };
  }
  try {
    const out = def.shape(shapes as Shape[], target.params);
    return { ok: true, message: `${def.name} → ${T.shapeText(out)}` };
  } catch (e: any) {
    return { ok: false, message: e.message };
  }
}

/** First input port of `to` that would accept `from` (an empty one first), else the best failure. */
export function bestPort(s: LabState, results: Map<string, Result>, from: string, to: string): { port: number; check: WireCheck } | null {
  const target = s.nodes.find((n) => n.id === to);
  if (!target || target.kind !== "op") return null;
  const deps = depsOf(target, s);
  const order = deps.map((_, k) => k).sort((a, b) => Number(!!deps[a]) - Number(!!deps[b]));
  let first: { port: number; check: WireCheck } | null = null;
  for (const port of order) {
    const check = checkWire(s, results, from, to, port);
    if (check.ok) return { port, check };
    first ??= { port, check };
  }
  return first;
}

export function connect(s: LabState, from: string, to: string, port: number): LabEdge[] {
  return [...s.edges.filter((e) => !(e.to === to && e.port === port)), { id: uid("w"), from, to, port }];
}

/** Starter content for a new tab: two matrices wired into a product. */
export function initialState(): LabState {
  const a = makeValue("A", 0, 0, [2, 2], ([i, j]) => String(i * 2 + j + 1));
  const b = makeValue("B", 0, 150, [2, 3], ([i, j]) => String(i === j ? 1 : j - i));
  const m = makeOp("mul", "C", 300, 60);
  return {
    nodes: [a, b, m],
    edges: [
      { id: uid("w"), from: a.id, to: m.id, port: 0 },
      { id: uid("w"), from: b.id, to: m.id, port: 1 },
    ],
    view: { x: 80, y: 60, zoom: 1 },
    split: 0.62,
    fmt: "exact",
    selected: null,
  };
}
