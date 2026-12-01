import { useLayoutEffect, useRef, useState } from "react";
import { FUNCTION_NAMES } from "../../formula/expr";
import { EDGE_COLORS, EDGE_TEMPLATES, MAX_EDGES_PER_RULE, type Direction, type EdgeRule } from "./edges";

const DIRS: { v: Direction; label: string; title: string }[] = [
  { v: "directed", label: "A → B", title: "Directional: arrow from A to B when the formula holds for (A, B)" },
  { v: "bidirectional", label: "A ↔ B", title: "Bidirectional: arrows both ways when the formula holds either way" },
  { v: "undirected", label: "A — B", title: "Not directional: a plain line when the formula holds either way" },
];

export function EdgeRulesEditor({
  rules,
  onChange,
  onClose,
  errors,
  counts,
  truncated,
}: {
  rules: EdgeRule[];
  onChange: (r: EdgeRule[]) => void;
  onClose: () => void;
  errors: Record<string, string>;
  counts: Record<string, number>;
  truncated: Record<string, boolean>;
}) {
  const set = (i: number, r: EdgeRule) => onChange(rules.map((x, j) => (j === i ? r : x)));
  const add = (k: number) => {
    const t = EDGE_TEMPLATES[k];
    onChange([...rules, { ...t, id: Math.random().toString(36).slice(2, 9), enabled: true, color: EDGE_COLORS[rules.length % EDGE_COLORS.length] }]);
  };
  const box = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect();
    if (r) setShift(Math.min(0, window.innerWidth - 8 - (r.right - shift)));
  });

  return (
    <div className="rules-pop edge-rules" ref={box} style={{ left: shift }} onClick={(e) => e.stopPropagation()}>
      <div className="drawer-head">
        <b>Connection rules</b>
        <span className="muted small">&nbsp;· an edge A→B is drawn when the formula is true for that pair</span>
        <span className="spacer" />
        <button className="link" onClick={onClose}>
          close
        </button>
      </div>
      <div className="rules-list">
        {rules.length === 0 && <div className="muted">No connections yet: every node stands alone. Add a rule below.</div>}
        {rules.map((r, i) => (
          <div key={r.id} className={`rule ${r.enabled ? "" : "off"} ${errors[r.id] ? "invalid" : ""}`}>
            <div className="rule-line">
              <input type="checkbox" checked={r.enabled} title="enabled" onChange={(e) => set(i, { ...r, enabled: e.target.checked })} />
              <input type="color" className="swatch" value={r.color} title="edge color" onChange={(e) => set(i, { ...r, color: e.target.value })} />
              <input className="rule-name" value={r.name} onChange={(e) => set(i, { ...r, name: e.target.value })} />
              <div className="seg small">
                {DIRS.map((d) => (
                  <button key={d.v} className={r.direction === d.v ? "on" : ""} title={d.title} onClick={() => set(i, { ...r, direction: d.v })}>
                    {d.label}
                  </button>
                ))}
              </div>
              <label className="inline" title="Keep only the k matches closest in value order for each node (avoids huge cliques)">
                per node
                <select value={r.perNode} onChange={(e) => set(i, { ...r, perNode: +e.target.value })}>
                  <option value={0}>all</option>
                  {[1, 2, 3, 5, 10].map((k) => (
                    <option key={k} value={k}>
                      {k} nearest
                    </option>
                  ))}
                </select>
              </label>
              <span className="spacer" />
              <span className="muted small">
                {counts[r.id] !== undefined && `${counts[r.id].toLocaleString()} edges`}
                {truncated[r.id] && <span className="warn"> (capped at {MAX_EDGES_PER_RULE.toLocaleString()})</span>}
              </span>
              <button className="icon" title="delete rule" onClick={() => onChange(rules.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
            <div className="rule-line">
              <input
                className="formula"
                spellCheck={false}
                placeholder="e.g. B.collatz_steps < A.collatz_steps"
                value={r.formula}
                onChange={(e) => set(i, { ...r, formula: e.target.value })}
              />
            </div>
            {errors[r.id] && <div className="err small">{errors[r.id]}</div>}
          </div>
        ))}
      </div>
      <div className="rules-foot">
        <select value="" onChange={(e) => e.target.value !== "" && add(+e.target.value)}>
          <option value="">+ Add connection rule…</option>
          {EDGE_TEMPLATES.map((t, k) => (
            <option key={t.name} value={k}>
              {t.name}
              {t.formula ? `  (${t.formula})` : ""}
            </option>
          ))}
        </select>
      </div>
      <div className="formula-help muted small">
        <b>A</b> and <b>B</b> are two objects; <code>A.prop</code> is a property (e.g. <code>A.digit_sum</code>),{" "}
        <code>A.mod(m=6)</code> one with parameters, <code>A.index</code> its position in the list. Arithmetic is exact (<code>A / B == 3/2</code>). <code>legendre(A, B) == 1</code> and <code>order(2, A) == order(2, B)</code> work on any numbers (order up to 10¹²); <code>digits</code> counts digits and <code>digit_list</code> lists them, in any base. Operators: <code>+ - * / // mod ^ !</code>, <code>== != &lt; &lt;= &gt; &gt;=</code>,{" "}
        <code>and or not</code>. Functions: {FUNCTION_NAMES.join(", ")}.
      </div>
    </div>
  );
}
