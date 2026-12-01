// Force-directed layout for the node graph (the "physics" feel of Obsidian / GraphQL viewers).
//
// Solve (deterministic, off-screen):
//   1. several starting arrangements (layered layout, mirrored, row-shuffled) are each settled
//      with d3-force: link springs, many-body repulsion, collision (node centres stay one
//      box-diagonal apart, so nothing overlaps at any rotation), a y-anchor toward the
//      value-ordered rows ("value order" strength), and a pull that keeps each cycle together;
//   2. the arrangement with the fewest edge crossings wins;
//   3. an untangling pass swaps nearby nodes whenever that removes crossings (swaps never break
//      spacing; with strict value order only same-row swaps are allowed).
// Display: the result is tweened into place. Dragging a node runs the live simulation, so its
// neighbours follow; after the drop the layout settles and untangles again.
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationNodeDatum,
} from "d3-force";
import { useEffect, useRef, useState } from "react";
import type { Edge } from "./edges";
import type { Layout } from "./layout";

type SNode = SimulationNodeDatum & { i: number; comp: number };
type Pos = { x: Float64Array; y: Float64Array };

/** Cycles: strongly connected components over directed + bidirectional edges (iterative Tarjan). */
export function components(n: number, edges: Edge[]): { comp: Int32Array; sizes: Map<number, number> } {
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    if (e.dir === "undirected") continue; // plain lines don't define cycles
    adj[e.a].push(e.b);
    if (e.dir === "bidirectional") adj[e.b].push(e.a);
  }
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const comp = new Int32Array(n).fill(-1);
  const stack: number[] = [];
  let idx = 0, c = 0;
  for (let s = 0; s < n; s++) {
    if (index[s] !== -1) continue;
    const work: [number, number][] = [[s, 0]];
    index[s] = low[s] = idx++;
    stack.push(s);
    onStack[s] = 1;
    while (work.length) {
      const top = work[work.length - 1];
      const [v, k] = top;
      if (k < adj[v].length) {
        top[1]++;
        const w = adj[v][k];
        if (index[w] === -1) {
          index[w] = low[w] = idx++;
          stack.push(w);
          onStack[w] = 1;
          work.push([w, 0]);
        } else if (onStack[w]) low[v] = Math.min(low[v], index[w]);
      } else {
        work.pop();
        if (work.length) {
          const u = work[work.length - 1][0];
          low[u] = Math.min(low[u], low[v]);
        }
        if (low[v] === index[v]) {
          let w: number;
          do {
            w = stack.pop()!;
            onStack[w] = 0;
            comp[w] = c;
          } while (w !== v);
          c++;
        }
      }
    }
  }
  const sizes = new Map<number, number>();
  for (let i = 0; i < n; i++) sizes.set(comp[i], (sizes.get(comp[i]) ?? 0) + 1);
  return { comp, sizes };
}

// ------------------------------------------------------------------ crossings
const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
function crosses(x: Float64Array, y: Float64Array, e: Edge, f: Edge): boolean {
  if (e.a === f.a || e.a === f.b || e.b === f.a || e.b === f.b) return false;
  const d1 = orient(x[e.a], y[e.a], x[e.b], y[e.b], x[f.a], y[f.a]);
  const d2 = orient(x[e.a], y[e.a], x[e.b], y[e.b], x[f.b], y[f.b]);
  const d3 = orient(x[f.a], y[f.a], x[f.b], y[f.b], x[e.a], y[e.a]);
  const d4 = orient(x[f.a], y[f.a], x[f.b], y[f.b], x[e.b], y[e.b]);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function uniqueEdges(edges: Edge[]): Edge[] {
  const seen = new Set<string>();
  const out: Edge[] = [];
  for (const e of edges) {
    if (e.a === e.b) continue;
    const k = e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(e);
    }
  }
  return out;
}

/** Number of pairs of (straight) edges that cross; null when there are too many edges to count. */
export function countCrossings(x: Float64Array, y: Float64Array, edges: Edge[], cap = 2500): number | null {
  const es = uniqueEdges(edges);
  if (es.length > cap) return null;
  let n = 0;
  for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) if (crosses(x, y, es[i], es[j])) n++;
  return n;
}

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => (s = (1664525 * s + 1013904223) >>> 0) / 4294967296;
}

// ------------------------------------------------------------------ simulation
type Ctx = {
  n: number;
  edges: Edge[];
  links: Edge[];
  spacing: number;
  targetY: (i: number) => number;
  comp: Int32Array;
  sizes: Map<number, number>;
  pins: (i: number) => [number, number] | null;
  order: number;
  targetX?: (i: number) => number; // non-value layouts also hold their x shape
};

function makeSim(ctx: Ctx, start: Pos): { sim: Simulation<SNode, undefined>; nodes: SNode[] } {
  const nodes: SNode[] = Array.from({ length: ctx.n }, (_, i) => {
    const pin = ctx.pins(i);
    return { i, comp: ctx.comp[i], x: pin ? pin[0] : start.x[i], y: pin ? pin[1] : start.y[i], fx: pin?.[0], fy: pin?.[1] };
  });
  const sp = ctx.spacing;
  const cluster = (alpha: number) => {
    const acc = new Map<number, [number, number, number]>();
    for (const d of nodes) {
      if (ctx.sizes.get(d.comp)! < 2) continue;
      const a = acc.get(d.comp) ?? [0, 0, 0];
      acc.set(d.comp, [a[0] + d.x!, a[1] + d.y!, a[2] + 1]);
    }
    for (const d of nodes) {
      const a = acc.get(d.comp);
      if (!a) continue;
      d.vx! += (a[0] / a[2] - d.x!) * 0.2 * alpha;
      d.vy! += (a[1] / a[2] - d.y!) * 0.2 * alpha;
    }
  };
  const sim = forceSimulation<SNode>(nodes)
    .randomSource(lcg(1234))
    .force(
      "link",
      forceLink<SNode, { source: number; target: number }>(ctx.links.map((e) => ({ source: e.a, target: e.b })))
        .id((d) => d.i)
        .distance(sp * 1.1)
        .strength(0.7),
    )
    .force("charge", forceManyBody<SNode>().strength(-sp * 1.6).distanceMax(sp * 6))
    .force("collide", forceCollide<SNode>(sp / 2).strength(1).iterations(3))
    .force("rows", forceY<SNode>((d) => ctx.targetY(d.i)).strength(0.015 + 0.4 * ctx.order))
    .force("center", ctx.targetX ? forceX<SNode>((d) => ctx.targetX!(d.i)).strength(0.02 + 0.4 * ctx.order) : forceX<SNode>(0).strength(0.02))
    .force("cycles", cluster)
    .alphaDecay(0.028)
    .stop();
  return { sim, nodes };
}

const read = (nodes: SNode[]): Pos => {
  const x = new Float64Array(nodes.length), y = new Float64Array(nodes.length);
  nodes.forEach((d, k) => {
    x[k] = d.x!;
    y[k] = d.y!;
  });
  return { x, y };
};

/** Swap nearby nodes when it reduces crossings. Positions are swapped, so spacing is preserved. */
function untangle(pos: Pos, ctx: Ctx, budgetMs = 350) {
  const { x, y } = pos;
  const es = ctx.links;
  if (es.length < 2 || es.length > 4000) return;
  const inc: number[][] = Array.from({ length: ctx.n }, () => []);
  es.forEach((e, k) => {
    inc[e.a].push(k);
    inc[e.b].push(k);
  });
  const local = (i: number, j: number) => {
    const ks = new Set([...inc[i], ...inc[j]]);
    let c = 0;
    for (const k of ks) for (let m = 0; m < es.length; m++) if (m !== k && !(ks.has(m) && m < k) && crosses(x, y, es[k], es[m])) c++;
    return c;
  };
  const rowSlack = ctx.spacing * 1.6 * (1 - ctx.order) + 1;
  const t0 = performance.now();
  // candidate pairs: k nearest neighbours of nodes that have edges
  const pairs: [number, number][] = [];
  for (let i = 0; i < ctx.n; i++) {
    if (!inc[i].length || ctx.pins(i)) continue;
    const near: [number, number][] = [];
    for (let j = 0; j < ctx.n; j++) {
      if (j === i || ctx.pins(j) || Math.abs(y[i] - y[j]) > rowSlack) continue;
      near.push([Math.hypot(x[i] - x[j], y[i] - y[j]), j]);
    }
    near.sort((a, b) => a[0] - b[0]);
    for (const [, j] of near.slice(0, 6)) if (i < j || !inc[j].length) pairs.push([i, j]);
  }
  for (let pass = 0; pass < 4; pass++) {
    let improved = false;
    for (const [i, j] of pairs) {
      if (performance.now() - t0 > budgetMs) return;
      const before = local(i, j);
      if (before === 0) continue;
      [x[i], x[j]] = [x[j], x[i]];
      [y[i], y[j]] = [y[j], y[i]];
      if (local(i, j) < before) improved = true;
      else {
        [x[i], x[j]] = [x[j], x[i]];
        [y[i], y[j]] = [y[j], y[i]];
      }
    }
    if (!improved) return;
  }
}

function solve(ctx: Ctx, base: Layout): Pos {
  const starts: Pos[] = [{ x: Float64Array.from(base.x), y: Float64Array.from(base.y) }];
  if (ctx.links.length) {
    starts.push({ x: base.x.map((v) => -v), y: Float64Array.from(base.y) });
    const rnd = lcg(99);
    starts.push({ x: base.x.map((v) => v + (rnd() - 0.5) * ctx.spacing * 3), y: Float64Array.from(base.y) });
  }
  const canCount = ctx.links.length <= 1500 && ctx.n <= 800;
  let best: Pos | null = null;
  let bestC = Infinity;
  for (const st of canCount ? starts : starts.slice(0, 1)) {
    const { sim, nodes } = makeSim(ctx, st);
    sim.tick(Math.ceil(Math.log(sim.alphaMin()) / Math.log(1 - sim.alphaDecay())));
    const p = read(nodes);
    const c = canCount ? countCrossings(p.x, p.y, ctx.links) ?? 0 : 0;
    if (c < bestC) {
      bestC = c;
      best = p;
    }
  }
  untangle(best!, ctx);
  return best!;
}

// ------------------------------------------------------------------ hook
export type Physics = Pos & {
  running: boolean;
  cycles: number;
  dragStart: (i: number) => void;
  dragMove: (i: number, x: number, y: number) => void;
  dragEnd: (i: number, keepPinned: boolean) => void;
  unpinAll: () => void;
  reheat: () => void;
};

export function useForceLayout(opts: {
  enabled: boolean;
  runKey: string;
  n: number;
  edges: Edge[];
  base: Layout;
  pins: (i: number) => [number, number] | null;
  order: number;
  onSettled?: (p: Pos) => void;
}): Physics | null {
  const [shown, setShown] = useState<(Pos & { running: boolean }) | null>(null);
  const shownRef = useRef<Pos | null>(null);
  const ctxRef = useRef<Ctx | null>(null);
  const live = useRef<{ sim: Simulation<SNode, undefined>; nodes: SNode[] } | null>(null);
  const raf = useRef(0);
  const cycles = useRef(0);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const publish = (p: Pos, running: boolean) => {
    shownRef.current = p;
    setShown({ ...p, running });
  };

  /** Animate from what is on screen to `target`. */
  const tweenTo = (target: Pos, after?: () => void) => {
    cancelAnimationFrame(raf.current);
    const from = shownRef.current;
    if (!from || from.x.length !== target.x.length) {
      publish(target, false);
      after?.();
      return;
    }
    const t0 = performance.now(), dur = 550;
    let finished = false;
    // if animation frames are throttled (hidden pane), land on the target anyway
    const fallback = setTimeout(() => {
      if (finished) return;
      cancelAnimationFrame(raf.current);
      finished = true;
      publish(target, false);
      after?.();
    }, dur + 400);
    const step = () => {
      if (finished) return;
      const t = Math.min(1, (performance.now() - t0) / dur);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const x = new Float64Array(target.x.length), y = new Float64Array(target.y.length);
      for (let k = 0; k < x.length; k++) {
        x[k] = from.x[k] + (target.x[k] - from.x[k]) * e;
        y[k] = from.y[k] + (target.y[k] - from.y[k]) * e;
      }
      publish({ x, y }, t < 1);
      if (t < 1) raf.current = requestAnimationFrame(step);
      else {
        finished = true;
        clearTimeout(fallback);
        after?.();
      }
    };
    raf.current = requestAnimationFrame(step);
  };

  /** Settle the live simulation, then untangle and tween to the result. */
  const settleLive = () => {
    cancelAnimationFrame(raf.current);
    const step = () => {
      const l = live.current;
      if (!l) return;
      for (let k = 0; k < 3; k++) l.sim.tick();
      const p = read(l.nodes);
      if (l.sim.alpha() > l.sim.alphaMin() * 4 || dragging.current) {
        publish(p, true);
        raf.current = requestAnimationFrame(step);
        return;
      }
      if (ctxRef.current) untangle(p, ctxRef.current);
      l.nodes.forEach((d, k) => {
        d.x = p.x[k];
        d.y = p.y[k];
        d.vx = d.vy = 0;
      });
      tweenTo(p, () => optsRef.current.onSettled?.(p));
    };
    raf.current = requestAnimationFrame(step);
  };
  const dragging = useRef(false);

  // (re)solve when the graph or its settings change
  useEffect(() => {
    cancelAnimationFrame(raf.current);
    live.current?.sim.stop();
    live.current = null;
    if (!opts.enabled || opts.n === 0) {
      ctxRef.current = null;
      shownRef.current = null;
      setShown(null);
      return;
    }
    const { base, edges, n } = opts;
    const { comp, sizes } = components(n, edges);
    cycles.current = [...sizes.values()].filter((v) => v > 1).length;
    const rowSum = new Map<number, [number, number]>();
    for (let i = 0; i < n; i++) {
      const a = rowSum.get(comp[i]) ?? [0, 0];
      rowSum.set(comp[i], [a[0] + base.y[i], a[1] + 1]);
    }
    const ctx: Ctx = {
      n,
      edges,
      links: uniqueEdges(edges),
      spacing: base.spacing,
      comp,
      sizes,
      pins: (i) => optsRef.current.pins(i),
      order: opts.order,
      targetX: base.mode !== "value" ? (i) => base.x[i] : undefined,
      targetY: (i) => (sizes.get(comp[i])! > 1 ? rowSum.get(comp[i])![0] / rowSum.get(comp[i])![1] : base.y[i]),
    };
    ctxRef.current = ctx;
    if (!shownRef.current || shownRef.current.x.length !== n) shownRef.current = { x: Float64Array.from(base.x), y: Float64Array.from(base.y) };
    const target = solve(ctx, base);
    live.current = makeSim(ctx, target);
    live.current.sim.alpha(0);
    tweenTo(target, () => optsRef.current.onSettled?.(target));
    return () => {
      cancelAnimationFrame(raf.current);
      live.current?.sim.stop();
    };
  }, [opts.runKey, opts.enabled, opts.order]);

  if (!opts.enabled || !shown || shown.x.length !== opts.n) return null;
  return {
    ...shown,
    cycles: cycles.current,
    dragStart: (i) => {
      const l = live.current;
      if (!l) return;
      const cur = shownRef.current!;
      l.nodes.forEach((d, k) => {
        d.x = cur.x[k];
        d.y = cur.y[k];
      });
      dragging.current = true;
      l.nodes[i].fx = l.nodes[i].x;
      l.nodes[i].fy = l.nodes[i].y;
      l.sim.alphaTarget(0.2).alpha(0.3);
      settleLive();
    },
    dragMove: (i, x, y) => {
      const d = live.current?.nodes[i];
      if (d) {
        d.fx = x;
        d.fy = y;
      }
    },
    dragEnd: (i, keepPinned) => {
      const l = live.current;
      dragging.current = false;
      if (!l) return;
      if (!keepPinned) l.nodes[i].fx = l.nodes[i].fy = undefined;
      l.sim.alphaTarget(0);
      settleLive();
    },
    unpinAll: () => {
      const l = live.current;
      if (!l) return;
      for (const d of l.nodes) d.fx = d.fy = undefined;
      l.sim.alpha(0.6);
      settleLive();
    },
    reheat: () => {
      const l = live.current;
      if (!l) return;
      l.sim.alpha(0.9);
      settleLive();
    },
  };
}
