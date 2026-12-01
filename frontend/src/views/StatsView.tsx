import { useEffect, useMemo, useState } from "react";
import { api, type CollectionSpec, type NumericSummary, type PropMeta, type PropStats, type Stats } from "../api/client";
import { isFrac, shortText, type Wire } from "../api/wire";
import { BarChart, fmt, ScatterChart, type Bar } from "../components/Charts";
import { FracView } from "../components/FracView";
import { IntView } from "../components/NumberView";
import { PropHover, PropLabel } from "../components/PropLabel";
import { AddInstance } from "../components/InstanceEditor";
import { GroupTable } from "./GroupTable";

type Scope = { scope: "page" | "all"; sample: number };
type Mode = "hist" | "index" | "value" | "line" | "bar";

const SAMPLES = [1000, 10_000, 100_000];

function histBars(n: NumericSummary): Bar[] {
  const h = n.hist;
  if (!h || h.kind === "none") return [];
  if (h.kind === "values") return h.labels.map((l, i) => ({ label: shortText(l, 10), count: h.counts[i] }));
  return h.counts.map((c, i) => ({
    label: fmt(h.edges[i], h.log),
    count: c,
    detail: `[${fmt(h.edges[i], h.log)}, ${fmt(h.edges[i + 1], h.log)})`,
  }));
}

function NumCell({ w, prop }: { w: Wire | undefined; prop: string }) {
  if (w === undefined || w === null) return <span className="muted">—</span>;
  if (isFrac(w)) return <FracView w={w} prop={prop} />;
  if (typeof w === "number" && !Number.isInteger(w)) return <span className="num">{fmt(w)}</span>;
  return <IntView w={w} inline={14} />;
}

export function StatsView({
  spec,
  offset,
  limit,
  owner,
  meta,
  initial,
  onScope,
}: {
  spec: CollectionSpec;
  offset: number;
  limit: number;
  owner: string;
  meta: PropMeta[];
  initial: Scope;
  onScope: (s: Scope) => void;
}) {
  const [scope, setScope] = useState<Scope>(initial);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skipExpensive, setSkipExpensive] = useState(true);
  const [selected, setSelected] = useState<string>("__x");
  const [mode, setMode] = useState<Mode>("hist");

  const props = useMemo(() => meta.filter((m) => !skipExpensive || m.cost !== "expensive").map((m) => m.ref), [meta, skipExpensive]);
  const specKey = JSON.stringify(spec);
  const run = () => {
    setLoading(true);
    setError(null);
    api
      .stats({ spec, props, scope: scope.scope, offset, limit, sample: scope.sample, owner })
      .then(setStats)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(run, [specKey, scope.scope, scope.sample, scope.scope === "page" ? offset : 0, limit, skipExpensive, props.join()]);

  const change = (s: Scope) => {
    setScope(s);
    onScope(s);
  };

  const byName = Object.fromEntries(meta.map((m) => [m.ref, m]));
  const groups = { bool: [] as string[], num: [] as string[], cat: [] as string[] };
  if (stats)
    for (const p of props) {
      const s = stats.props[p];
      if (!s || s.defined === 0) continue;
      if (s.type === "bool") groups.bool.push(p);
      else if (s.numeric) groups.num.push(p);
      else groups.cat.push(p);
    }

  const sel: { label: string; ps?: PropStats; num?: NumericSummary } | null = !stats
    ? null
    : selected === "__x"
      ? { label: "value", num: stats.x }
      : { label: byName[selected]?.label ?? selected, ps: stats.props[selected], num: stats.props[selected]?.numeric };
  const modes: Mode[] = !sel ? [] : sel.ps?.type === "bool" ? ["bar", "index", "line"] : sel.num ? ["hist", "index", "value", "line"] : ["bar"];
  const m = modes.includes(mode) ? mode : modes[0];

  const pick = (name: string) => {
    setSelected(name);
  };

  return (
    <div className="stats-view">
      <div className="stats-controls">
        <div className="seg small">
          <button className={scope.scope === "page" ? "on" : ""} onClick={() => change({ ...scope, scope: "page" })}>
            This page
          </button>
          <button className={scope.scope === "all" ? "on" : ""} onClick={() => change({ ...scope, scope: "all" })}>
            Whole set
          </button>
        </div>
        {scope.scope === "all" && (
          <label className="inline">
            sample up to
            <select value={scope.sample} onChange={(e) => change({ ...scope, sample: +e.target.value })}>
              {SAMPLES.map((s) => (
                <option key={s} value={s}>
                  {s.toLocaleString()}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="inline" title="factorization-heavy properties can be slow on large numbers">
          <input type="checkbox" checked={skipExpensive} onChange={(e) => setSkipExpensive(e.target.checked)} />
          skip expensive properties
        </label>
        <button onClick={run} disabled={loading}>
          {loading ? "Computing…" : "Recompute"}
        </button>
        <AddInstance cls={(spec.cls as string) ?? "integer"} />
        {loading && <span className="muted small"><span className="spinner" /> scanning in background workers (progress in Jobs)</span>}
      </div>
      {error && <div className="error-box">{error}</div>}
      {stats && (
        <div className={loading ? "stale" : ""}>
          <div className="stats-summary">
            <div>
              <div className="k">objects scanned</div>
              <div className="v">
                {stats.scanned.toLocaleString()} <span className="muted small">of {stats.length.toLocaleString()}</span>
              </div>
              {stats.sampled && <div className="muted small">sample: {stats.sample_note}</div>}
              {stats.failed > 0 && <div className="warn small">{stats.failed.toLocaleString()} could not be evaluated (timed out)</div>}
            </div>
            <div>
              <div className="k">range of values</div>
              <div className="v">
                <NumCell prop="value" w={stats.range.min} /> … <NumCell prop="value" w={stats.range.max} />
              </div>
            </div>
            <div>
              <div className="k">median / mean</div>
              <div className="v">
                <NumCell prop="value" w={stats.x.median} /> / <NumCell prop="value" w={stats.x.mean} />
              </div>
            </div>
            <div>
              <div className="k">distinct</div>
              <div className="v">{stats.x.distinct?.toLocaleString()}</div>
            </div>
          </div>

          <div className="stats-chart">
            <div className="chart-head">
              <b>{selected !== "__x" ? <PropLabel cls={(spec.cls as string) ?? "integer"} name={selected}>{sel?.label}</PropLabel> : sel?.label}</b>
              {sel?.ps?.numeric_of && <span className="muted small"> ({sel.ps.numeric_of})</span>}
              <span className="spacer" />
              <div className="seg small">
                {modes.map((mm) => (
                  <button key={mm} className={mm === m ? "on" : ""} onClick={() => setMode(mm)}>
                    {{ hist: "Histogram", index: "vs index", value: "vs value", line: "Line", bar: "Bars" }[mm]}
                  </button>
                ))}
              </div>
            </div>
            {sel && <StatsChart sel={sel} mode={m} />}
          </div>
          {selected !== "__x" && byName[selected] && (
            <GroupTable spec={spec} meta={byName[selected]} scope={scope} offset={offset} limit={limit} />
          )}

          {stats.absent.length > 0 && (
            <section>
              <h4>Not present anywhere in this set</h4>
              <div className="flags">
                {stats.absent.map((a) => (
                  <span key={a.prop} className="flag false" title={a.reason}>
                    {byName[a.prop]?.label ?? a.prop} <span className="muted small">({a.reason})</span>
                  </span>
                ))}
              </div>
            </section>
          )}

          <section>
            <h4>Numeric properties</h4>
            <table className="stats-table">
              <thead>
                <tr>
                  <th>property</th><th>min</th><th>median</th><th>mean</th><th>max</th><th>std</th><th>distinct</th><th>undefined</th>
                </tr>
              </thead>
              <tbody>
                <tr className={selected === "__x" ? "sel" : ""} onClick={() => pick("__x")}>
                  <td><b>value itself</b></td>
                  <td><NumCell prop="value" w={stats.x.min} /></td>
                  <td><NumCell prop="value" w={stats.x.median} /></td>
                  <td><NumCell prop="value" w={stats.x.mean} /></td>
                  <td><NumCell prop="value" w={stats.x.max} /></td>
                  <td>{stats.x.std != null ? fmt(stats.x.std) : "—"}</td>
                  <td>{stats.x.distinct?.toLocaleString()}</td>
                  <td>0</td>
                </tr>
                {groups.num.map((p) => {
                  const s = stats.props[p];
                  const n = s.numeric!;
                  return (
                    <PropHover as="tr" cls={(spec.cls as string) ?? "integer"} name={p} key={p} className={selected === p ? "sel" : ""} onClick={() => pick(p)}>
                      <td><span className="prop-label">{byName[p]?.label}</span>{s.numeric_of && <span className="muted small"> ({s.numeric_of})</span>}</td>
                      <td><NumCell prop={p} w={n.min} /></td>
                      <td><NumCell prop={p} w={n.median} /></td>
                      <td><NumCell prop={p} w={n.mean} /></td>
                      <td><NumCell prop={p} w={n.max} /></td>
                      <td>{n.std != null ? fmt(n.std) : "—"}</td>
                      <td>{n.distinct?.toLocaleString()}</td>
                      <td>{s.errors ? s.errors.toLocaleString() : ""}</td>
                    </PropHover>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section>
            <h4>Yes / no properties</h4>
            <table className="stats-table">
              <thead>
                <tr><th>property</th><th>true</th><th>false</th><th>share true</th><th>undefined</th></tr>
              </thead>
              <tbody>
                {groups.bool.map((p) => {
                  const s = stats.props[p];
                  const share = s.defined ? (s.true ?? 0) / s.defined : 0;
                  return (
                    <PropHover as="tr" cls={(spec.cls as string) ?? "integer"} name={p} key={p} className={selected === p ? "sel" : ""} onClick={() => pick(p)}>
                      <td><span className="prop-label">{byName[p]?.label}</span></td>
                      <td>{s.true?.toLocaleString()}</td>
                      <td>{s.false?.toLocaleString()}</td>
                      <td>
                        <span className="share"><span style={{ width: `${share * 100}%` }} /></span> {(share * 100).toFixed(share > 0 && share < 0.01 ? 2 : 1)}%
                      </td>
                      <td>{s.errors ? s.errors.toLocaleString() : ""}</td>
                    </PropHover>
                  );
                })}
              </tbody>
            </table>
          </section>

          {groups.cat.length > 0 && (
            <section>
              <h4>Categories</h4>
              <table className="stats-table">
                <tbody>
                  {groups.cat.map((p) => (
                    <PropHover as="tr" cls={(spec.cls as string) ?? "integer"} name={p} key={p} className={selected === p ? "sel" : ""} onClick={() => pick(p)}>
                      <td><span className="prop-label">{byName[p]?.label}</span></td>
                      <td>{stats.props[p].categories?.map(([k, c]) => `${k}: ${c.toLocaleString()}`).join(" · ")}</td>
                    </PropHover>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function StatsChart({ sel, mode }: { sel: { label: string; ps?: PropStats; num?: NumericSummary }; mode: Mode }) {
  const { ps, num, label } = sel;
  if (ps?.type === "bool") {
    const series = ps.series ?? [];
    if (mode === "bar")
      return <BarChart xLabel={label} bars={[{ label: "true", count: ps.true ?? 0 }, { label: "false", count: ps.false ?? 0 }, ...(ps.errors ? [{ label: "undefined", count: ps.errors }] : [])]} />;
    if (mode === "line") {
      // running share of true along the collection
      let t = 0;
      const pts: [number, number][] = series.map(([i, , y], k) => {
        t += y;
        return [i, t / (k + 1)];
      });
      return <ScatterChart line points={pts} xLabel="index" yLabel={`running share ${label}`} />;
    }
    return <ScatterChart points={series.map(([i, , y]) => [i, y])} xLabel="index" yLabel={label} />;
  }
  if (num) {
    if (mode === "hist") return <BarChart bars={histBars(num)} xLabel={`${label}${num.log ? " (log₁₀ bins)" : ""}`} />;
    const s = num.series ?? [];
    if (mode === "value")
      return <ScatterChart points={s.filter((p) => p[1] !== null).map(([, x, y]) => [x as number, y])} xLabel="value" yLabel={label} logX={!!num.log} logY={!!num.log} />;
    return <ScatterChart line={mode === "line"} points={s.map(([i, , y]) => [i, y])} xLabel="index" yLabel={label} logY={!!num.log} />;
  }
  if (ps?.categories) return <BarChart xLabel={label} bars={ps.categories.map(([k, c]) => ({ label: k, count: c }))} />;
  return <div className="empty">Nothing to chart.</div>;
}
