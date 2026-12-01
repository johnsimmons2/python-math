import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { requestValues, useValuesVersion, values } from "../../api/live";
import { useSetting, useSettings } from "../../api/settings";
import { isBig, shortText, toBigInt, type Wire } from "../../api/wire";
import { explain, show, toVal, type Compiled, type Obj } from "../../formula/expr";
import { useTab } from "../../panels/tabContext";
import { displayOf, useTabProps } from "../../api/props";
import type { ViewProps } from "..";
import type { Row } from "../rules";
import { compileRule, computeEdges, type EdgeResult, type EdgeRule } from "./edges";
import { EdgeRulesEditor } from "./EdgeRulesEditor";
import { layoutGraph, type LayoutMode } from "./layout";
import { countCrossings, useForceLayout } from "./physics";
import { publishSnapshot, setHighlight, useGraphHighlight } from "./graphStore";
import { openInnerPanel } from "../../workspace";

export type GraphSettings = {
  maxNodes: number;
  descending: boolean;
  rowWidth: number;
  rules: EdgeRule[];
  pins: Record<string, [number, number]>; // nodes the user dragged: object id -> world position
  layout: LayoutMode; // base layout (auto picks path / flow / value)
  physics: boolean; // live force layout
  order: number; // 0 = free physics, 1 = strict value-ordered rows
};
const DEFAULTS: GraphSettings = { maxNodes: 150, descending: false, rowWidth: 0, rules: [], pins: {}, layout: "auto", physics: true, order: 0.5 };
const NODE_LIMITS = [50, 150, 300, 600, 1000, 2000];
const ROW_WIDTHS = [0, 1, 2, 5, 10, 20, 50];

/** Order wire integers by value (huge summarized ones by sign, digit count, leading digits). */
function compareWire(a: Wire, b: Wire): number {
  const x = toBigInt(a), y = toBigInt(b);
  if (x !== null && y !== null) return x < y ? -1 : x > y ? 1 : 0;
  const key = (w: Wire): [number, number, string] => {
    const bi = toBigInt(w);
    if (bi !== null) return [bi < 0n ? -1 : 1, bi.toString().replace("-", "").length, bi.toString().replace("-", "")];
    if (isBig(w)) return [w.$big.neg ? -1 : 1, w.$big.digits, w.$big.head];
    return [1, 0, ""];
  };
  const [sa, da, ha] = key(a), [sb, db, hb] = key(b);
  if (sa !== sb) return sa - sb;
  const mag = da !== db ? da - db : ha < hb ? -1 : ha > hb ? 1 : 0;
  return sa * mag;
}

type View = { s: number; a: number; tx: number; ty: number };

export function GraphView({ cls, rows, selectedId, onSelect }: ViewProps) {
  const { tabId, params, update } = useTab();
  const settings: GraphSettings = { ...DEFAULTS, maxNodes: useSetting("display.graph_node_limit", DEFAULTS.maxNodes), ...(params.graph ?? {}) };
  const setSettings = (patch: Partial<GraphSettings>) => update({ graph: { ...settings, ...patch } });
  const tabProps = useTabProps(cls, tabId);
  // connection formulas use the names you see (A.mod4); map them to value keys: the internal name
  // of a tab formula, or the default instance of a parameterized property
  const refOf = useMemo(() => new Map(tabProps.filter((m) => !m.instance).map((m) => [displayOf(m), m.ref])), [tabProps]);
  const paramsOf = useMemo(() => new Map(tabProps.filter((m) => !m.instance).map((m) => [displayOf(m), m.params])), [tabProps]);
  const keyOf = (p: string) => refOf.get(p) ?? p;
  const epoch = useSettings((s) => s.epoch);
  const known = useMemo(() => new Set(refOf.keys()), [refOf]);
  useValuesVersion();
  const uid = useId().replace(/:/g, "");

  // ---------------------------------------------------------------- nodes (a bounded subset, in value order)
  const nodes: Row[] = useMemo(() => {
    const subset = rows.slice(0, settings.maxNodes);
    return [...subset].sort((p, q) => compareWire(p.item.v, q.item.v));
  }, [rows, settings.maxNodes]);
  const idsKey = nodes.map((r) => r.item.id).join(",");

  // ---------------------------------------------------------------- rules
  const compiled = useMemo(() => {
    const ok: { rule: EdgeRule; compiled: Compiled }[] = [];
    const errors: Record<string, string> = {};
    for (const r of settings.rules) {
      if (!r.enabled) continue;
      const c = compileRule(r, known, paramsOf);
      if (c instanceof Error) errors[r.id] = c.message;
      else ok.push({ rule: r, compiled: c });
    }
    return { ok, errors };
  }, [JSON.stringify(settings.rules), known, paramsOf]);
  const [loadError, setLoadError] = useState<string | null>(null); // e.g. a parameter the server rejects
  const needed = useMemo(() => [...new Set(compiled.ok.flatMap((c) => [...c.compiled.props]))].sort(), [compiled]);

  useEffect(() => {
    if (!needed.length || !nodes.length) return;
    const ids = nodes.map((r) => r.item.id);
    setLoadError(null);
    requestValues(cls, ids, needed.map(keyOf), { pool: ids.length > 200 ? "batch" : "interactive", owner: tabId }).catch((e) =>
      setLoadError(e.message),
    );
  }, [needed.map(keyOf).join(), idsKey, epoch]);

  let missing = 0;
  for (const r of nodes) {
    const rec = values.get(cls, r.item.id);
    for (const p of needed) if (rec?.[keyOf(p)] === undefined) missing++;
  }
  const ready = missing === 0;

  // ---------------------------------------------------------------- edges (time-sliced, cancellable, debounced)
  const [result, setResult] = useState<{ key: string; ids: string; res: EdgeResult; objs: Obj[]; rules: { rule: EdgeRule; compiled: Compiled }[] } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const runKey = JSON.stringify([idsKey, needed.map(keyOf), epoch, compiled.ok.map((c) => [c.rule.formula, c.rule.direction, c.rule.perNode])]);
  const runId = useRef(0);
  useEffect(() => {
    if (!ready) return;
    const my = ++runId.current;
    if (!compiled.ok.length) {
      setResult({ key: runKey, ids: idsKey, res: { edges: [], counts: [], truncated: [] }, objs: [], rules: [] });
      setProgress(null);
      return;
    }
    const timer = setTimeout(async () => {
      const objs: Obj[] = nodes.map((r) => {
        const rec = values.get(cls, r.item.id) ?? {};
        const props: Record<string, ReturnType<typeof toVal>> = {};
        for (const p of needed) props[p] = toVal(rec[keyOf(p)]);
        return { v: toVal(r.item.v), index: r.index, props };
      });
      setProgress(0);
      const res = await computeEdges(objs, compiled.ok, (f) => runId.current === my && setProgress(f), () => runId.current !== my);
      if (res && runId.current === my) {
        setResult({ key: runKey, ids: idsKey, res, objs, rules: compiled.ok });
        setProgress(null);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [runKey, ready]);

  const res = result?.res ?? { edges: [], counts: [], truncated: [] };
  // while recomputing, keep showing the previous edges, but only if they refer to the same nodes
  const edges = useMemo(() => (result && result.ids === idsKey ? result.res.edges : []), [result, idsKey]);
  const counts: Record<string, number> = {};
  const truncated: Record<string, boolean> = {};
  compiled.ok.forEach((c, i) => {
    if (res.counts[i] !== undefined) counts[c.rule.id] = res.counts[i];
    if (res.truncated[i]) truncated[c.rule.id] = true;
  });

  // share nodes + connections with the "Graph info" sub-tab
  useEffect(() => {
    if (!result || result.ids !== idsKey) return;
    publishSnapshot(tabId, {
      cls,
      items: nodes.map((r) => r.item),
      labels: nodes.map((r) => shortText(r.item.v, 10)),
      edges: result.res.edges,
      objs: result.objs.length ? result.objs : nodes.map((r) => ({ v: toVal(r.item.v), index: r.index, props: {} })),
      rules: result.rules,
    });
  }, [result, idsKey]);
  useEffect(() => () => publishSnapshot(tabId, null), [tabId]);
  const ghl = useGraphHighlight(tabId);
  const active = ghl.hover ?? ghl.pinned;
  const hlNodes = useMemo(() => (active ? new Set(active.nodes) : null), [active]);
  const hlEdges = useMemo(() => (active?.edges ? new Set(active.edges) : null), [active]);

  // ---------------------------------------------------------------- layout
  const labels = useMemo(() => nodes.map((r) => shortText(r.item.v, 10)), [nodes]);
  const labelChars = Math.min(12, Math.max(1, ...labels.map((l) => l.length)));
  const layout = useMemo(
    () => layoutGraph(nodes.length, edges, { rowWidth: settings.rowWidth, descending: settings.descending, labelChars, mode: settings.layout }),
    [nodes.length, edges, settings.rowWidth, settings.descending, labelChars, settings.layout],
  );

  const [dragPos, setDragPos] = useState<{ i: number; x: number; y: number } | null>(null);
  const pins = settings.pins ?? {};

  // live physics (default) or the static layered layout
  const userView = useRef(false); // set once the user pans / zooms / rotates; stops auto-fit
  const fitRef = useRef<(p?: { x: Float64Array; y: Float64Array }) => void>(() => {});
  const physicsKey = JSON.stringify([idsKey, result?.key ?? "", edges.length, settings.descending, settings.rowWidth, labelChars, settings.layout]);
  useEffect(() => {
    userView.current = false;
  }, [physicsKey]);
  const physics = useForceLayout({
    enabled: settings.physics !== false,
    runKey: physicsKey,
    n: nodes.length,
    edges,
    base: layout,
    pins: (i) => pins[nodes[i]?.item.id] ?? null,
    order: settings.order ?? 0.5,
    onSettled: (p) => {
      if (!userView.current) fitRef.current(p);
    },
  });

  const wx = new Float64Array(nodes.length), wy = new Float64Array(nodes.length);
  if (physics) {
    wx.set(physics.x);
    wy.set(physics.y);
  } else {
    nodes.forEach((r, i) => {
      const pin = pins[r.item.id];
      wx[i] = pin ? pin[0] : layout.x[i];
      wy[i] = pin ? pin[1] : layout.y[i];
    });
    if (dragPos && dragPos.i < nodes.length) {
      wx[dragPos.i] = dragPos.x;
      wy[dragPos.i] = dragPos.y;
    }
  }
  const crossings = useMemo(
    () => (physics && physics.running ? null : countCrossings(wx, wy, edges)),
    [physics?.running, physics?.x, edges, layout, JSON.stringify(pins)],
  );

  /** Move node i to (x, y), then push it out of any other node so nothing overlaps. */
  const settle = (i: number, x: number, y: number): [number, number] => {
    const min = layout.spacing;
    for (let it = 0; it < 60; it++) {
      let hit = -1, best = Infinity;
      for (let j = 0; j < nodes.length; j++) {
        if (j === i) continue;
        const d = Math.hypot(x - wx[j], y - wy[j]);
        if (d < min && d < best) {
          best = d;
          hit = j;
        }
      }
      if (hit < 0) break;
      let dx = x - wx[hit], dy = y - wy[hit];
      const d = Math.hypot(dx, dy);
      if (d < 1e-6) {
        dx = 1;
        dy = 0;
      }
      const k = (min + 0.5) / Math.max(d, 1e-6);
      x = wx[hit] + dx * (d < 1e-6 ? min + 0.5 : k);
      y = wy[hit] + dy * (d < 1e-6 ? 0 : k);
    }
    return [x, y];
  };

  // ---------------------------------------------------------------- view transform (rotate / pan / zoom)
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver((e) => setSize({ w: e[0].contentRect.width, h: e[0].contentRect.height }));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const [view, setView] = useState<View>({ s: 1, a: 0, tx: 400, ty: 40 });
  const viewRef = useRef(view);
  viewRef.current = view;

  const fit = useCallback((pos?: { x: Float64Array; y: Float64Array }) => {
    const n = nodes.length;
    if (!n) return;
    const px = pos && pos.x.length === n ? pos.x : wx, py = pos && pos.y.length === n ? pos.y : wy;
    const { a } = viewRef.current;
    const c = Math.cos(a), sn = Math.sin(a);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const rx = c * px[i] - sn * py[i];
      const ry = sn * px[i] + c * py[i];
      x0 = Math.min(x0, rx); x1 = Math.max(x1, rx); y0 = Math.min(y0, ry); y1 = Math.max(y1, ry);
    }
    const pad = layout.spacing;
    const s = Math.max(0.02, Math.min(2, Math.min(size.w / (x1 - x0 + 2 * pad), size.h / (y1 - y0 + 2 * pad))));
    setView({ s, a, tx: size.w / 2 - ((x0 + x1) / 2) * s, ty: size.h / 2 - ((y0 + y1) / 2) * s });
  }, [layout, size.w, size.h, nodes.length, JSON.stringify(pins)]);
  fitRef.current = fit;
  const measured = size.w !== 800 || size.h !== 500; // flips once the canvas has been measured
  useEffect(() => {
    if (!physics) fit(); // physics fits itself once its solved layout is in place
  }, [layout, measured]); // refit on a new layout only; resizing or moving nodes keeps the camera

  const toWorld = (X: number, Y: number, v: View) => {
    const dx = (X - v.tx) / v.s, dy = (Y - v.ty) / v.s;
    const c = Math.cos(v.a), s = Math.sin(v.a);
    return [c * dx + s * dy, -s * dx + c * dy];
  };
  const anchor = (v: View, X: number, Y: number, next: Partial<View>): View => {
    const [wx, wy] = toWorld(X, Y, v);
    const n = { ...v, ...next };
    const c = Math.cos(n.a), s = Math.sin(n.a);
    return { ...n, tx: X - (c * wx - s * wy) * n.s, ty: Y - (s * wx + c * wy) * n.s };
  };
  const rotateBy = (da: number) => {
    userView.current = true;
    setView((v) => anchor(v, size.w / 2, size.h / 2, { a: v.a + da }));
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      userView.current = true;
      const r = el.getBoundingClientRect();
      const X = e.clientX - r.left, Y = e.clientY - r.top;
      if (e.altKey) setView((v) => anchor(v, X, Y, { a: v.a + e.deltaY * 0.003 }));
      else setView((v) => anchor(v, X, Y, { s: Math.max(0.01, Math.min(8, v.s * Math.exp(-e.deltaY * 0.0015))) }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [size.w, size.h]);

  const drag = useRef<{ x: number; y: number; v: View; rotate: boolean; moved: boolean } | null>(null);
  const nodeDrag = useRef<{ i: number; id: string; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, v: view, rotate: e.shiftKey || e.button === 2, moved: false };
  };
  const onNodePointerDown = (e: React.PointerEvent, i: number, id: string) => {
    if (e.button !== 0 || e.shiftKey) return; // shift/right drag still rotates the view
    e.stopPropagation();
    nodeDrag.current = { i, id, x: e.clientX, y: e.clientY, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const nd = nodeDrag.current;
    if (nd) {
      if (!nd.moved && Math.hypot(e.clientX - nd.x, e.clientY - nd.y) > 3) {
        nd.moved = true;
        setHoverEdge(null);
        physics?.dragStart(nd.i);
        try {
          box.current?.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
      }
      if (nd.moved) {
        const r = box.current!.getBoundingClientRect();
        const [x, y] = toWorld(e.clientX - r.left, e.clientY - r.top, view);
        if (physics) physics.dragMove(nd.i, x, y);
        else setDragPos({ i: nd.i, x, y });
      }
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) > 3) {
      d.moved = true;
      userView.current = true;
      try {
        box.current?.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    if (!d.moved) return;
    if (d.rotate) setView(anchor(d.v, size.w / 2, size.h / 2, { a: d.v.a + dx * 0.008 }));
    else setView({ ...d.v, tx: d.v.tx + dx, ty: d.v.ty + dy });
  };
  const onPointerUp = () => {
    const nd = nodeDrag.current;
    if (nd) {
      nodeDrag.current = null;
      if (nd.moved && physics) {
        suppressClick.current = true;
        physics.dragEnd(nd.i, true); // stays pinned where it was dropped; others keep settling
        setSettings({ pins: { ...pins, [nd.id]: [wx[nd.i], wy[nd.i]] } });
      } else if (nd.moved && dragPos) {
        suppressClick.current = true;
        const [x, y] = settle(nd.i, dragPos.x, dragPos.y);
        setDragPos(null);
        setSettings({ pins: { ...pins, [nd.id]: [x, y] } });
      }
      return;
    }
    suppressClick.current = !!drag.current?.moved;
    drag.current = null;
  };

  // ---------------------------------------------------------------- render
  const [hover, setHover] = useState<number | null>(null);
  const [hoverEdge, setHoverEdge] = useState<{ k: number; x: number; y: number } | null>(null);
  const edgeAt = (e: React.PointerEvent, k: number) => {
    if (nodeDrag.current?.moved || drag.current?.moved) return;
    const r = box.current!.getBoundingClientRect();
    setHoverEdge({ k, x: e.clientX - r.left, y: e.clientY - r.top });
  };
  const [popover, setPopover] = useState(false);
  const { s, a, tx, ty } = view;
  const c = Math.cos(a), sn = Math.sin(a);
  const n = nodes.length;
  const sx = new Float64Array(n), sy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    sx[i] = (c * wx[i] - sn * wy[i]) * s + tx;
    sy[i] = (sn * wx[i] + c * wy[i]) * s + ty;
  }
  const w = layout.boxW * s, h = layout.boxH * s;
  const margin = Math.max(w, h);
  const onScreen = (i: number) => sx[i] > -margin && sx[i] < size.w + margin && sy[i] > -margin && sy[i] < size.h + margin;
  const tiny = w < 14;
  const font = Math.min(14, 12 * s);

  const neighbours = useMemo(() => {
    if (hover === null) return null;
    const set = new Set<number>([hover]);
    for (const e of edges) if (e.a === hover || e.b === hover) set.add(e.a === hover ? e.b : e.a);
    return set;
  }, [hover, edges]);

  const ruleColors = compiled.ok.map((c) => c.rule.color);
  const explained = useMemo(
    () => (hoverEdge ? explainEdge(edges[hoverEdge.k], result) : null),
    [hoverEdge?.k, edges, result],
  );
  const pairCount = new Map<string, number>();
  const edgeEls = [];
  for (let k = 0; k < edges.length && edgeEls.length < 8000; k++) {
    const e = edges[k];
    if (!onScreen(e.a) && !onScreen(e.b)) continue;
    let x1 = sx[e.a], y1 = sy[e.a], x2 = sx[e.b], y2 = sy[e.b];
    const pk = e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`;
    const nth = pairCount.get(pk) ?? 0;
    pairCount.set(pk, nth + 1);
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    // clip to the node boxes (+ arrow room)
    const clip = (ddx: number, ddy: number) => Math.min((w / 2 + 3) / Math.max(1e-9, Math.abs(ddx)), (h / 2 + 3) / Math.max(1e-9, Math.abs(ddy)));
    const t = tiny ? Math.min(0.45, 4 / len) : Math.min(0.45, clip(dx, dy));
    x1 += dx * t; y1 += dy * t; x2 -= dx * t; y2 -= dy * t;
    const off = nth * 10; // separate parallel edges with a curve
    const mx = (x1 + x2) / 2 - (dy / len) * off, my = (y1 + y2) / 2 + (dx / len) * off;
    const dim = neighbours && !(neighbours.has(e.a) && neighbours.has(e.b) && (e.a === hover || e.b === hover));
    const d = `M${x1.toFixed(1)},${y1.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
    edgeEls.push(
      <g key={k}>
        <path
          d={d}
          stroke={ruleColors[e.rule]}
          className={`edge ${dim || (active && !hlEdges?.has(k)) ? "dim-edge" : ""} ${hoverEdge?.k === k || hlEdges?.has(k) ? "hot" : ""}`}
          markerEnd={e.dir !== "undirected" ? `url(#${uid}-a${e.rule})` : undefined}
          markerStart={e.dir === "bidirectional" ? `url(#${uid}-s${e.rule})` : undefined}
        />
        <path d={d} className="edge-hit" onPointerEnter={(ev) => edgeAt(ev, k)} onPointerMove={(ev) => edgeAt(ev, k)} onPointerLeave={() => setHoverEdge(null)} />
      </g>,
    );
  }

  return (
    <div className="graph-view">
      <div className="graph-controls" onClick={(e) => e.stopPropagation()}>
        <label className="inline">
          nodes
          <select value={settings.maxNodes} onChange={(e) => setSettings({ maxNodes: +e.target.value })}>
            {[...new Set([...NODE_LIMITS, settings.maxNodes])].sort((a, b) => a - b).map((k) => (
              <option key={k} value={k}>
                {k.toLocaleString()}
              </option>
            ))}
          </select>
          <span className="muted small">
            showing {n.toLocaleString()} of {rows.length.toLocaleString()} on this page
          </span>
        </label>
        <div className="seg small" title="value order">
          <button className={!settings.descending ? "on" : ""} onClick={() => setSettings({ descending: false })}>
            small ↓ large
          </button>
          <button className={settings.descending ? "on" : ""} onClick={() => setSettings({ descending: true })}>
            large ↓ small
          </button>
        </div>
        <label className="inline" title="nodes per row (auto picks a balanced width)">
          per row
          <select value={settings.rowWidth} onChange={(e) => setSettings({ rowWidth: +e.target.value })}>
            {ROW_WIDTHS.map((k) => (
              <option key={k} value={k}>
                {k === 0 ? "auto" : k}
              </option>
            ))}
          </select>
        </label>
        <div className="pop-anchor">
          <button className={settings.rules.some((r) => r.enabled) ? "active" : ""} onClick={() => setPopover(!popover)}>
            Connections{settings.rules.length ? ` (${settings.rules.filter((r) => r.enabled).length})` : ""} ▾
          </button>
          {popover && (
            <EdgeRulesEditor
              rules={settings.rules}
              onChange={(r) => setSettings({ rules: r })}
              onClose={() => setPopover(false)}
              errors={compiled.errors}
              counts={counts}
              truncated={truncated}
            />
          )}
        </div>
        <span className="muted small">
          {!ready && loadError
            ? `⚠ ${loadError}`
            : !ready
            ? `loading properties… ${missing.toLocaleString()} values to go`
            : progress !== null
              ? `computing connections ${Math.round(progress * 100)}%`
              : `${edges.length.toLocaleString()} connection${edges.length === 1 ? "" : "s"}`}
        </span>
        <label className="inline" title="base layout: follow arrows suits trees/flows, path snake suits chains like trajectories">
          layout
          <select value={settings.layout ?? "auto"} onChange={(e) => setSettings({ layout: e.target.value as LayoutMode })}>
            <option value="auto">auto ({layout.mode})</option>
            <option value="value">value rows</option>
            <option value="flow">follow arrows</option>
            <option value="path">path snake</option>
            <option value="circle">circle</option>
          </select>
        </label>
        <label className="inline" title="live force layout: connected nodes pull together, everything repels, nothing overlaps">
          <input type="checkbox" checked={settings.physics !== false} onChange={(e) => setSettings({ physics: e.target.checked })} />
          physics
        </label>
        {settings.physics !== false && (
          <label className="inline" title="how strongly nodes keep their value-ordered rows (0 = free, 1 = strict rows)">
            value order
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.order ?? 0.5}
              onChange={(e) => setSettings({ order: +e.target.value })}
            />
          </label>
        )}
        <button
          title="open a sub-tab with metadata about the connections (extremes, degrees, cycles, cliques, paths)"
          onClick={() => openInnerPanel(tabId, { id: `${tabId}:graphinfo`, component: "graphinfo", title: "Graph info" })}
        >
          Graph info ▸
        </button>
        {physics && (
          <button className="link" title="shake the layout and let it settle again" onClick={() => physics.reheat()}>
            re-settle
          </button>
        )}
        <span className="muted small">
          {physics?.running ? "settling…" : crossings !== null ? `${crossings.toLocaleString()} crossing${crossings === 1 ? "" : "s"}` : ""}
          {physics && physics.cycles > 0 ? ` · ${physics.cycles} cycle${physics.cycles === 1 ? "" : "s"}` : ""}
        </span>
        <span className="spacer" />
        <button className="icon" title="rotate left 15°" onClick={() => rotateBy(-Math.PI / 12)}>⟲</button>
        <button className="icon" title="rotate right 15°" onClick={() => rotateBy(Math.PI / 12)}>⟳</button>
        <button className="link" onClick={() => setView((v) => anchor(v, size.w / 2, size.h / 2, { a: 0 }))}>
          upright
        </button>
        <button className="link" onClick={() => fit()}>
          fit
        </button>
        {Object.keys(pins).length > 0 && (
          <button className="link" title="put dragged nodes back into the automatic layout" onClick={() => {
              physics?.unpinAll();
              setSettings({ pins: {} });
            }}>
            reset {Object.keys(pins).length} moved
          </button>
        )}
      </div>
      <div
        className="graph-canvas"
        ref={box}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => fit()}
        onContextMenu={(e) => e.preventDefault()}
        onClickCapture={(e) => {
          if (suppressClick.current) {
            e.stopPropagation();
            suppressClick.current = false;
          }
        }}
      >
        <svg width={size.w} height={size.h}>
          <defs>
            {ruleColors.map((col, i) => (
              <g key={i}>
                <marker id={`${uid}-a${i}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill={col} />
                </marker>
                <marker id={`${uid}-s${i}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill={col} />
                </marker>
              </g>
            ))}
          </defs>
          <g>{edgeEls}</g>
          {nodes.map((r, i) => {
            if (!onScreen(i)) return null;
            const st = r.deco.style;
            const sel = r.item.id === selectedId;
            const big = r.big ? 1.3 : 1;
            const role = explained ? (explained.a === i ? "A" : explained.b === i ? "B" : null) : null;
            const lit = !!hlNodes?.has(i);
            const faded = (neighbours && !neighbours.has(i)) || (explained && !role) || (!!hlNodes && !lit && !explained);
            const cls2 = `gnode ${lit ? "lit" : ""} ${role ? `role-${role.toLowerCase()}` : ""} ${dragPos?.i === i ? "dragging" : ""} ${pins[r.item.id] ? "pinned" : ""} ${sel ? "sel" : ""} ${r.deco.dim ? "dim" : ""} ${r.big ? "big" : ""} ${faded ? "faded" : ""}`;
            const fill = st.bg ? `color-mix(in srgb, ${st.bg} 45%, var(--panel-2))` : undefined;
            return (
              <g
                key={r.item.id + r.index}
                className={cls2}
                onClick={(e) => onSelect(r.item, e)}
                onPointerDown={(e) => onNodePointerDown(e, i, r.item.id)}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              >
                <title>{`#${r.index}: ${shortText(r.item.v, 60)}`}</title>
                {tiny ? (
                  <circle cx={sx[i]} cy={sy[i]} r={Math.max(2.5, (h / 2) * big)} style={{ fill: st.bg ?? undefined, stroke: st.border ?? undefined }} />
                ) : (
                  <>
                    <rect
                      x={sx[i] - (w * big) / 2}
                      y={sy[i] - (h * big) / 2}
                      width={w * big}
                      height={h * big}
                      rx={5 * s}
                      style={{ fill, stroke: st.border ?? undefined, strokeWidth: st.border ? 2 : undefined }}
                    />
                    {font >= 5 && role && (
                      <text x={sx[i]} y={sy[i] + h * 0.27 * big} textAnchor="middle" dominantBaseline="central" className="role-tag" style={{ fontSize: Math.max(5, font * 0.72) }}>
                        ({role})
                      </text>
                    )}
                    {font >= 5 && (
                      <text
                        x={sx[i]}
                        y={role ? sy[i] - h * 0.17 * big : sy[i]}
                        textAnchor="middle"
                        dominantBaseline="central"
                        style={{
                          fontSize: font * big,
                          fill: role ? undefined : (st.text ?? undefined),
                          fontWeight: st.bold || r.big ? 700 : undefined,
                          textDecoration: st.underline ? "underline" : undefined,
                          textDecorationColor: st.underline ?? undefined,
                        }}
                      >
                        {labels[i]}
                      </text>
                    )}
                  </>
                )}
              </g>
            );
          })}
        </svg>
        {ghl.pinned && (
          <div className="hl-banner">
            highlighting <b>{ghl.pinned.label}</b>
            <button className="link" onClick={() => setHighlight(tabId, "pinned", null)}>
              clear
            </button>
          </div>
        )}
        {hoverEdge && explained && <EdgeExplain hover={hoverEdge} ex={explained} labels={labels} size={size} />}
        <div className="graph-hint muted small">
          drag background: pan · drag a node: move it · wheel: zoom · shift+drag, right-drag or alt+wheel: rotate · double-click: fit ·
          hover a connection: why it exists · click a node: inspect
        </div>
      </div>
    </div>
  );
}

type Explained = {
  a: number;
  b: number;
  swapped: boolean;
  rule: EdgeRule;
  objs: Obj[];
  ex: ReturnType<typeof explain>;
};

/** Evaluate the rule for this edge with tracing; for non-directed rules try both orientations. */
function explainEdge(
  edge: import("./edges").Edge | undefined,
  result: { objs: Obj[]; rules: { rule: EdgeRule; compiled: Compiled }[] } | null,
): Explained | null {
  if (!edge || !result || !result.objs[edge.a] || !result.rules[edge.rule]) return null;
  const { rule, compiled } = result.rules[edge.rule];
  let a = edge.a, b = edge.b;
  let ex = explain(compiled, { A: result.objs[a], B: result.objs[b] });
  let swapped = false;
  if (ex.value !== true && rule.direction !== "directed") {
    [a, b] = [b, a];
    ex = explain(compiled, { A: result.objs[a], B: result.objs[b] });
    swapped = true;
  }
  return { a, b, swapped, rule, objs: result.objs, ex };
}

/** Color the standalone names A (red) and B (green) inside a formula fragment. */
function AB({ text }: { text: string }) {
  const parts = text.split(/\b([AB])\b/);
  return (
    <code>
      {parts.map((t, i) => (t === "A" ? <span key={i} className="ab-a">A</span> : t === "B" ? <span key={i} className="ab-b">B</span> : t))}
    </code>
  );
}

/** Tooltip explaining why a connection exists: the objects, property values and evaluated steps. */
function EdgeExplain({ hover, ex: e, labels, size }: { hover: { x: number; y: number }; ex: Explained; labels: string[]; size: { w: number; h: number } }) {
  const { rule, ex, a, b, swapped, objs } = e;
  const seen = new Set<string>();
  const props = ex.steps.filter((st) => st.kind === "prop" && !seen.has(st.text) && seen.add(st.text));
  const steps = ex.steps.filter((st) => st.kind !== "prop");
  const left = Math.min(hover.x + 14, size.w - 330);
  const top = Math.min(hover.y + 14, size.h - 40 - 20 * (props.length + steps.length + 3));
  const dirText = rule.direction === "directed" ? "A → B" : rule.direction === "bidirectional" ? "A ↔ B" : "A — B";
  return (
    <div className="edge-tip" style={{ left: Math.max(4, left), top: Math.max(4, top) }}>
      <div className="tip-head">
        <span className="swatch-dot" style={{ background: rule.color }} /> <b>{rule.name}</b> <span className="muted"><AB text={dirText} /></span>
      </div>
      <div className="tip-formula"><AB text={rule.formula} /></div>
      <div className="tip-row">
        <span className="ab-a">A</span> = <b className="ab-a">{labels[a]}</b> (#{objs[a].index}), <span className="ab-b">B</span> = <b className="ab-b">{labels[b]}</b> (#{objs[b].index})
        {swapped && <span className="muted small"> (holds with A and B swapped)</span>}
      </div>
      {props.map((st) => (
        <div key={st.text} className="tip-row">
          <AB text={st.text} /> = <b className={st.text.startsWith("A") ? "ab-a" : st.text.startsWith("B") ? "ab-b" : ""}>{show(st.value)}</b>
        </div>
      ))}
      {steps.map((st, i) => (
        <div key={i} className="tip-row">
          <AB text={st.text} />
          {st.detail ? <> : {st.detail}</> : <> = <b>{show(st.value)}</b></>}
        </div>
      ))}
      <div className="tip-row">
        result: <b className={ex.value === true ? "bool true" : "bool false"}>{show(ex.value)}</b>
      </div>
    </div>
  );
}
