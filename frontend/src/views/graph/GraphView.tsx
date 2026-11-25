import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { requestValues, useApp, useValuesVersion, values } from "../../api/live";
import { isBig, shortText, toBigInt, type Wire } from "../../api/wire";
import { toVal, type Compiled, type Obj } from "../../formula/expr";
import { useTab } from "../../panels/tabContext";
import type { ViewProps } from "..";
import type { Row } from "../rules";
import { compileRule, computeEdges, type EdgeResult, type EdgeRule } from "./edges";
import { EdgeRulesEditor } from "./EdgeRulesEditor";
import { layoutGraph } from "./layout";

export type GraphSettings = { maxNodes: number; descending: boolean; rowWidth: number; rules: EdgeRule[] };
const DEFAULTS: GraphSettings = { maxNodes: 150, descending: false, rowWidth: 0, rules: [] };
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
  const settings: GraphSettings = { ...DEFAULTS, ...(params.graph ?? {}) };
  const setSettings = (patch: Partial<GraphSettings>) => update({ graph: { ...settings, ...patch } });
  const meta = useApp((s) => s.meta);
  const known = useMemo(() => new Set((meta?.props[cls] ?? []).map((m) => m.name)), [meta, cls]);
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
      const c = compileRule(r, known);
      if (c instanceof Error) errors[r.id] = c.message;
      else ok.push({ rule: r, compiled: c });
    }
    return { ok, errors };
  }, [JSON.stringify(settings.rules), known]);
  const needed = useMemo(() => [...new Set(compiled.ok.flatMap((c) => [...c.compiled.props]))].sort(), [compiled]);

  useEffect(() => {
    if (!needed.length || !nodes.length) return;
    const ids = nodes.map((r) => r.item.id);
    requestValues(cls, ids, needed, { pool: ids.length > 200 ? "batch" : "interactive", owner: tabId }).catch(() => {});
  }, [needed.join(), idsKey]);

  let missing = 0;
  for (const r of nodes) {
    const rec = values.get(cls, r.item.id);
    for (const p of needed) if (rec?.[p] === undefined) missing++;
  }
  const ready = missing === 0;

  // ---------------------------------------------------------------- edges (time-sliced, cancellable, debounced)
  const [result, setResult] = useState<{ key: string; ids: string; res: EdgeResult } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const runKey = JSON.stringify([idsKey, compiled.ok.map((c) => [c.rule.formula, c.rule.direction, c.rule.perNode])]);
  const runId = useRef(0);
  useEffect(() => {
    if (!ready) return;
    const my = ++runId.current;
    if (!compiled.ok.length) {
      setResult({ key: runKey, ids: idsKey, res: { edges: [], counts: [], truncated: [] } });
      setProgress(null);
      return;
    }
    const timer = setTimeout(async () => {
      const objs: Obj[] = nodes.map((r) => {
        const rec = values.get(cls, r.item.id) ?? {};
        const props: Record<string, ReturnType<typeof toVal>> = {};
        for (const p of needed) props[p] = toVal(rec[p]);
        return { v: toVal(r.item.v), index: r.index, props };
      });
      setProgress(0);
      const res = await computeEdges(objs, compiled.ok, (f) => runId.current === my && setProgress(f), () => runId.current !== my);
      if (res && runId.current === my) {
        setResult({ key: runKey, ids: idsKey, res });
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

  // ---------------------------------------------------------------- layout
  const labels = useMemo(() => nodes.map((r) => shortText(r.item.v, 10)), [nodes]);
  const labelChars = Math.min(12, Math.max(1, ...labels.map((l) => l.length)));
  const layout = useMemo(
    () => layoutGraph(nodes.length, edges, { rowWidth: settings.rowWidth, descending: settings.descending, labelChars }),
    [nodes.length, edges, settings.rowWidth, settings.descending, labelChars],
  );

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

  const fit = useCallback(() => {
    const n = nodes.length;
    if (!n) return;
    const { a } = viewRef.current;
    const c = Math.cos(a), sn = Math.sin(a);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const rx = c * layout.x[i] - sn * layout.y[i];
      const ry = sn * layout.x[i] + c * layout.y[i];
      x0 = Math.min(x0, rx); x1 = Math.max(x1, rx); y0 = Math.min(y0, ry); y1 = Math.max(y1, ry);
    }
    const pad = layout.spacing;
    const s = Math.max(0.02, Math.min(2, Math.min(size.w / (x1 - x0 + 2 * pad), size.h / (y1 - y0 + 2 * pad))));
    setView({ s, a, tx: size.w / 2 - ((x0 + x1) / 2) * s, ty: size.h / 2 - ((y0 + y1) / 2) * s });
  }, [layout, size.w, size.h, nodes.length]);
  useEffect(fit, [layout, Math.round(size.w / 20), Math.round(size.h / 20)]); // refit on new layout or resize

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
  const rotateBy = (da: number) => setView((v) => anchor(v, size.w / 2, size.h / 2, { a: v.a + da }));

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const X = e.clientX - r.left, Y = e.clientY - r.top;
      if (e.altKey) setView((v) => anchor(v, X, Y, { a: v.a + e.deltaY * 0.003 }));
      else setView((v) => anchor(v, X, Y, { s: Math.max(0.01, Math.min(8, v.s * Math.exp(-e.deltaY * 0.0015))) }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [size.w, size.h]);

  const drag = useRef<{ x: number; y: number; v: View; rotate: boolean; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, v: view, rotate: e.shiftKey || e.button === 2, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) > 3) {
      d.moved = true;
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
    suppressClick.current = !!drag.current?.moved;
    drag.current = null;
  };

  // ---------------------------------------------------------------- render
  const [hover, setHover] = useState<number | null>(null);
  const [popover, setPopover] = useState(false);
  const { s, a, tx, ty } = view;
  const c = Math.cos(a), sn = Math.sin(a);
  const n = nodes.length;
  const sx = new Float64Array(n), sy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    sx[i] = (c * layout.x[i] - sn * layout.y[i]) * s + tx;
    sy[i] = (sn * layout.x[i] + c * layout.y[i]) * s + ty;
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
    edgeEls.push(
      <path
        key={k}
        d={`M${x1.toFixed(1)},${y1.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`}
        stroke={ruleColors[e.rule]}
        className={`edge ${dim ? "dim-edge" : ""}`}
        markerEnd={e.dir !== "undirected" ? `url(#${uid}-a${e.rule})` : undefined}
        markerStart={e.dir === "bidirectional" ? `url(#${uid}-s${e.rule})` : undefined}
      />,
    );
  }

  return (
    <div className="graph-view">
      <div className="graph-controls" onClick={(e) => e.stopPropagation()}>
        <label className="inline">
          nodes
          <select value={settings.maxNodes} onChange={(e) => setSettings({ maxNodes: +e.target.value })}>
            {NODE_LIMITS.map((k) => (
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
          {!ready
            ? `loading properties… ${missing.toLocaleString()} values to go`
            : progress !== null
              ? `computing connections ${Math.round(progress * 100)}%`
              : `${edges.length.toLocaleString()} connection${edges.length === 1 ? "" : "s"}`}
        </span>
        <span className="spacer" />
        <button className="icon" title="rotate left 15°" onClick={() => rotateBy(-Math.PI / 12)}>⟲</button>
        <button className="icon" title="rotate right 15°" onClick={() => rotateBy(Math.PI / 12)}>⟳</button>
        <button className="link" onClick={() => setView((v) => anchor(v, size.w / 2, size.h / 2, { a: 0 }))}>
          upright
        </button>
        <button className="link" onClick={fit}>
          fit
        </button>
      </div>
      <div
        className="graph-canvas"
        ref={box}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={fit}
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
            const faded = neighbours && !neighbours.has(i);
            const cls2 = `gnode ${sel ? "sel" : ""} ${r.deco.dim ? "dim" : ""} ${r.big ? "big" : ""} ${faded ? "faded" : ""}`;
            const fill = st.bg ? `color-mix(in srgb, ${st.bg} 45%, var(--panel-2))` : undefined;
            return (
              <g
                key={r.item.id + r.index}
                className={cls2}
                onClick={(e) => onSelect(r.item, e)}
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
                    {font >= 5 && (
                      <text
                        x={sx[i]}
                        y={sy[i]}
                        textAnchor="middle"
                        dominantBaseline="central"
                        style={{
                          fontSize: font * big,
                          fill: st.text ?? undefined,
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
        <div className="graph-hint muted small">
          drag: pan · wheel: zoom · shift+drag, right-drag or alt+wheel: rotate · double-click: fit · click a node to inspect
        </div>
      </div>
    </div>
  );
}
