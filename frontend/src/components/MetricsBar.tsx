// Tab metrics: aggregates over the whole collection (sampled when large), shown as a strip under
// the tab's toolbar. Each metric is count / share / sum / mean / min / max of a formula in x,
// optionally restricted by a condition (also a formula). Tab formulas can be used by name.
import { useEffect, useRef, useState } from "react";
import { api, type Metric, type MetricResult } from "../api/client";
import { fracDecimal, isFrac, shortText } from "../api/wire";
import { fmt } from "./Charts";
import { useTab } from "../panels/tabContext";

const AGGS: { v: Metric["agg"]; label: string; needsExpr: boolean }[] = [
  { v: "count", label: "count", needsExpr: false },
  { v: "share", label: "share", needsExpr: false },
  { v: "sum", label: "sum of", needsExpr: true },
  { v: "mean", label: "mean of", needsExpr: true },
  { v: "min", label: "min of", needsExpr: true },
  { v: "max", label: "max of", needsExpr: true },
];

function show(r: MetricResult | undefined, agg: Metric["agg"]): string {
  if (!r) return "…";
  if (r.value === null || r.value === undefined) return "—";
  if (agg === "share" && typeof r.value === "number") return `${(r.value * 100).toFixed(r.value < 0.01 ? 2 : 1)}%`;
  if (isFrac(r.value)) return fracDecimal(r.value, 8);
  if (typeof r.value === "number" && !Number.isInteger(r.value)) return fmt(r.value);
  return shortText(r.value, 16);
}

function Editor({ m, onSave, onCancel, onDelete }: { m: Metric; onSave: (m: Metric) => void; onCancel: () => void; onDelete?: () => void }) {
  const [d, setD] = useState<Metric>(m);
  const needs = AGGS.find((a) => a.v === d.agg)!.needsExpr;
  return (
    <div className="metric-editor" onClick={(e) => e.stopPropagation()}>
      <input className="me-label" placeholder="label" value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} />
      <select value={d.agg} onChange={(e) => setD({ ...d, agg: e.target.value as Metric["agg"] })}>
        {AGGS.map((a) => (
          <option key={a.v} value={a.v}>
            {a.label}
          </option>
        ))}
      </select>
      {needs && <input className="me-expr" placeholder="formula in x, e.g. x.digit_sum" value={d.expr ?? ""} onChange={(e) => setD({ ...d, expr: e.target.value })} />}
      <span className="muted small">where</span>
      <input className="me-expr" placeholder="optional condition, e.g. x mod 4 == 1" value={d.where ?? ""} onChange={(e) => setD({ ...d, where: e.target.value })} />
      <button className="primary" disabled={needs && !d.expr?.trim()} onClick={() => onSave({ ...d, label: d.label.trim() || `${d.agg} ${d.expr ?? ""}`.trim() })}>
        Save
      </button>
      <button onClick={onCancel}>Cancel</button>
      {onDelete && (
        <button className="link" onClick={onDelete}>
          remove
        </button>
      )}
    </div>
  );
}

export function MetricsBar() {
  const { tabId, params, update } = useTab();
  const metrics = params.metrics ?? [];
  const [results, setResults] = useState<Record<string, MetricResult>>({});
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [loading, setLoading] = useState(false);
  const run = useRef(0);

  const key = JSON.stringify([params.spec, metrics.map((m) => [m.id, m.agg, m.expr, m.where])]);
  useEffect(() => {
    if (!metrics.length) return;
    const my = ++run.current;
    setLoading(true);
    setError(null);
    const t = setTimeout(() => {
      api
        .metrics(params.spec, metrics, `tab:${tabId}`, tabId)
        .then((r) => {
          if (run.current !== my) return;
          setResults(Object.fromEntries(r.results.map((x) => [x.id, x])));
          setInfo(r.sampled ? `sample of ${r.scanned.toLocaleString()} of ${r.length.toLocaleString()}` : `all ${r.length.toLocaleString()} objects`);
        })
        .catch((e) => run.current === my && setError(e.message))
        .finally(() => run.current === my && setLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [key]);

  const save = (m: Metric) => {
    const next = editing === "new" ? [...metrics, m] : metrics.map((x) => (x.id === m.id ? m : x));
    update({ metrics: next });
    setEditing(null);
  };

  if (!metrics.length && editing !== "new")
    return (
      <div className="metrics-bar empty-bar">
        <button className="link" onClick={() => setEditing("new")}>
          + metric
        </button>
        <span className="muted small">aggregate a formula over this whole set (count, share, sum, mean, min, max)</span>
      </div>
    );

  return (
    <div className="metrics-bar">
      {metrics.map((m) =>
        editing === m.id ? (
          <Editor key={m.id} m={m} onSave={save} onCancel={() => setEditing(null)} onDelete={() => (update({ metrics: metrics.filter((x) => x.id !== m.id) }), setEditing(null))} />
        ) : (
          <button
            key={m.id}
            className="metric-chip"
            title={`${m.agg}${m.expr ? ` of ${m.expr}` : ""}${m.where ? ` where ${m.where}` : ""}${results[m.id]?.note ? ` · ${results[m.id].note}` : ""} · click to edit`}
            onClick={() => setEditing(m.id)}
          >
            <span className="muted">{m.label}</span> <b>{loading && !results[m.id] ? "…" : show(results[m.id], m.agg)}</b>
          </button>
        ),
      )}
      {editing === "new" ? (
        <Editor m={{ id: Math.random().toString(36).slice(2, 8), label: "", agg: "count" }} onSave={save} onCancel={() => setEditing(null)} />
      ) : (
        <button className="link" onClick={() => setEditing("new")}>
          + metric
        </button>
      )}
      <span className="muted small">
        {loading ? <span className="spinner" /> : info}
      </span>
      {error && <span className="err">{error}</span>}
    </div>
  );
}
