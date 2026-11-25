// Graph-theory metadata for the node graph's "Graph info" sub-tab. Every metric returns the nodes
// (and optionally edges) that witness it, so the UI can highlight them. Expensive searches
// (maximum clique, diameter) run under time budgets and say when they were cut short.
import type { Val } from "../../formula/expr";
import type { GraphSnapshot } from "./graphStore";
import { components } from "./physics";

export type Metric = {
  key: string;
  label: string;
  value: string;
  nodes: number[];
  edges?: number[];
  note?: string;
  prop?: string; // the property this row is about (for its explanation card)
};
export type Section = { title: string; metrics: Metric[] };

const cmpVal = (a: Val, b: Val): number | null => {
  if (typeof a === "bigint" && typeof b === "bigint") return a < b ? -1 : a > b ? 1 : 0;
  if ((typeof a === "bigint" || typeof a === "number") && (typeof b === "bigint" || typeof b === "number")) return Number(a) - Number(b);
  return null;
};
const fmtVal = (v: Val) => (typeof v === "bigint" ? (v.toString().length > 18 ? `${v.toString().slice(0, 8)}…(${v.toString().length} digits)` : v.toString()) : String(v));

/** Nodes achieving the min / max of a numeric value. */
function extremes(n: number, get: (i: number) => Val): { min: Val; max: Val; minNodes: number[]; maxNodes: number[] } | null {
  let min: Val, max: Val;
  let minNodes: number[] = [], maxNodes: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = get(i);
    if (v === undefined || typeof v === "boolean" || Array.isArray(v) || typeof v === "string") continue;
    if (min === undefined || cmpVal(v, min)! < 0) (min = v), (minNodes = [i]);
    else if (cmpVal(v, min) === 0) minNodes.push(i);
    if (max === undefined || cmpVal(v, max)! > 0) (max = v), (maxNodes = [i]);
    else if (cmpVal(v, max) === 0) maxNodes.push(i);
  }
  return min === undefined ? null : { min, max, minNodes, maxNodes };
}

export function computeMetrics(s: GraphSnapshot, budgetMs = 400): Section[] {
  const n = s.items.length;
  const E = s.edges;
  const sections: Section[] = [];
  const outDeg = new Int32Array(n), inDeg = new Int32Array(n), deg = new Int32Array(n);
  const dOut = new Int32Array(n), dIn = new Int32Array(n); // directed connections only
  const und: Set<number>[] = Array.from({ length: n }, () => new Set());
  const out: number[][] = Array.from({ length: n }, () => []);
  const selfLoops: number[] = [];
  const edgeIndexByPair = new Map<string, number[]>();
  E.forEach((e, k) => {
    if (e.a === e.b) {
      selfLoops.push(e.a);
      return;
    }
    deg[e.a]++;
    deg[e.b]++;
    if (e.dir === "directed") {
      outDeg[e.a]++;
      inDeg[e.b]++;
      dOut[e.a]++;
      dIn[e.b]++;
      out[e.a].push(e.b);
    } else {
      outDeg[e.a]++;
      outDeg[e.b]++;
      inDeg[e.a]++;
      inDeg[e.b]++;
    }
    und[e.a].add(e.b);
    und[e.b].add(e.a);
    const pk = e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`;
    (edgeIndexByPair.get(pk) ?? edgeIndexByPair.set(pk, []).get(pk)!).push(k);
  });
  const edgesAmong = (nodes: number[]) => {
    const set = new Set(nodes);
    return E.map((e, k) => (set.has(e.a) && set.has(e.b) ? k : -1)).filter((k) => k >= 0);
  };
  const edgesAlong = (path: number[]) => {
    const ks: number[] = [];
    for (let i = 0; i + 1 < path.length; i++) {
      const a = path[i], b = path[i + 1];
      ks.push(...(edgeIndexByPair.get(a < b ? `${a}-${b}` : `${b}-${a}`) ?? []));
    }
    return ks;
  };
  const argAll = (arr: Int32Array, pick: "max" | "min") => {
    let best = pick === "max" ? -Infinity : Infinity;
    for (let i = 0; i < n; i++) best = pick === "max" ? Math.max(best, arr[i]) : Math.min(best, arr[i]);
    const nodes: number[] = [];
    for (let i = 0; i < n; i++) if (arr[i] === best) nodes.push(i);
    return { best, nodes };
  };

  // ---------------------------------------------------------------- values compared by the rules
  const valueMetrics: Metric[] = [];
  const vx = extremes(n, (i) => s.objs[i]?.v);
  if (vx) {
    valueMetrics.push({ key: "v-max", label: "largest value", value: fmtVal(vx.max), nodes: vx.maxNodes });
    valueMetrics.push({ key: "v-min", label: "smallest value", value: fmtVal(vx.min), nodes: vx.minNodes });
  }
  const props = [...new Set(s.rules.flatMap((r) => [...r.compiled.props]))];
  for (const p of props) {
    const ex = extremes(n, (i) => s.objs[i]?.props[p]);
    if (!ex) continue;
    valueMetrics.push({ key: `p-max-${p}`, label: `highest ${p}`, value: fmtVal(ex.max), nodes: ex.maxNodes, prop: p });
    valueMetrics.push({ key: `p-min-${p}`, label: `lowest ${p}`, value: fmtVal(ex.min), nodes: ex.minNodes, prop: p });
  }
  if (valueMetrics.length) sections.push({ title: "Values used by the connection rules", metrics: valueMetrics });

  // ---------------------------------------------------------------- connections
  const conn: Metric[] = [];
  conn.push({ key: "edges", label: "connections", value: E.length.toLocaleString(), nodes: [], edges: E.map((_, k) => k) });
  s.rules.forEach((r, ri) => {
    const ks = E.map((e, k) => (e.rule === ri ? k : -1)).filter((k) => k >= 0);
    const touched = [...new Set(ks.flatMap((k) => [E[k].a, E[k].b]))];
    conn.push({ key: `rule-${ri}`, label: `· ${r.rule.name}`, value: ks.length.toLocaleString(), nodes: touched, edges: ks });
  });
  const possible = (n * (n - 1)) / 2;
  conn.push({ key: "density", label: "density", value: possible ? `${((100 * edgesUnique(E)) / possible).toFixed(2)}%` : "—", nodes: [], note: "distinct connected pairs ÷ all possible pairs" });
  const isolated = [...Array(n).keys()].filter((i) => deg[i] === 0 && !selfLoops.includes(i));
  conn.push({ key: "isolated", label: "unconnected nodes", value: isolated.length.toLocaleString(), nodes: isolated });
  conn.push({ key: "self", label: "self-connections", value: selfLoops.length.toLocaleString(), nodes: [...new Set(selfLoops)] });
  sections.push({ title: "Connections", metrics: conn });

  // ---------------------------------------------------------------- degrees
  const degs: Metric[] = [];
  if (n) {
    const mx = argAll(deg, "max"), mn = argAll(deg, "min");
    const mxo = argAll(outDeg, "max"), mxi = argAll(inDeg, "max");
    degs.push({ key: "deg-max", label: "most connections", value: `${mx.best}`, nodes: mx.nodes, edges: E.map((e, k) => (mx.nodes.includes(e.a) || mx.nodes.includes(e.b) ? k : -1)).filter((k) => k >= 0) });
    degs.push({ key: "deg-min", label: "fewest connections", value: `${mn.best}`, nodes: mn.nodes });
    degs.push({ key: "out-max", label: "most outgoing (→)", value: `${mxo.best}`, nodes: mxo.nodes });
    degs.push({ key: "in-max", label: "most incoming (←)", value: `${mxi.best}`, nodes: mxi.nodes });
    degs.push({ key: "deg-avg", label: "average connections per node", value: (deg.reduce((a, b) => a + b, 0) / n).toFixed(2), nodes: [] });
    const hasDirected = E.some((e) => e.dir === "directed");
    if (hasDirected) {
      const sources = [...Array(n).keys()].filter((i) => dIn[i] === 0 && dOut[i] > 0);
      const sinks = [...Array(n).keys()].filter((i) => dOut[i] === 0 && dIn[i] > 0);
      degs.push({ key: "sources", label: "sources (no arrow points in)", value: `${sources.length}`, nodes: sources, note: "directed connections only; for a comparison rule these are the maximal elements" });
      degs.push({ key: "sinks", label: "sinks (no arrow points out)", value: `${sinks.length}`, nodes: sinks, note: "directed connections only; for a comparison rule these are the minimal elements" });
    }
  }
  sections.push({ title: "Degrees", metrics: degs });

  // ---------------------------------------------------------------- structure
  const st: Metric[] = [];
  // weakly connected components
  const seen = new Int32Array(n).fill(-1);
  const comps: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (seen[i] !== -1) continue;
    const c: number[] = [];
    const q = [i];
    seen[i] = comps.length;
    while (q.length) {
      const v = q.pop()!;
      c.push(v);
      for (const w of und[v]) if (seen[w] === -1) ((seen[w] = comps.length), q.push(w));
    }
    comps.push(c);
  }
  const nontrivial = comps.filter((c) => c.length > 1);
  const largestComp = comps.reduce((a, b) => (b.length > a.length ? b : a), [] as number[]);
  st.push({ key: "components", label: "connected groups (2+ nodes)", value: `${nontrivial.length}`, nodes: nontrivial.flat() });
  st.push({ key: "largest-comp", label: "largest connected group", value: `${largestComp.length} nodes`, nodes: largestComp, edges: edgesAmong(largestComp) });

  // cycles (strongly connected components over directed + bidirectional edges)
  const { comp, sizes } = components(n, E);
  const cyc = new Map<number, number[]>();
  for (let i = 0; i < n; i++) if (sizes.get(comp[i])! > 1) (cyc.get(comp[i]) ?? cyc.set(comp[i], []).get(comp[i])!).push(i);
  const cycles = [...cyc.values()];
  const biggestCycle = cycles.reduce((a, b) => (b.length > a.length ? b : a), [] as number[]);
  st.push({ key: "cycles", label: "cycles (strongly connected groups)", value: `${cycles.length}`, nodes: cycles.flat(), note: "directed / bidirectional connections only" });
  if (cycles.length) st.push({ key: "largest-cycle", label: "largest cycle group", value: `${biggestCycle.length} nodes`, nodes: biggestCycle, edges: edgesAmong(biggestCycle) });
  // undirected cycle rank (independent cycles) = E - V + C over the undirected view
  const uE = edgesUnique(E);
  st.push({ key: "cycle-rank", label: "independent cycles (undirected view)", value: `${Math.max(0, uE - n + comps.length)}`, nodes: [], note: "edges − nodes + groups" });

  // longest directed path (only meaningful when directed edges form no cycle)
  const dirOnly = E.every((e) => e.dir === "directed");
  if (dirOnly && E.length && cycles.length === 0) {
    const order: number[] = [];
    const indeg = Int32Array.from(inDeg);
    const q = [...Array(n).keys()].filter((i) => indeg[i] === 0);
    while (q.length) {
      const v = q.shift()!;
      order.push(v);
      for (const w of out[v]) if (--indeg[w] === 0) q.push(w);
    }
    const len = new Int32Array(n), prev = new Int32Array(n).fill(-1);
    for (const v of order) for (const w of out[v]) if (len[v] + 1 > len[w]) ((len[w] = len[v] + 1), (prev[w] = v));
    let end = 0;
    for (let i = 0; i < n; i++) if (len[i] > len[end]) end = i;
    const path: number[] = [];
    for (let v = end; v !== -1; v = prev[v]) path.unshift(v);
    st.push({ key: "longest-path", label: "longest chain (→)", value: `${len[end]} steps`, nodes: path, edges: edgesAlong(path), note: "longest directed path; exists because there are no cycles" });
  }

  // maximum clique (Bron–Kerbosch with pivoting, time-budgeted)
  const t0 = performance.now();
  let best: number[] = [];
  let maximal = 0;
  let cut = false;
  const bk = (R: number[], P: number[], X: number[]) => {
    if (performance.now() - t0 > budgetMs) {
      cut = true;
      return;
    }
    if (!P.length && !X.length) {
      maximal++;
      if (R.length > best.length) best = R;
      return;
    }
    if (R.length + P.length <= best.length) return; // cannot beat the best
    let pivot = -1, pd = -1;
    for (const u of [...P, ...X]) {
      const d = P.reduce((a, v) => a + (und[u].has(v) ? 1 : 0), 0);
      if (d > pd) ((pd = d), (pivot = u));
    }
    for (const v of P.filter((v) => !und[pivot].has(v))) {
      bk([...R, v], P.filter((w) => und[v].has(w)), X.filter((w) => und[v].has(w)));
      P = P.filter((w) => w !== v);
      X = [...X, v];
      if (cut) return;
    }
  };
  if (E.length) bk([], [...Array(n).keys()].filter((i) => und[i].size), []);
  if (best.length >= 2)
    st.push({ key: "clique", label: "largest clique", value: `${best.length} nodes`, nodes: best, edges: edgesAmong(best), note: `every pair connected (undirected view)${cut ? "; search stopped early, may not be the maximum" : ""}` });

  // triangles and clustering
  let tri = 0;
  const triNodes = new Set<number>();
  if (uE <= 20000) {
    for (let a = 0; a < n; a++)
      for (const b of und[a])
        if (b > a) for (const c of und[b]) if (c > b && und[a].has(c)) ((tri++), triNodes.add(a), triNodes.add(b), triNodes.add(c));
    st.push({ key: "triangles", label: "triangles", value: tri.toLocaleString(), nodes: [...triNodes] });
  }

  // diameter (BFS from every node in the undirected view; budgeted)
  if (n <= 1500 && E.length) {
    let diam = 0, pair: [number, number] = [0, 0], prevOf: Int32Array | null = null, done = true;
    const t1 = performance.now();
    for (let sIdx = 0; sIdx < n; sIdx++) {
      if (!und[sIdx].size) continue;
      if (performance.now() - t1 > budgetMs) {
        done = false;
        break;
      }
      const dist = new Int32Array(n).fill(-1), pv = new Int32Array(n).fill(-1);
      dist[sIdx] = 0;
      const q = [sIdx];
      for (let h = 0; h < q.length; h++) for (const w of und[q[h]]) if (dist[w] < 0) ((dist[w] = dist[q[h]] + 1), (pv[w] = q[h]), q.push(w));
      for (let t = 0; t < n; t++) if (dist[t] > diam) ((diam = dist[t]), (pair = [sIdx, t]), (prevOf = pv));
    }
    if (prevOf) {
      const path: number[] = [];
      for (let v = pair[1]; v !== -1; v = prevOf[v]) path.unshift(v);
      st.push({ key: "diameter", label: "diameter (longest shortest path)", value: `${diam} steps`, nodes: path, edges: edgesAlong(path), note: `undirected view${done ? "" : "; stopped early"}` });
    }
  }
  sections.push({ title: "Structure", metrics: st });
  return sections;
}

function edgesUnique(E: { a: number; b: number }[]): number {
  const s = new Set<string>();
  for (const e of E) if (e.a !== e.b) s.add(e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`);
  return s.size;
}
