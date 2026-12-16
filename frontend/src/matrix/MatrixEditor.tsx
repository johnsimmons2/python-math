// The lower view of a matrix-lab tab: the palette of objects and operators (drag onto the canvas
// or click to add) and an editor for whatever is selected above.
import { useEffect, useState } from "react";
import * as N from "./num";
import * as T from "./tensor";
import type { Shape, Tensor } from "./tensor";
import {
  checkWire,
  connect,
  depsOf,
  labelProblem,
  MAX_AXIS,
  MAX_VALUE_ENTRIES,
  type ExprNode,
  type LabNode,
  type LabState,
  type OpNode,
  type Result,
  type ValueNode,
} from "./graph";
import { OPS, OP_BY_KEY } from "./ops";
import { FUNCS } from "./mexpr";
import { grid, sizeText, sliceOffset, cellIndex } from "./layout";
import { PALETTE_MIME } from "./MatrixCanvas";
import { OpHelp } from "./OpHelp";

type Props = {
  state: LabState;
  results: Map<string, Result>;
  update: (patch: Partial<LabState>) => void;
  add: (item: string) => void;
  copyResult: (id: string) => void;
};

export const PALETTE_OBJECTS: { item: string; label: string; title: string }[] = [
  { item: "value:matrix", label: "▦ Matrix", title: "A 2×2 matrix" },
  { item: "value:vector", label: "▮ Vector", title: "A column vector of length 3" },
  { item: "value:scalar", label: "• Scalar", title: "A single number" },
  { item: "value:tensor", label: "⧉ Tensor", title: "A 2×2×2 tensor (any rank can be set in the editor)" },
  { item: "expr", label: "= Equation", title: "An equation over the objects' labels, e.g. 2A·B − C^T" },
];

const GROUPS: { key: string; title: string }[] = [
  { key: "binary", title: "Combine two" },
  { key: "unary", title: "Transform" },
  { key: "reduce", title: "Reduce" },
];

export function MatrixEditor({ state, results, update, add, copyResult }: Props) {
  const sel = state.nodes.find((n) => n.id === state.selected);
  const edge = state.edges.find((e) => e.id === state.selected);
  const setNode = (id: string, patch: Partial<LabNode>) =>
    update({ nodes: state.nodes.map((n) => (n.id === id ? ({ ...n, ...patch } as LabNode) : n)) });
  const remove = (id: string) =>
    update({
      nodes: state.nodes.filter((n) => n.id !== id),
      edges: state.edges.filter((w) => w.id !== id && w.from !== id && w.to !== id),
      selected: null,
    });

  return (
    <div className="mx-editor">
      <div className="mx-palette">
        <h4>Objects</h4>
        <div className="mx-pal-items">
          {PALETTE_OBJECTS.map((p) => (
            <PaletteButton key={p.item} item={p.item} label={p.label} title={p.title} onAdd={add} help={p.item === "expr" ? "equation" : undefined} />
          ))}
        </div>
        {GROUPS.map((g) => (
          <div key={g.key}>
            <h4>{g.title}</h4>
            <div className="mx-pal-items">
              {OPS.filter((o) => o.group === g.key).map((o) => (
                <PaletteButton key={o.key} item={`op:${o.key}`} label={`${o.symbol}  ${o.name}`} title={o.doc} onAdd={add} help={o.key} />
              ))}
            </div>
          </div>
        ))}
        <p className="muted small">Drag onto the canvas, or click to add in the middle of the view. Hover a ? for the definition; click it for the full page with Wikipedia links.</p>
      </div>
      <div className="mx-inspect">
        {sel ? (
          <>
            <div className="mx-insp-head">
              <LabelInput node={sel} nodes={state.nodes} onChange={(label) => setNode(sel.id, { label })} />
              <span className="muted small">
                {sel.kind === "value" ? "object" : sel.kind === "op" ? OP_BY_KEY.get(sel.op)?.name : "equation"}
                {sel.kind !== "value" && <OpHelp opKey={sel.kind === "op" ? sel.op : "equation"} />} ·{" "}
                {sizeText(sel.kind === "value" ? sel.shape : results.get(sel.id)?.t?.shape ?? null)}
              </span>
              <span className="spacer" />
              {sel.kind !== "value" && results.get(sel.id)?.t && (
                <button onClick={() => copyResult(sel.id)} title="Make an editable object holding this result">
                  Copy as object
                </button>
              )}
              <button onClick={() => remove(sel.id)} title="Delete (Del)">
                Delete
              </button>
            </div>
            {sel.kind === "value" && <ValueEditor n={sel} fmt={state.fmt} set={(p) => setNode(sel.id, p)} />}
            {sel.kind === "op" && <OpEditor n={sel} state={state} results={results} update={update} set={(p) => setNode(sel.id, p)} />}
            {sel.kind === "expr" && <ExprEditor n={sel} state={state} r={results.get(sel.id)} set={(p) => setNode(sel.id, p)} />}
          </>
        ) : edge ? (
          <div className="mx-insp-body">
            <p>
              Wire from <b>{state.nodes.find((n) => n.id === edge.from)?.label}</b> into input{" "}
              <b>{(() => {
                const to = state.nodes.find((n) => n.id === edge.to) as OpNode | undefined;
                return `${OP_BY_KEY.get(to?.op ?? "")?.inputs[edge.port] ?? edge.port} of ${to?.label}`;
              })()}</b>
            </p>
            <button onClick={() => remove(edge.id)}>Disconnect</button>
          </div>
        ) : (
          <div className="mx-insp-body muted">
            <p>Select an object to edit its size and entries, or an operator to set its inputs and see its result.</p>
            <ul className="small">
              <li>Drag from the dot on an object's right edge to an operator's input on its left edge. A wire the operator cannot take (for example a 2×3 times a 2×3) turns red and is refused.</li>
              <li>Scroll to zoom, drag the background to pan, double-click the background to fit everything. Zoomed out, objects become rectangles sized by their shape.</li>
              <li>Entries are exact: integers, fractions (3/4), decimals (0.25) and complex numbers (1+2i, -i/2).</li>
              <li>Equations use labels: <code>2A*B - C^T</code>, <code>inv(A)*v</code>, <code>kron(X, Y) + I(4)</code>.</li>
              <li>Del removes the selection.</li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function PaletteButton({ item, label, title, onAdd, help }: { item: string; label: string; title: string; onAdd: (i: string) => void; help?: string }) {
  return (
    <span className="mx-pal-wrap">
    <button
      className="mx-pal"
      draggable
      title={title}
      onDragStart={(e) => {
        e.dataTransfer.setData(PALETTE_MIME, item);
        e.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => onAdd(item)}
    >
      {label}
    </button>
      {help && <OpHelp opKey={help} />}
    </span>
  );
}

function LabelInput({ node, nodes, onChange }: { node: LabNode; nodes: LabNode[]; onChange: (l: string) => void }) {
  const [draft, setDraft] = useState(node.label);
  useEffect(() => setDraft(node.label), [node.id, node.label]);
  const problem = draft === node.label ? null : labelProblem(draft, node.id, nodes);
  return (
    <span className="mx-label-edit">
      <input
        value={draft}
        className={problem ? "bad" : ""}
        size={Math.max(2, draft.length + 1)}
        onChange={(e) => {
          const v = e.target.value.trim();
          setDraft(v);
          if (v && !labelProblem(v, node.id, nodes)) onChange(v);
        }}
        onBlur={() => setDraft(node.label)}
        title="Label (used in equations)"
      />
      {problem && <span className="mx-err-inline small">{problem}</span>}
    </span>
  );
}

// ------------------------------------------------------------------ value objects

const PRESETS: { key: string; label: string; desc: string; link?: string; make: (shape: Shape) => { shape: Shape; fill: (idx: number[]) => string } | string }[] = [
  { key: "zeros", label: "Zeros", desc: "Every entry 0, keeping the current shape.", make: (s) => ({ shape: s, fill: () => "0" }) },
  { key: "ones", label: "Ones", desc: "Every entry 1, keeping the current shape.", make: (s) => ({ shape: s, fill: () => "1" }) },
  {
    key: "identity",
    label: "Identity", desc: "1 where all indices are equal (the diagonal), 0 elsewhere. For a square matrix this is I, the identity of matrix multiplication: A·I = I·A = A. Needs rank 2 or more.", link: "Identity_matrix",
    make: (s) => (s.length < 2 ? "identity needs a matrix" : { shape: s, fill: (i) => (i.every((v) => v === i[0]) ? "1" : "0") }),
  },
  {
    key: "count",
    label: "1, 2, 3, …", desc: "Entries numbered 1, 2, 3, … in row-major order (last index changes fastest). Useful for seeing where Transpose, Permute axes and Reshape move each entry.", link: "Row-_and_column-major_order",
    make: (s) => ({ shape: s, fill: (idx) => String(idx.reduce((a, v, k) => a * s[k] + v, 0) + 1) }),
  },
  { key: "random", label: "Random −9…9", desc: "Random whole numbers from −9 to 9, keeping the current shape.", make: (s) => ({ shape: s, fill: () => String(Math.floor(Math.random() * 19) - 9) }) },
  {
    key: "hilbert",
    label: "Hilbert 1/(i+j+1)", desc: "Hᵢⱼ = 1/(i + j + 1) with indices from 0. A classic badly conditioned matrix: its inverse has large whole-number entries, which exact arithmetic shows without rounding errors. Needs a matrix.", link: "Hilbert_matrix",
    make: (s) => (s.length !== 2 ? "Hilbert needs a matrix" : { shape: s, fill: ([i, j]) => (i + j === 0 ? "1" : `1/${i + j + 1}`) }),
  },
  { key: "sx", label: "Pauli σx", desc: "Pauli σx = [[0, 1], [1, 0]]: the spin-½ operator along x, and the quantum NOT gate. Sets the shape to 2×2. Hermitian and unitary; σx² = I.", link: "Pauli_matrices", make: () => ({ shape: [2, 2], fill: ([i, j]) => (i !== j ? "1" : "0") }) },
  { key: "sy", label: "Pauli σy", desc: "Pauli σy = [[0, −i], [i, 0]]: the spin-½ operator along y. Sets the shape to 2×2. σxσy = iσz, and the three Pauli matrices anticommute pairwise.", link: "Pauli_matrices", make: () => ({ shape: [2, 2], fill: ([i, j]) => (i === j ? "0" : i === 0 ? "-i" : "i") }) },
  { key: "sz", label: "Pauli σz", desc: "Pauli σz = [[1, 0], [0, −1]]: the spin-½ operator along z. Sets the shape to 2×2. Its eigenvectors (1, 0) and (0, 1) are spin up and spin down.", link: "Pauli_matrices", make: () => ({ shape: [2, 2], fill: ([i, j]) => (i !== j ? "0" : i === 0 ? "1" : "-1") }) },
  {
    key: "eps",
    label: "Levi-Civita ε (3×3×3)", desc: "Levi-Civita symbol εᵢⱼₖ, a 3×3×3 tensor: +1 when (i, j, k) is an even permutation of (0, 1, 2), −1 for an odd one, 0 when an index repeats. Sets the shape to 3×3×3. It gives the cross product, (u × v)ᵢ = Σⱼₖ εᵢⱼₖ uⱼ vₖ, and the determinant of a 3×3 matrix.", link: "Levi-Civita_symbol",
    make: () => ({
      shape: [3, 3, 3],
      fill: ([a, b, c]) => (a === b || b === c || a === c ? "0" : (b - a + 3) % 3 === 1 ? "1" : "-1"),
    }),
  },
];

function ValueEditor({ n, fmt, set }: { n: ValueNode; fmt: N.NumFormat; set: (p: Partial<ValueNode>) => void }) {
  const [shapeErr, setShapeErr] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [textErr, setTextErr] = useState<string | null>(null);
  useEffect(() => {
    setText(null);
    setTextErr(null);
    setShapeErr(null);
  }, [n.id]);

  const reshape = (shape: Shape) => {
    if (shape.some((d) => !Number.isInteger(d) || d < 1 || d > MAX_AXIS)) return setShapeErr(`each size must be 1…${MAX_AXIS}`);
    if (T.size(shape) > MAX_VALUE_ENTRIES) return setShapeErr(`at most ${MAX_VALUE_ENTRIES.toLocaleString()} entries`);
    setShapeErr(null);
    const t: Tensor = { shape: n.shape, data: n.data as any };
    const out = T.resize(t, shape) as unknown as { shape: Shape; data: (string | N.C)[] };
    // resize fills new places with the numeric zero; keep entries as text
    set({ shape, data: out.data.map((x) => (typeof x === "string" ? x : "0")), slice: undefined });
  };
  const applyPreset = (key: string) => {
    const p = PRESETS.find((x) => x.key === key)!.make(n.shape);
    if (typeof p === "string") return setShapeErr(p);
    setShapeErr(null);
    set({ shape: p.shape, data: Array.from({ length: T.size(p.shape) }, (_, i) => p.fill(T.unravel(i, p.shape))), slice: undefined });
  };
  const applyText = () => {
    try {
      const t = T.fromNested(text ?? "");
      if (T.size(t.shape) > MAX_VALUE_ENTRIES) throw new Error(`at most ${MAX_VALUE_ENTRIES.toLocaleString()} entries`);
      set({ shape: t.shape, data: t.data.map((c) => N.fmtC(c)), slice: undefined });
      setText(null);
      setTextErr(null);
    } catch (e: any) {
      setTextErr(e.message);
    }
  };
  const setEntry = (k: number, v: string) => {
    const data = n.data.slice();
    data[k] = v;
    set({ data });
  };

  return (
    <div className="mx-insp-body">
      <div className="mx-shape-row">
        <span className="muted">Shape</span>
        {n.shape.length === 0 && <span className="mx-chip">scalar</span>}
        {n.shape.map((d, k) => (
          <span key={`${n.id}-${k}-${n.shape.length}`} className="mx-axis">
            {k > 0 && <span className="muted">×</span>}
            <AxisInput value={d} onCommit={(v) => reshape(n.shape.map((x, j) => (j === k ? v : x)))} />
            <button className="icon" title="Remove this axis" onClick={() => reshape(n.shape.filter((_, j) => j !== k))}>
              ✕
            </button>
          </span>
        ))}
        <button onClick={() => reshape([...n.shape, 2])} title="Add an axis (rank + 1)">
          + axis
        </button>
        <span className="mx-quick">
          <button onClick={() => reshape([])}>scalar</button>
          <button onClick={() => reshape([n.shape[0] ?? 3])}>vector</button>
          <button onClick={() => reshape([n.shape[0] ?? 2, n.shape[1] ?? n.shape[0] ?? 2])}>matrix</button>
        </span>
        <select value="" onChange={(e) => e.target.value && applyPreset(e.target.value)}>
          <option value="">Fill…</option>
          {PRESETS.map((p) => (
            <option key={p.key} value={p.key} title={p.desc}>
              {p.label}
            </option>
          ))}
        </select>
        <span className="muted small">rank {n.shape.length}</span>
      </div>
      {shapeErr && <div className="mx-err-inline">{shapeErr}</div>}
      <FillLegend />
      <Slices shape={n.shape} n={n} set={set} get={(k) => n.data[k]} edit={setEntry} />
      <details className="mx-text" open={text !== null} onToggle={(e) => (e.currentTarget.open ? setText((x) => x ?? T.toNested(toTensorLoose(n), "exact")) : setText(null))}>
        <summary className="muted small">Edit as text (nested lists)</summary>
        {text !== null && (
          <>
            <textarea value={text} rows={Math.min(14, text.split("\n").length + 1)} spellCheck={false} onChange={(e) => setText(e.target.value)} />
            <div className="row">
              <button className="primary" onClick={applyText}>
                Apply
              </button>
              <span className="muted small">e.g. [[1, 2], [3, 4]] · [[[1,0],[0,1]],[[0,1],[1,0]]] for 2×2×2 · a bare number for a scalar</span>
            </div>
            {textErr && <div className="mx-err-inline">{textErr}</div>}
          </>
        )}
      </details>
      <span className="muted small">{fmt === "decimal" ? "Showing decimals on the canvas; entries are stored exactly." : ""}</span>
    </div>
  );
}

const toTensorLoose = (n: ValueNode): Tensor => ({ shape: n.shape, data: n.data.map((s) => N.parseC(s) ?? N.ZERO) });

function AxisInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const v = Number(draft);
    if (draft.trim() && v !== value) onCommit(v);
    else setDraft(String(value));
  };
  return (
    <input
      className="mx-dim"
      value={draft}
      size={3}
      onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ""))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const v = Math.max(1, value + (e.key === "ArrowUp" ? 1 : -1));
          onCommit(v);
        }
      }}
    />
  );
}

function FillLegend() {
  return (
    <details className="mx-legend">
      <summary className="muted small">ⓘ What the Fill presets mean</summary>
      <dl>
        {PRESETS.map((p) => (
          <div key={p.key}>
            <dt>{p.label}</dt>
            <dd>
              {p.desc}
              {p.link && (
                <>
                  {" "}
                  <a href={`https://en.wikipedia.org/wiki/${p.link}`} target="_blank" rel="noreferrer">
                    Wikipedia ↗
                  </a>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

const ALL_SLICES = 24; // above this many 2-D slices, the editor shows one at a time

/**
 * Entries of a tensor of any rank. Rank ≤ 2 is one grid; higher ranks show every 2-D slice at
 * once (each captioned with its leading indices), or one at a time with a picker when there are many.
 */
function Slices({ shape, n, set, get, edit, fmt }: { shape: Shape; n: LabNode; set: (p: { slice?: number[]; fan?: boolean }) => void; get: (k: number) => string; edit?: (k: number, v: string) => void; fmt?: N.NumFormat }) {
  if (shape.length <= 2) return <EntryGrid shape={shape} get={get} set={edit} fmt={fmt} />;
  const lead = shape.slice(0, -2);
  const count = T.size(lead);
  return (
    <div className="mx-slices">
      <div className="mx-slice-row">
        <span className="small">
          <b>{count}</b> slices of {shape[shape.length - 2]}×{shape[shape.length - 1]} — each grid is the last two axes; the caption gives the index on the other axes.
        </span>
        <label className="inline small">
          <input type="checkbox" checked={!!n.fan} onChange={(e) => set({ fan: e.target.checked })} /> fan out on the canvas
        </label>
      </div>
      {count <= ALL_SLICES ? (
        <div className="mx-slice-grids">
          {Array.from({ length: count }, (_, k) => {
            const index = T.unravel(k, lead);
            return (
              <div key={k} className="mx-slice-grid">
                <div className="mx-fan-label">[{index.join(", ")}, :, :]</div>
                <EntryGrid shape={shape} slice={index} get={get} set={edit} fmt={fmt} />
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <SliceSelect shape={shape} slice={n.slice} onChange={(slice) => set({ slice })} />
          <EntryGrid shape={shape} slice={n.slice} get={get} set={edit} fmt={fmt} />
        </>
      )}
    </div>
  );
}

function SliceSelect({ shape, slice, onChange }: { shape: Shape; slice?: number[]; onChange: (s: number[]) => void }) {
  if (shape.length <= 2) return null;
  const { index } = sliceOffset(shape, slice);
  return (
    <div className="mx-slice-row">
      <span className="muted small">Showing slice</span>
      {index.map((v, k) => (
        <label key={k} className="small">
          axis {k}
          <button className="icon" disabled={v === 0} onClick={() => onChange(index.map((x, j) => (j === k ? x - 1 : x)))}>
            ‹
          </button>
          <b>{v}</b>
          <span className="muted">/{shape[k] - 1}</span>
          <button className="icon" disabled={v >= shape[k] - 1} onClick={() => onChange(index.map((x, j) => (j === k ? x + 1 : x)))}>
            ›
          </button>
        </label>
      ))}
      <span className="muted small">
        [{index.join(", ")}, :, :] of {T.shapeText(shape)}
      </span>
    </div>
  );
}

const EDIT_CAP = 64;

/** Inputs for the shown 2-D slice; `set` is omitted for read-only results. */
function EntryGrid({ shape, slice, get, set, fmt }: { shape: Shape; slice?: number[]; get: (k: number) => string; set?: (k: number, v: string) => void; fmt?: N.NumFormat }) {
  const g = grid(shape);
  const { offset } = sliceOffset(shape, slice);
  const rows = Math.min(g.rows, EDIT_CAP);
  const cols = Math.min(g.cols, EDIT_CAP);
  return (
    <div className="mx-grid-wrap">
      <table className="mx-grid">
        <thead>
          <tr>
            <th />
            {Array.from({ length: cols }, (_, j) => (
              <th key={j}>{shape.length >= 2 ? j + 1 : ""}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i}>
              <th>{shape.length >= 1 ? i + 1 : ""}</th>
              {Array.from({ length: cols }, (_, j) => {
                const k = cellIndex(shape, offset, i, j);
                const v = get(k);
                const bad = set && v.trim() !== "" && !N.parseC(v);
                return (
                  <td key={j}>
                    {set ? (
                      <input
                        className={bad ? "bad" : ""}
                        value={v}
                        onChange={(e) => set(k, e.target.value)}
                        onBlur={(e) => {
                          const c = N.parseC(e.target.value);
                          if (c) set(k, N.fmtC(c));
                          else if (!e.target.value.trim()) set(k, "0");
                        }}
                        onFocus={(e) => e.target.select()}
                        spellCheck={false}
                      />
                    ) : (
                      <span className="mx-ro" title={v}>
                        {fmt === "decimal" ? N.fmtC(N.parseC(v) ?? N.ZERO, "decimal") : v}
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {(g.rows > EDIT_CAP || g.cols > EDIT_CAP) && (
        <div className="muted small">
          Showing the first {rows}×{cols}; use “Edit as text” for the rest.
        </div>
      )}
    </div>
  );
}

function ResultView({ r, n, set, fmt }: { r?: Result; n: LabNode; set: (p: { slice?: number[]; fan?: boolean }) => void; fmt: N.NumFormat }) {
  if (!r) return null;
  if (r.error)
    return (
      <div className={`mx-result-err ${r.errorKind === "input" ? "soft" : ""}`}>
        {r.errorKind === "input" ? "" : "✕ "}
        {r.error}
      </div>
    );
  const t = r.t!;
  return (
    <>
      <div className="muted small">
        Result: {sizeText(t.shape)}
        {r.caption ? ` = ${r.caption}` : ""}
      </div>
      <Slices shape={t.shape} n={n} set={set} get={(k) => N.fmtC(t.data[k])} fmt={fmt} />
    </>
  );
}

// ------------------------------------------------------------------ operators

function OpEditor({ n, state, results, update, set }: { n: OpNode; state: LabState; results: Map<string, Result>; update: (p: Partial<LabState>) => void; set: (p: Partial<OpNode>) => void }) {
  const def = OP_BY_KEY.get(n.op)!;
  const deps = depsOf(n, state);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => setMsg(null), [n.id]);
  return (
    <div className="mx-insp-body">
      <p className="muted small">
        <span className="mx-sym">{def.symbol}</span> {def.doc}
      </p>
      {def.params && (
        <div className="mx-params">
          {def.params.map((p) => (
            <label key={p.key}>
              {p.label}
              <input value={n.params[p.key] ?? ""} placeholder={p.default} onChange={(e) => set({ params: { ...n.params, [p.key]: e.target.value } })} />
              <span className="muted small">{p.hint}</span>
            </label>
          ))}
        </div>
      )}
      <div className="mx-inputs">
        {def.inputs.map((name, k) => {
          const src = state.nodes.find((m) => m.id === deps[k]);
          return (
            <div key={k} className="mx-input-row">
              <span className="mx-port-tag">{name}</span>
              <select
                value={deps[k] || ""}
                onChange={(e) => {
                  const from = e.target.value;
                  if (!from) {
                    update({ edges: state.edges.filter((w) => !(w.to === n.id && w.port === k)) });
                    setMsg(null);
                    return;
                  }
                  const c = checkWire(state, results, from, n.id, k);
                  if (!c.ok) return setMsg(`✕ ${c.message}`);
                  setMsg(null);
                  update({ edges: connect(state, from, n.id, k) });
                }}
              >
                <option value="">— not connected —</option>
                {state.nodes
                  .filter((m) => m.id !== n.id)
                  .map((m) => {
                    const c = checkWire(state, results, m.id, n.id, k);
                    const shape = m.kind === "value" ? m.shape : results.get(m.id)?.t?.shape ?? null;
                    return (
                      <option key={m.id} value={m.id} disabled={!c.ok && m.id !== deps[k]}>
                        {c.ok || m.id === deps[k] ? "" : "✕ "}
                        {m.label} ({sizeText(shape)}){c.ok || m.id === deps[k] ? "" : ` — ${c.message}`}
                      </option>
                    );
                  })}
              </select>
              {src && <span className="muted small">{sizeText(results.get(src.id)?.t?.shape ?? null)}</span>}
            </div>
          );
        })}
      </div>
      {msg && <div className="mx-result-err">{msg}</div>}
      <ResultView r={results.get(n.id)} n={n} set={set} fmt={state.fmt} />
    </div>
  );
}

// ------------------------------------------------------------------ equations

function ExprEditor({ n, state, r, set }: { n: ExprNode; state: LabState; r?: Result; set: (p: Partial<ExprNode>) => void }) {
  const labels = state.nodes.filter((m) => m.id !== n.id).map((m) => m.label);
  return (
    <div className="mx-insp-body">
      <div className="mx-eq">
        <b>{n.label} =</b>
        <textarea
          value={n.text}
          rows={2}
          spellCheck={false}
          placeholder="e.g. 2A*B - C^T"
          onChange={(e) => set({ text: e.target.value })}
          autoFocus={!n.text}
        />
      </div>
      <div className="muted small mx-eq-help">
        Objects: {labels.length ? labels.join(", ") : "none yet"} · operators <code>+ − * /</code> (· or @ also multiply,{" "}
        <code>2A</code> works), <code>.*</code> or ∘ entrywise, ⊗ Kronecker, ⊕ direct sum, <code>A^k</code>, <code>A^-1</code>,{" "}
        <code>A^T</code> or <code>A'</code>, <code>A^H</code> or <code>A†</code>, <code>i</code> imaginary unit, literals like{" "}
        <code>[[1,2],[3,4]]</code>.
        <details>
          <summary>Functions</summary>
          <ul>
            {Object.entries(FUNCS).map(([k, f]) => (
              <li key={k}>
                <code>
                  {k}({f.args})
                </code>{" "}
                {f.doc}
                {f.op && <OpHelp opKey={f.op} />}
              </li>
            ))}
          </ul>
        </details>
      </div>
      <ResultView r={r} n={n} set={set} fmt={state.fmt} />
    </div>
  );
}
