// The upper view of a matrix-lab tab: objects on a pannable, zoomable plane. Zoomed in, every
// object shows its entries; zoomed out it becomes a coloured rectangle sized by its shape. Wires
// are dragged from an object's output (right edge) to an operator's input (left edge); a wire the
// operator cannot take turns red and is refused on release.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as N from "./num";
import { bestPort, checkWire, connect, type LabNode, type LabState, type Result, type WireCheck } from "./graph";
import { OP_BY_KEY } from "./ops";
import {
  box,
  cellOf,
  CH,
  CW,
  FAN_LABEL,
  fanSlot,
  DETAIL_ZOOM,
  HEAD,
  hue,
  inPort,
  inputs,
  MAX_CELLS,
  outPort,
  sizeText,
  sliceOffset,
  type Box,
} from "./layout";

export const PALETTE_MIME = "application/x-numlab-matrix";

type Props = {
  state: LabState;
  results: Map<string, Result>;
  update: (patch: Partial<LabState>) => void;
  onDropItem: (data: string, x: number, y: number) => void;
  fitSignal: number;
};

type Drag =
  | { mode: "pan"; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { mode: "node"; id: string; sx: number; sy: number; nx: number; ny: number; moved: boolean }
  | { mode: "wire"; from: string; x: number; y: number; target: { to: string; port: number; check: WireCheck } | null };

const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
  return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
};

export function MatrixCanvas({ state, results, update, onDropItem, fitSignal }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const resultsRef = useRef(results);
  resultsRef.current = results;
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [flash, setFlash] = useState<{ text: string; x: number; y: number } | null>(null);
  const { view } = state;
  const detail = view.zoom >= DETAIL_ZOOM;

  const setDragBoth = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };

  const toWorld = useCallback((cx: number, cy: number) => {
    const r = ref.current!.getBoundingClientRect();
    const v = stateRef.current.view;
    return { x: (cx - r.left - v.x) / v.zoom, y: (cy - r.top - v.y) / v.zoom };
  }, []);

  // wheel zoom around the cursor; shift+wheel or a horizontal wheel pans
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = stateRef.current.view;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const d = e.shiftKey ? e.deltaY : e.deltaX;
        update({ view: { ...v, x: v.x - d } });
        return;
      }
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      const z = Math.min(4, Math.max(0.05, v.zoom * Math.exp(-e.deltaY * 0.0015)));
      const f = z / v.zoom;
      update({ view: { zoom: z, x: mx - (mx - v.x) * f, y: my - (my - v.y) * f } });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [update]);

  const fit = useCallback(() => {
    const el = ref.current;
    const s = stateRef.current;
    if (!el || !s.nodes.length) return;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const n of s.nodes) {
      const b = box(n, resultsRef.current.get(n.id));
      x0 = Math.min(x0, n.x);
      y0 = Math.min(y0, n.y);
      x1 = Math.max(x1, n.x + b.w + 40);
      y1 = Math.max(y1, n.y + HEAD + b.h + 40);
    }
    const r = el.getBoundingClientRect();
    const z = Math.min(1.5, Math.max(0.05, Math.min((r.width - 60) / (x1 - x0), (r.height - 60) / (y1 - y0))));
    update({ view: { zoom: z, x: 30 - x0 * z + (r.width - 60 - (x1 - x0) * z) / 2, y: 30 - y0 * z + (r.height - 60 - (y1 - y0) * z) / 2 } });
  }, [update]);
  const firstFit = useRef(true);
  useLayoutEffect(() => {
    if (firstFit.current) {
      firstFit.current = false;
      return;
    }
    fit();
  }, [fitSignal, fit]);

  const showFlash = (text: string, cx: number, cy: number) => {
    const r = ref.current!.getBoundingClientRect();
    setFlash({ text, x: cx - r.left, y: cy - r.top });
  };
  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), 3200);
    return () => window.clearTimeout(t);
  }, [flash]);

  /** What wire target is under the pointer, and would it be accepted? */
  const hitTarget = (from: string, cx: number, cy: number) => {
    const el = document.elementFromPoint(cx, cy)?.closest("[data-node]") as HTMLElement | null;
    if (!el) return null;
    const to = el.dataset.node!;
    if (to === from) return { to, port: 0, check: { ok: false, message: "a node cannot feed itself" } };
    const s = stateRef.current;
    const node = s.nodes.find((n) => n.id === to);
    if (!node) return null;
    if (node.kind !== "op") return { to, port: -1, check: { ok: false, message: `${node.label} is not an operator: wire into an operator's input` } };
    const portAttr = el.dataset.port;
    if (portAttr !== undefined) {
      const port = Number(portAttr);
      return { to, port, check: checkWire(s, resultsRef.current, from, to, port) };
    }
    const best = bestPort(s, resultsRef.current, from, to);
    return best ? { to, ...best } : null;
  };

  // pointer moves and releases are tracked on the window so a drag can leave the canvas
  // (attached at pointerdown, not in an effect, so even an instant drag-and-release is seen)
  const handlers = useRef<{ move: (e: PointerEvent) => void; up: (e: PointerEvent) => void } | null>(null);
  {
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (d.mode === "pan") {
        const dx = e.clientX - d.sx;
        const dy = e.clientY - d.sy;
        if (!d.moved && Math.hypot(dx, dy) < 3) return;
        d.moved = true;
        update({ view: { ...stateRef.current.view, x: d.vx + dx, y: d.vy + dy } });
      } else if (d.mode === "node") {
        const z = stateRef.current.view.zoom;
        const dx = (e.clientX - d.sx) / z;
        const dy = (e.clientY - d.sy) / z;
        if (!d.moved && Math.hypot(dx * z, dy * z) < 3) return;
        d.moved = true;
        update({ nodes: stateRef.current.nodes.map((n) => (n.id === d.id ? { ...n, x: Math.round(d.nx + dx), y: Math.round(d.ny + dy) } : n)) });
      } else {
        const w = toWorld(e.clientX, e.clientY);
        setDragBoth({ ...d, x: w.x, y: w.y, target: hitTarget(d.from, e.clientX, e.clientY) });
      }
    };
    const up = (e: PointerEvent) => {
      const d = dragRef.current;
      setDragBoth(null);
      dragRef.current = null;
      if (!d) return;
      if (d.mode === "pan" && !d.moved) update({ selected: null });
      if (d.mode === "node" && !d.moved) update({ selected: d.id });
      if (d.mode === "wire") {
        const t = hitTarget(d.from, e.clientX, e.clientY);
        if (!t) return;
        if (!t.check.ok || t.port < 0) {
          if (t.check.message) showFlash(`✕ ${t.check.message}`, e.clientX, e.clientY);
          return;
        }
        const s = stateRef.current;
        update({ edges: connect(s, d.from, t.to, t.port), selected: t.to });
      }
    };
    handlers.current = { move, up };
  }
  const beginDrag = (d: Drag) => {
    setDragBoth(d);
    const move = (e: PointerEvent) => handlers.current?.move(e);
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      move(e);
      handlers.current?.up(e);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onBgDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    ref.current?.focus();
    beginDrag({ mode: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false });
  };
  const onNodeDown = (e: React.PointerEvent, n: LabNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    ref.current?.focus();
    beginDrag({ mode: "node", id: n.id, sx: e.clientX, sy: e.clientY, nx: n.x, ny: n.y, moved: false });
  };
  const onOutDown = (e: React.PointerEvent, n: LabNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const w = toWorld(e.clientX, e.clientY);
    beginDrag({ mode: "wire", from: n.id, x: w.x, y: w.y, target: null });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.key === "Delete" || e.key === "Backspace") && state.selected) {
      e.preventDefault();
      const id = state.selected;
      update({
        nodes: state.nodes.filter((n) => n.id !== id),
        edges: state.edges.filter((w) => w.id !== id && w.from !== id && w.to !== id),
        selected: null,
      });
    } else if (e.key === "Escape") update({ selected: null });
  };

  const boxes = new Map<string, Box>(state.nodes.map((n) => [n.id, box(n, results.get(n.id))]));
  const byId = new Map(state.nodes.map((n) => [n.id, n]));
  const wireTarget = drag?.mode === "wire" ? drag.target : null;

  return (
    <div
      ref={ref}
      className={`mx-canvas${drag?.mode === "pan" && drag.moved ? " panning" : ""}`}
      tabIndex={0}
      onPointerDown={onBgDown}
      onKeyDown={onKey}
      onDoubleClick={(e) => e.target === ref.current && fit()}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(PALETTE_MIME)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(e) => {
        const data = e.dataTransfer.getData(PALETTE_MIME);
        if (!data) return;
        e.preventDefault();
        const w = toWorld(e.clientX, e.clientY);
        onDropItem(data, w.x, w.y);
      }}
    >
      <div className="mx-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        <svg className="mx-wires" width={1} height={1}>
          {state.edges.map((w) => {
            const a = byId.get(w.from);
            const b = byId.get(w.to);
            if (!a || !b) return null;
            const r = results.get(b.id);
            const bad = r?.errorKind === "shape" || r?.errorKind === "cycle";
            const d = curve(outPort(a, boxes.get(a.id)!), inPort(b, boxes.get(b.id)!, w.port));
            return (
              <g key={w.id} className={`mx-wire${bad ? " bad" : ""}${state.selected === w.id ? " sel" : ""}`}>
                <path d={d} className="hit" onPointerDown={(e) => (e.stopPropagation(), update({ selected: w.id }))} />
                <path d={d} className="line" />
              </g>
            );
          })}
          {state.nodes
            .filter((n) => n.kind === "expr")
            .flatMap((n) =>
              (results.get(n.id)?.deps ?? []).map((dep) => {
                const a = byId.get(dep);
                if (!a) return null;
                const b = boxes.get(n.id)!;
                const bad = results.get(n.id)?.errorKind === "shape";
                return (
                  <path
                    key={`${n.id}-${dep}`}
                    className={`mx-ref${bad ? " bad" : ""}`}
                    d={curve(outPort(a, boxes.get(a.id)!), { x: n.x, y: n.y + HEAD + b.h / 2 })}
                  />
                );
              }),
            )}
          {drag?.mode === "wire" && (
            <path
              className={`mx-wire-live${wireTarget ? (wireTarget.check.ok && wireTarget.port >= 0 ? " ok" : " bad") : ""}`}
              d={curve(outPort(byId.get(drag.from)!, boxes.get(drag.from)!), { x: drag.x, y: drag.y })}
            />
          )}
        </svg>
        {state.nodes.map((n) => (
          <NodeView
            key={n.id}
            n={n}
            r={results.get(n.id)}
            b={boxes.get(n.id)!}
            detail={detail}
            zoom={view.zoom}
            fmt={state.fmt}
            selected={state.selected === n.id}
            wireHover={wireTarget?.to === n.id ? wireTarget : null}
            onDown={(e) => onNodeDown(e, n)}
            onOutDown={(e) => onOutDown(e, n)}
            onToggleFan={() => update({ nodes: stateRef.current.nodes.map((m) => (m.id === n.id ? { ...m, fan: !m.fan } : m)) })}
          />
        ))}
      </div>
      {drag?.mode === "wire" && wireTarget?.check.message && (
        <div
          className={`mx-tip ${wireTarget.check.ok && wireTarget.port >= 0 ? "ok" : "bad"}`}
          style={{ left: drag.x * view.zoom + view.x + 14, top: drag.y * view.zoom + view.y + 14 }}
        >
          {wireTarget.check.ok && wireTarget.port >= 0 ? "✓ " : "✕ "}
          {wireTarget.check.message}
        </div>
      )}
      {flash && (
        <div className="mx-tip bad flash" style={{ left: flash.x + 14, top: flash.y + 14 }}>
          {flash.text}
        </div>
      )}
      <div className="mx-zoom muted small">{Math.round(view.zoom * 100)}%</div>
    </div>
  );
}

type NodeProps = {
  n: LabNode;
  r?: Result;
  b: Box;
  detail: boolean;
  zoom: number;
  fmt: N.NumFormat;
  selected: boolean;
  wireHover: { port: number; check: WireCheck } | null;
  onDown: (e: React.PointerEvent) => void;
  onOutDown: (e: React.PointerEvent) => void;
  onToggleFan: () => void;
};

function NodeView({ n, r, b, detail, zoom, fmt, selected, wireHover, onDown, onOutDown, onToggleFan }: NodeProps) {
  const def = n.kind === "op" ? OP_BY_KEY.get(n.op) : undefined;
  const color =
    n.kind === "value" ? `hsl(${hue(n.label)} 55% 52%)` : n.kind === "op" ? "hsl(190 45% 48%)" : "hsl(275 45% 60%)";
  const err = r?.error;
  const hard = r?.errorKind === "shape" || r?.errorKind === "math" || r?.errorKind === "syntax" || r?.errorKind === "cycle";
  const cls = [
    "mx-node",
    n.kind,
    selected ? "sel" : "",
    hard ? "bad" : "",
    wireHover ? (wireHover.check.ok && wireHover.port >= 0 ? "drop-ok" : "drop-bad") : "",
  ].join(" ");
  const t = r?.t;
  const layers = b.fan ? 0 : Math.min(3, b.layers - 1);
  const fannable = !!b.shape && b.shape.length > 2;
  const layerStep = Math.max(8, 8 / zoom);
  const symbol = def?.symbol ?? (n.kind === "expr" ? "=" : "");
  const caption = n.kind === "value" ? "" : r?.caption ?? (def?.name || "");
  // text that stays readable when zoomed out: sized in screen pixels
  const s = (px: number) => px / zoom;

  return (
    <div
      className={cls}
      style={{ left: n.x, top: n.y, ["--c" as any]: color }}
      data-node={n.id}
      onPointerDown={onDown}
      onDoubleClick={(e) => {
        if (!fannable) return;
        e.stopPropagation();
        onToggleFan();
      }}
      title={fannable ? (n.fan ? "Double-click to stack the slices again" : "Double-click to fan out every slice") : undefined}
    >
      {detail && (
        <div className="mx-head" style={{ height: HEAD }}>
          <b>{n.label}</b>
          {symbol && <span className="mx-sym">{symbol}</span>}
          {caption && <span className="mx-cap">{n.kind === "op" ? `= ${caption}` : caption}</span>}
          {fannable && !b.fan && <span className="mx-slice">[{sliceOffset(b.shape!, n.slice).index.join(",")},:,:]</span>}
          {fannable && (
            <button
              className="mx-fan-btn"
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={onToggleFan}
              title={b.fan ? "Stack the slices into one view" : "Show every 2-D slice side by side"}
            >
              {b.fan ? "▣ stack" : "⧉ fan out"}
            </button>
          )}
        </div>
      )}
      <div className={`mx-body${b.fan ? " fan" : ""}`} style={{ top: HEAD, width: b.w, height: b.h }}>
        {Array.from({ length: layers }, (_, k) => (
          <div key={k} className="mx-layer" style={{ left: (k + 1) * layerStep, top: -(k + 1) * layerStep, width: b.w, height: b.h }} />
        ))}
        {b.fan ? (
          Array.from({ length: b.fan.count }, (_, k) => {
            const slot = fanSlot(b.fan!, b.shape!, k);
            return (
              <div key={k} className="mx-fan-slice" style={{ left: slot.x, top: slot.y, width: b.fan!.sw }}>
                <div className="mx-fan-label" style={{ height: FAN_LABEL, fontSize: detail ? 11 : Math.min(s(10), FAN_LABEL) }}>
                  [{slot.index.join(", ")}, :, :]
                </div>
                <div className="mx-fan-box" style={{ height: b.fan!.sh }}>
                  {detail && t ? <Cells t={t} b={b} slice={slot.index} fmt={fmt} /> : <div className="mx-rect" />}
                </div>
              </div>
            );
          })
        ) : detail && t ? (
          <Cells t={t} b={b} slice={n.slice} fmt={fmt} />
        ) : detail ? (
          <div className="mx-empty">
            {symbol && <div className="mx-big">{symbol}</div>}
            <div className="mx-err" title={err}>
              {err ?? "no value"}
            </div>
          </div>
        ) : (
          <div className="mx-rect">{!t && symbol && <span style={{ fontSize: s(18) }}>{symbol}</span>}</div>
        )}
      </div>
      {!detail && (
        <div className="mx-under" style={{ top: HEAD + b.h + s(4), fontSize: s(13) }}>
          <b>{n.label}</b>
          {caption && n.kind === "op" && <span className="muted"> = {caption}</span>}
          <div className="mx-size" style={{ fontSize: s(10.5) }}>
            {hard ? <span className="mx-err-inline">✕ {err}</span> : sizeText(b.shape)}
          </div>
        </div>
      )}
      {detail && (
        <div className="mx-foot" style={{ top: HEAD + b.h + 3 }}>
          {hard ? <span className="mx-err-inline">✕ {err}</span> : <span className="muted">{sizeText(b.shape)}</span>}
          {b.fan && b.fan.count < b.fan.total && <span className="mx-err-inline"> · first {b.fan.count} of {b.fan.total} slices</span>}
        </div>
      )}
      {Array.from({ length: inputs(n) }, (_, k) => {
        const p = inPort(n, b, k);
        const hover = wireHover?.port === k;
        return (
          <div
            key={k}
            className={`mx-port in${hover ? (wireHover!.check.ok ? " ok" : " bad") : ""}`}
            data-node={n.id}
            data-port={k}
            style={{ left: p.x - n.x, top: p.y - n.y, transform: `translate(-50%, -50%) scale(${Math.max(1, 0.55 / zoom)})` }}
            title={def?.inputs[k]}
          >
            {detail && <span className="mx-port-name">{def?.inputs[k]}</span>}
          </div>
        );
      })}
      {(() => {
        const p = outPort(n, b);
        return (
          <div
            className="mx-port out"
            style={{ left: p.x - n.x, top: p.y - n.y, transform: `translate(-50%, -50%) scale(${Math.max(1, 0.55 / zoom)})` }}
            onPointerDown={onOutDown}
            title="Drag to an operator's input"
          />
        );
      })()}
    </div>
  );
}

function Cells({ t, b, slice, fmt }: { t: NonNullable<Result["t"]>; b: Box; slice?: number[]; fmt: N.NumFormat }) {
  const { offset } = sliceOffset(t.shape, slice);
  const rows = Math.min(b.rows, MAX_CELLS);
  const cols = Math.min(b.cols, MAX_CELLS);
  const out = [];
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const c = cellOf(t, offset, i, j);
      const text = N.fmtC(c, fmt);
      out.push(
        <div key={i * cols + j} className={`mx-cell${N.isZero(c) ? " zero" : ""}`} style={{ width: CW, height: CH }} title={text}>
          {text}
        </div>,
      );
    }
  return (
    <div className="mx-cells" style={{ gridTemplateColumns: `repeat(${cols}, ${CW}px)` }}>
      {out}
      {b.cols > MAX_CELLS && <div className="mx-more right">+{b.cols - MAX_CELLS} cols</div>}
      {b.rows > MAX_CELLS && <div className="mx-more bottom">+{b.rows - MAX_CELLS} rows</div>}
    </div>
  );
}
