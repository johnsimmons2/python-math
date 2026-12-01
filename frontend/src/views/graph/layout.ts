// Base layouts for the node graph. Every node box has the same size and centres are kept at
// least one box-diagonal apart, so nodes never overlap at ANY rotation of the view.
//
//   value  — rows follow value order; within rows, nodes are ordered by their neighbours'
//            barycenters and pulled toward them (dot / GraphQL-voyager style).
//   flow   — rows follow graph depth (longest path along arrows), so arrows run top→bottom;
//            best for trees and flows (e.g. Collatz steps over a range).
//   path   — walk the connections and lay the walk out on a back-and-forth (snake) grid; a
//            single path or chain gets zero crossings (e.g. a trajectory tab with "Next in list").
//   circle — the same walk around a ring.
//   auto   — path when every node has ≤1 arrow in and ≤1 out; flow for other directed graphs;
//            value otherwise.
import type { Edge } from "./edges";

export type LayoutMode = "auto" | "value" | "flow" | "path" | "circle";
export type Layout = { x: Float64Array; y: Float64Array; rows: number; boxW: number; boxH: number; spacing: number; mode: Exclude<LayoutMode, "auto"> };

type Opts = { rowWidth: number; descending: boolean; labelChars: number; mode?: LayoutMode };

function dims(labelChars: number) {
  const boxW = Math.max(36, labelChars * 7.4 + 16);
  const boxH = 26;
  return { boxW, boxH, spacing: Math.hypot(boxW, boxH) + 14 };
}

function adjacency(n: number, edges: Edge[]) {
  const out: number[][] = Array.from({ length: n }, () => []);
  const inn: number[][] = Array.from({ length: n }, () => []);
  const und: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    if (e.a === e.b) continue;
    if (e.dir === "directed") {
      out[e.a].push(e.b);
      inn[e.b].push(e.a);
    } else {
      und[e.a].push(e.b);
      und[e.b].push(e.a);
    }
  }
  return { out, inn, und };
}

export function chooseMode(n: number, edges: Edge[]): Exclude<LayoutMode, "auto"> {
  if (!edges.length) return "value";
  const { out, inn, und } = adjacency(n, edges);
  const directed = edges.filter((e) => e.dir === "directed").length;
  // paths/chains: at most one arrow in, one arrow out, and at most two connections in total
  const chainLike = out.every((o, i) => o.length <= 1 && inn[i].length <= 1 && o.length + inn[i].length + und[i].length <= 2);
  if (chainLike) return "path";
  return directed >= edges.length / 2 ? "flow" : "value";
}

/** Walk order: start at sources (nothing points in) by value, follow arrows, then plain lines. */
function walkOrder(n: number, edges: Edge[]): number[] {
  const { out, inn, und } = adjacency(n, edges);
  const seen = new Uint8Array(n);
  const order: number[] = [];
  const visit = (s: number) => {
    const stack = [s];
    while (stack.length) {
      const v = stack.pop()!;
      if (seen[v]) continue;
      seen[v] = 1;
      order.push(v);
      // push in reverse so the smallest-value neighbour is walked first
      const next = [...out[v], ...und[v]].filter((w) => !seen[w]).sort((a, b) => b - a);
      for (const w of next) stack.push(w);
    }
  };
  const starts = [...Array(n).keys()].sort((a, b) => {
    const sa = inn[a].length === 0 && (out[a].length > 0 || und[a].length > 0) ? 0 : 1;
    const sb = inn[b].length === 0 && (out[b].length > 0 || und[b].length > 0) ? 0 : 1;
    return sa - sb || a - b;
  });
  for (const s of starts) if (!seen[s]) visit(s);
  return order;
}

/** Barycenter ordering within layers + spacing-preserving coordinate pass (shared by value/flow). */
function placeLayers(layers: number[][], n: number, edges: Edge[], spacing: number, rowGap: number) {
  const rowOf = new Int32Array(n);
  layers.forEach((l, r) => l.forEach((i) => (rowOf[i] = r)));
  const nbrs: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    nbrs[e.a].push(e.b);
    nbrs[e.b].push(e.a);
  }
  const pos = new Float64Array(n);
  layers.forEach((l) => l.forEach((i, k) => (pos[i] = l.length > 1 ? k / (l.length - 1) : 0.5)));
  if (edges.length) {
    for (let it = 0; it < 8; it++) {
      const order = it % 2 === 0 ? layers : [...layers].reverse();
      for (const l of order) {
        const bary = new Map<number, number>();
        for (const i of l) {
          let s = 0, w = 0;
          for (const j of nbrs[i]) {
            if (rowOf[j] === rowOf[i]) continue;
            const wt = 1 / Math.abs(rowOf[j] - rowOf[i]);
            s += pos[j] * wt;
            w += wt;
          }
          bary.set(i, w ? s / w : pos[i]);
        }
        l.sort((a, b) => bary.get(a)! - bary.get(b)! || a - b);
        l.forEach((i, k) => (pos[i] = l.length > 1 ? k / (l.length - 1) : 0.5));
      }
    }
  }
  const x = new Float64Array(n), y = new Float64Array(n);
  layers.forEach((l, r) => {
    const w = (l.length - 1) * spacing;
    l.forEach((i, k) => {
      x[i] = k * spacing - w / 2;
      y[i] = r * rowGap;
    });
  });
  if (edges.length) {
    for (let it = 0; it < 12; it++) {
      for (const l of layers) {
        const want = l.map((i) => {
          if (!nbrs[i].length) return x[i];
          let s = 0;
          for (const j of nbrs[i]) s += x[j];
          return 0.5 * x[i] + 0.5 * (s / nbrs[i].length);
        });
        const fwd = want.slice();
        for (let k = 1; k < fwd.length; k++) fwd[k] = Math.max(fwd[k], fwd[k - 1] + spacing);
        const bwd = want.slice();
        for (let k = bwd.length - 2; k >= 0; k--) bwd[k] = Math.min(bwd[k], bwd[k + 1] - spacing);
        l.forEach((i, k) => (x[i] = (fwd[k] + bwd[k]) / 2));
        for (let k = 1; k < l.length; k++) if (x[l[k]] < x[l[k - 1]] + spacing) x[l[k]] = x[l[k - 1]] + spacing;
      }
    }
  }
  return { x, y };
}

/** Graph depth: longest path along arrows (cycles collapsed); plain lines get BFS depth. */
function flowLayers(n: number, edges: Edge[]): number[][] {
  const { out, inn, und } = adjacency(n, edges);
  const depth = new Int32Array(n).fill(-1);
  // Kahn's algorithm; nodes left over sit on cycles and keep the depth they reached
  const indeg = Int32Array.from(inn.map((x) => x.length));
  const q: number[] = [];
  for (let i = 0; i < n; i++) if (indeg[i] === 0) ((depth[i] = 0), q.push(i));
  for (let h = 0; h < q.length; h++) {
    const v = q[h];
    for (const w of out[v]) {
      depth[w] = Math.max(depth[w], depth[v] + 1);
      if (--indeg[w] === 0) q.push(w);
    }
  }
  for (let i = 0; i < n; i++) if (depth[i] < 0) depth[i] = Math.max(0, ...inn[i].map((j) => depth[j] + 1).filter((d) => d > 0));
  // nodes with only plain lines: BFS depth from their component's smallest node
  const onlyUnd = (i: number) => !out[i].length && !inn[i].length && und[i].length;
  const seen = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    if (seen[s] || !onlyUnd(s)) continue;
    const bq = [s];
    seen[s] = 1;
    depth[s] = 0;
    for (let h = 0; h < bq.length; h++)
      for (const w of und[bq[h]]) if (!seen[w] && onlyUnd(w)) ((seen[w] = 1), (depth[w] = depth[bq[h]] + 1), bq.push(w));
  }
  const maxD = Math.max(0, ...depth);
  const layers: number[][] = Array.from({ length: maxD + 1 }, () => []);
  const isolated: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!out[i].length && !inn[i].length && !und[i].length) isolated.push(i);
    else layers[depth[i]].push(i);
  }
  const width = Math.max(4, Math.round(Math.sqrt(n)));
  for (let k = 0; k < isolated.length; k += width) layers.push(isolated.slice(k, k + width));
  return layers.filter((l) => l.length);
}

export function layoutGraph(n: number, edges: Edge[], opts: Opts): Layout {
  const { boxW, boxH, spacing } = dims(opts.labelChars);
  const mode = !opts.mode || opts.mode === "auto" ? chooseMode(n, edges) : opts.mode;
  const rowGap = spacing * (edges.length ? 1.6 : 1.05);

  if (mode === "path" || mode === "circle") {
    let order = walkOrder(n, edges);
    if (opts.descending) order = order.reverse();
    const x = new Float64Array(n), y = new Float64Array(n);
    if (mode === "circle") {
      const r = Math.max(spacing, (n * spacing) / (2 * Math.PI));
      order.forEach((i, k) => {
        const a = (2 * Math.PI * k) / Math.max(1, n) - Math.PI / 2;
        x[i] = r * Math.cos(a);
        y[i] = r * Math.sin(a);
      });
      return { x, y, rows: 1, boxW, boxH, spacing, mode };
    }
    const w = opts.rowWidth > 0 ? opts.rowWidth : Math.max(1, Math.round(Math.sqrt(n * 1.6)));
    const gap = spacing * 1.25;
    order.forEach((i, k) => {
      const r = Math.floor(k / w);
      const c = r % 2 === 0 ? k % w : w - 1 - (k % w);
      x[i] = c * spacing - ((w - 1) * spacing) / 2;
      y[i] = r * gap;
    });
    return { x, y, rows: Math.ceil(n / w), boxW, boxH, spacing, mode };
  }

  let layers: number[][];
  if (mode === "flow") {
    layers = flowLayers(n, edges);
  } else {
    const perRow = opts.rowWidth > 0 ? opts.rowWidth : Math.max(1, Math.round(Math.sqrt(n * (edges.length ? 1.2 : 2.2))));
    const rows = Math.ceil(n / perRow) || 1;
    layers = Array.from({ length: rows }, (_, r) => {
      const out: number[] = [];
      for (let i = r * perRow; i < Math.min(n, (r + 1) * perRow); i++) out.push(i);
      return out;
    });
  }
  if (opts.descending) layers.reverse();
  const { x, y } = placeLayers(layers, n, edges, spacing, rowGap);
  return { x, y, rows: layers.length, boxW, boxH, spacing, mode };
}
