// A matrix-lab tab: the object canvas on top, the palette and editor below, split by a draggable
// bar. The whole graph is kept in the panel's parameters, so it is saved with the workspace.
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { scheduleSave } from "../workspace";
import {
  evaluateAll,
  initialState,
  makeExpr,
  makeOp,
  makeValue,
  nextLabel,
  tensorToData,
  type LabNode,
  type LabState,
} from "./graph";
import { MatrixCanvas } from "./MatrixCanvas";
import { MatrixEditor } from "./MatrixEditor";
import { box, HEAD } from "./layout";
import "./matrix.css";

export type MatrixParams = { lab?: LabState };

export function MatrixTab(props: IDockviewPanelProps<MatrixParams>) {
  const [state, setState] = useState<LabState>(() => props.params.lab ?? initialState());
  const stateRef = useRef(state);
  stateRef.current = state;
  const saveTimer = useRef<number | undefined>(undefined);
  const owner = useRef({}).current; // keys the evaluation cache of this tab
  const [fitSignal, setFitSignal] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const canvasSize = useRef({ w: 800, h: 400 });

  const update = useCallback(
    (patch: Partial<LabState>) => {
      const next = { ...stateRef.current, ...patch };
      stateRef.current = next;
      setState(next);
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        props.api.updateParameters({ lab: stateRef.current });
        scheduleSave();
      }, 400);
    },
    [props.api],
  );
  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  const results = useMemo(() => evaluateAll(state, owner), [state.nodes, state.edges]);
  const resultsRef = useRef(results);
  resultsRef.current = results;

  /** Add a palette item at world (x, y), or in the middle of the view. */
  const addItem = useCallback(
    (item: string, at?: { x: number; y: number }) => {
      const s = stateRef.current;
      const v = s.view;
      const pos = at ?? {
        x: (canvasSize.current.w / 2 - v.x) / v.zoom - 60 + (Math.random() - 0.5) * 40,
        y: (canvasSize.current.h / 2 - v.y) / v.zoom - 40 + (Math.random() - 0.5) * 40,
      };
      const label = nextLabel(s.nodes);
      let node: LabNode;
      const [kind, arg] = item.split(":");
      if (kind === "value") {
        const shape = arg === "scalar" ? [] : arg === "vector" ? [3] : arg === "tensor" ? [2, 2, 2] : [2, 2];
        node = makeValue(label, pos.x, pos.y, shape, () => "0");
        if (arg === "scalar") node.data = ["1"];
      } else if (kind === "op") node = makeOp(arg, label, pos.x, pos.y);
      else node = makeExpr(label, pos.x, pos.y);
      node.x = Math.round(node.x);
      node.y = Math.round(node.y);
      if (!at) {
        // step down until the new node does not cover another one
        const nb = box(node);
        const hits = () =>
          s.nodes.some((m) => {
            const mb = box(m, resultsRef.current.get(m.id));
            return node.x < m.x + mb.w + 30 && m.x < node.x + nb.w + 30 && node.y < m.y + mb.h + HEAD + 40 && m.y < node.y + nb.h + HEAD + 40;
          });
        for (let k = 0; k < 40 && hits(); k++) node.y += 40;
      }
      update({ nodes: [...s.nodes, node], selected: node.id });
    },
    [update],
  );

  const copyResult = useCallback(
    (id: string) => {
      const s = stateRef.current;
      const src = s.nodes.find((n) => n.id === id);
      const t = results.get(id)?.t;
      if (!src || !t) return;
      const b = box(src, results.get(id));
      const node = makeValue(nextLabel(s.nodes), src.x, src.y + HEAD + b.h + 70, t.shape);
      node.data = tensorToData(t);
      update({ nodes: [...s.nodes, node], selected: node.id });
    },
    [results, update],
  );

  /** Zoom to z around the middle of the canvas. */
  const zoomTo = (z: number) => {
    const v = stateRef.current.view;
    const cx = canvasSize.current.w / 2;
    const cy = canvasSize.current.h / 2;
    const f = z / v.zoom;
    update({ view: { zoom: z, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f } });
  };

  // the split bar between canvas and editor
  const startSplit = (e: React.PointerEvent) => {
    e.preventDefault();
    const el = bodyRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const move = (ev: PointerEvent) => update({ split: Math.min(0.88, Math.max(0.15, (ev.clientY - r.top) / r.height)) });
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const canvasWrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = canvasWrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => (canvasSize.current = { w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="mx-tab" ref={bodyRef}>
      <div className="mx-top" ref={canvasWrap} style={{ flexBasis: `${state.split * 100}%` }}>
        <div className="mx-toolbar">
          <div className="seg">
            {(["exact", "decimal"] as const).map((f) => (
              <button key={f} className={state.fmt === f ? "on" : ""} onClick={() => update({ fmt: f })}>
                {f === "exact" ? "Exact" : "Decimal"}
              </button>
            ))}
          </div>
          <button onClick={() => setFitSignal((x) => x + 1)} title="Fit everything in view (or double-click the background)">
            Fit
          </button>
          <button onClick={() => zoomTo(1)}>100%</button>
          <button onClick={() => zoomTo(0.3)} title="Zoom out to see the shapes">
            Overview
          </button>
        </div>
        <MatrixCanvas
          state={state}
          results={results}
          update={update}
          fitSignal={fitSignal}
          onDropItem={(item, x, y) => addItem(item, { x, y })}
        />
      </div>
      <div className="mx-split" onPointerDown={startSplit} title="Drag to resize" />
      <div className="mx-bottom">
        <MatrixEditor state={state} results={results} update={update} add={(i) => addItem(i)} copyResult={copyResult} />
      </div>
    </div>
  );
}
