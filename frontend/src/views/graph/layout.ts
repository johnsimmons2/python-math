// Layered layout: rows follow value order (top→bottom or reversed); within rows, nodes are
// ordered by the barycenter of their neighbours and then pulled toward them, so connected
// nodes group together (like a dot/GraphQL-voyager layout). Every node box has the same size
// and centres are kept at least one box-diagonal apart, so nodes never overlap at ANY rotation
// of the view (labels stay upright while positions rotate).
import type { Edge } from "./edges";

export type Layout = { x: Float64Array; y: Float64Array; rows: number; boxW: number; boxH: number; spacing: number };

export function layoutGraph(
  n: number,
  edges: Edge[],
  opts: { rowWidth: number; descending: boolean; labelChars: number },
): Layout {
  const boxW = Math.max(36, opts.labelChars * 7.4 + 16);
  const boxH = 26;
  const spacing = Math.hypot(boxW, boxH) + 14; // min centre distance, rotation-safe
  const rowGap = spacing * (edges.length ? 1.6 : 1.05);

  const perRow = opts.rowWidth > 0 ? opts.rowWidth : Math.max(1, Math.round(Math.sqrt(n * (edges.length ? 1.2 : 2.2))));
  const rows = Math.ceil(n / perRow) || 1;
  // layer[r] = node indices (rank order = value order)
  const layers: number[][] = Array.from({ length: rows }, (_, r) => {
    const out: number[] = [];
    for (let i = r * perRow; i < Math.min(n, (r + 1) * perRow); i++) out.push(i);
    return out;
  });
  if (opts.descending) layers.reverse();
  const rowOf = new Int32Array(n);
  layers.forEach((l, r) => l.forEach((i) => (rowOf[i] = r)));

  const nbrs: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    nbrs[e.a].push(e.b);
    nbrs[e.b].push(e.a);
  }

  // 1) crossing reduction: barycenter sweeps on normalized positions
  const pos = new Float64Array(n);
  const norm = () => layers.forEach((l) => l.forEach((i, k) => (pos[i] = l.length > 1 ? k / (l.length - 1) : 0.5)));
  norm();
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

  // 2) coordinates: start packed and centred, then pull toward neighbours keeping order + spacing
  const x = new Float64Array(n);
  const y = new Float64Array(n);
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
        // enforce order + min spacing: forward then backward pass, then average
        const fwd = want.slice();
        for (let k = 1; k < fwd.length; k++) fwd[k] = Math.max(fwd[k], fwd[k - 1] + spacing);
        const bwd = want.slice();
        for (let k = bwd.length - 2; k >= 0; k--) bwd[k] = Math.min(bwd[k], bwd[k + 1] - spacing);
        l.forEach((i, k) => (x[i] = (fwd[k] + bwd[k]) / 2));
        // the average of two valid placements can violate spacing; repair with a forward pass
        for (let k = 1; k < l.length; k++) if (x[l[k]] < x[l[k - 1]] + spacing) x[l[k]] = x[l[k - 1]] + spacing;
      }
    }
  }
  return { x, y, rows, boxW, boxH, spacing };
}
