// Comparison of two collections: exact membership (A only / both / B only) plus a property-by-
// property diff of their metadata. Values present in only one set are red (A) or green (B).
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Comparison, type NumericSummary, type SetOp } from "../api/client";
import { useApp } from "../api/live";
import { isFrac, shortText, type Item, type Wire } from "../api/wire";
import { fmt } from "../components/Charts";
import { FracView } from "../components/FracView";
import { IntView } from "../components/NumberView";
import { PropHover, PropLabel } from "../components/PropLabel";
import { wireKey } from "../views/rules";
import { openCollection, scheduleSave, type CompareParams } from "../workspace";

const OPS: { op: SetOp; label: string; title: string }[] = [
  { op: "and", label: "In both (A ∩ B)", title: "objects in both sets" },
  { op: "xor", label: "Not in both (A △ B)", title: "objects in exactly one of the sets" },
  { op: "a_minus_b", label: "Only in A", title: "objects in A but not B" },
  { op: "b_minus_a", label: "Only in B", title: "objects in B but not A" },
  { op: "or", label: "Either (A ∪ B)", title: "objects in at least one set" },
];

function Num({ w, prop }: { w: Wire | undefined; prop: string }) {
  if (w === undefined || w === null) return <span className="muted">—</span>;
  if (isFrac(w)) return <FracView w={w} prop={prop} />;
  if (typeof w === "number" && !Number.isInteger(w)) return <span className="num">{fmt(w)}</span>;
  return <IntView w={w} inline={12} />;
}

function Chips({ items, total, cls }: { items: Item[]; total: number; cls: string }) {
  return (
    <div className="preview">
      {items.slice(0, 120).map((it) => (
        <span key={it.id} className={`chip ${cls}`}>
          {shortText(it.v, 14)}
        </span>
      ))}
      {total > Math.min(120, items.length) && <span className="muted small"> … +{(total - Math.min(120, items.length)).toLocaleString()} more</span>}
      {total === 0 && <span className="muted small">none</span>}
    </div>
  );
}

function valueSet(n: NumericSummary | undefined, cats: [string, number][] | undefined): Map<string, Wire> | null {
  if (n?.values) return new Map(n.values.map(([v]) => [wireKey(v), v]));
  if (cats && cats.length < 60) return new Map(cats.map(([k]) => [wireKey(k), k]));
  return null;
}

export function CompareTab(props: IDockviewPanelProps<CompareParams>) {
  const [p, setP] = useState<CompareParams>(props.params);
  const meta = useApp((s) => s.meta);
  const [data, setData] = useState<Comparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [onlyDiff, setOnlyDiff] = useState(true);
  const owner = props.api.id;
  const run = useRef(0);

  const cls = (p.a.spec.cls as string) ?? "integer";
  const propMeta = meta?.props[cls] ?? [];
  const byName = Object.fromEntries(propMeta.map((m) => [m.ref, m]));
  const props_ = useMemo(() => propMeta.filter((m) => !p.skipExpensive || m.cost !== "expensive").map((m) => m.ref), [propMeta, p.skipExpensive]);

  const update = (patch: Partial<CompareParams>) => {
    const next = { ...p, ...patch };
    setP(next);
    props.api.updateParameters(next);
    scheduleSave();
  };

  useEffect(() => {
    if (!props_.length) return;
    const my = ++run.current;
    setLoading(true);
    setError(null);
    api
      .compare({ a: p.a.spec, b: p.b.spec, props: props_, sample: p.sample, owner })
      .then((d) => run.current === my && setData(d))
      .catch((e) => run.current === my && setError(e.message))
      .finally(() => run.current === my && setLoading(false));
  }, [JSON.stringify([p.a.spec, p.b.spec]), p.sample, props_.join()]);

  const openSet = async (op: SetOp) => {
    const spec = { kind: "setop" as const, op, a: p.a.spec, b: p.b.spec, names: [p.a.title, p.b.title] };
    try {
      const d = await api.describe(spec, owner);
      openCollection(d.spec, d.title);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const sa = data?.a.stats, sb = data?.b.stats;
  const total = data ? data.counts.both + data.counts.a_only + data.counts.b_only : 0;
  const pct = (n: number) => (total ? (100 * n) / total : 0);

  // presence: absent in one set but not the other
  const absentA = new Set(sa?.absent.map((x) => x.prop));
  const absentB = new Set(sb?.absent.map((x) => x.prop));
  const onlyA = [...absentB].filter((x) => !absentA.has(x)); // present in A only
  const onlyB = [...absentA].filter((x) => !absentB.has(x));
  const neither = [...absentA].filter((x) => absentB.has(x));

  // yes/no shares
  const bools = sa && sb
    ? props_
        .filter((n) => sa.props[n]?.type === "bool")
        .map((n) => {
          const x = sa.props[n], y = sb.props[n];
          const fa = x.defined ? (x.true ?? 0) / x.defined : 0;
          const fb = y.defined ? (y.true ?? 0) / y.defined : 0;
          return { n, fa, fb, d: fb - fa };
        })
        .filter((r) => !onlyDiff || Math.abs(r.d) >= 0.005 || (r.fa === 0) !== (r.fb === 0))
        .sort((r, q) => Math.abs(q.d) - Math.abs(r.d))
    : [];

  // numeric summaries
  const nums = sa && sb
    ? props_
        .filter((n) => sa.props[n]?.numeric && sb.props[n]?.numeric)
        .map((n) => ({ n, x: sa.props[n].numeric!, y: sb.props[n].numeric!, of: sa.props[n].numeric_of }))
        .filter((r) => !onlyDiff || ["min", "median", "max"].some((k) => wireKey((r.x as any)[k]) !== wireKey((r.y as any)[k])))
    : [];

  // value sets
  const sets = sa && sb
    ? props_
        .map((n) => {
          const A = valueSet(sa.props[n]?.numeric, sa.props[n]?.categories);
          const B = valueSet(sb.props[n]?.numeric, sb.props[n]?.categories);
          if (!A || !B) return null;
          const both = [...A.keys()].filter((k) => B.has(k)).map((k) => A.get(k)!);
          const a = [...A.keys()].filter((k) => !B.has(k)).map((k) => A.get(k)!);
          const b = [...B.keys()].filter((k) => !A.has(k)).map((k) => B.get(k)!);
          return { n, both, a, b };
        })
        .filter((r): r is NonNullable<typeof r> => !!r && (!onlyDiff || r.a.length + r.b.length > 0))
    : [];

  const label = (n: string) => <PropLabel cls={cls} name={n}>{byName[n]?.label ?? n}</PropLabel>;
  const plain = (n: string) => <span className="prop-label">{byName[n]?.label ?? n}</span>;

  return (
    <div className="panel compare">
      <div className="compare-head">
        <span className="set-tag a">A</span>
        <b className="set-title">{p.a.title}</b>
        <button className="icon" title="swap A and B" onClick={() => update({ a: p.b, b: p.a })}>
          ⇄
        </button>
        <span className="set-tag b">B</span>
        <b className="set-title">{p.b.title}</b>
        <span className="spacer" />
        <label className="inline">
          sample up to
          <select value={p.sample} onChange={(e) => update({ sample: +e.target.value })}>
            {[1000, 10_000, 100_000].map((s) => (
              <option key={s} value={s}>
                {s.toLocaleString()}
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          <input type="checkbox" checked={p.skipExpensive} onChange={(e) => update({ skipExpensive: e.target.checked })} />
          skip expensive
        </label>
        <label className="inline">
          <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />
          only differences
        </label>
      </div>
      <div className="compare-body">
        {error && <div className="error-box">{error}</div>}
        {loading && (
          <div className="muted">
            <span className="spinner" /> comparing… membership is exact; metadata uses up to {p.sample.toLocaleString()} sampled objects per side (progress in Jobs)
          </div>
        )}
        {data && sa && sb && (
          <div className={loading ? "stale" : ""}>
            <section>
              <h4>Membership</h4>
              <div className="legend small">
                <span className="set-tag a">A</span> only in A <span className="set-tag both">∩</span> in both <span className="set-tag b">B</span> only in B
              </div>
              <div className="venn-bar" title={`${total.toLocaleString()} distinct objects`}>
                <span className="seg-a" style={{ width: `${pct(data.counts.a_only)}%` }} />
                <span className="seg-both" style={{ width: `${pct(data.counts.both)}%` }} />
                <span className="seg-b" style={{ width: `${pct(data.counts.b_only)}%` }} />
              </div>
              <div className="venn-counts">
                <span className="only-a">{data.counts.a_only.toLocaleString()} only in A</span>
                <span>{data.counts.both.toLocaleString()} in both</span>
                <span className="only-b">{data.counts.b_only.toLocaleString()} only in B</span>
              </div>
              <div className="row open-sets">
                {OPS.map((o) => (
                  <button key={o.op} title={`open a tab with the ${o.title}`} onClick={() => openSet(o.op)}>
                    Open: {o.label}
                  </button>
                ))}
              </div>
              <div className="member-cols">
                <div>
                  <div className="col-head only-a">Only in A</div>
                  <Chips items={data.preview.a_only} total={data.counts.a_only} cls="only-a" />
                </div>
                <div>
                  <div className="col-head">In both</div>
                  <Chips items={data.preview.both} total={data.counts.both} cls="" />
                </div>
                <div>
                  <div className="col-head only-b">Only in B</div>
                  <Chips items={data.preview.b_only} total={data.counts.b_only} cls="only-b" />
                </div>
              </div>
            </section>

            <section>
              <h4>Summary</h4>
              <table className="stats-table cmp">
                <thead>
                  <tr><th></th><th className="only-a">A</th><th className="only-b">B</th></tr>
                </thead>
                <tbody>
                  <tr><td>objects</td><td>{sa.length.toLocaleString()}</td><td>{sb.length.toLocaleString()}</td></tr>
                  <tr><td>scanned for metadata</td><td>{sa.scanned.toLocaleString()}{sa.sampled && " (sample)"}</td><td>{sb.scanned.toLocaleString()}{sb.sampled && " (sample)"}</td></tr>
                  {(["min", "median", "mean", "max"] as const).map((k) => (
                    <tr key={k} className={wireKey(sa.x[k]) !== wireKey(sb.x[k]) ? "differs" : ""}>
                      <td>value {k}</td>
                      <td><Num prop="value" w={sa.x[k]} /></td>
                      <td><Num prop="value" w={sb.x[k]} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section>
              <h4>Property presence</h4>
              <div className="presence">
                <div><span className="muted small">present only in A</span><div className="flags">{onlyA.map((n) => <span key={n} className="flag only-a">{label(n)}</span>)}{!onlyA.length && <span className="muted small">none</span>}</div></div>
                <div><span className="muted small">present only in B</span><div className="flags">{onlyB.map((n) => <span key={n} className="flag only-b">{label(n)}</span>)}{!onlyB.length && <span className="muted small">none</span>}</div></div>
                <div><span className="muted small">absent from both</span><div className="flags">{neither.map((n) => <span key={n} className="flag false">{label(n)}</span>)}{!neither.length && <span className="muted small">none</span>}</div></div>
              </div>
            </section>

            <section>
              <h4>Yes / no properties: share true</h4>
              <table className="stats-table cmp">
                <thead><tr><th>property</th><th className="only-a">A</th><th className="only-b">B</th><th>B − A</th></tr></thead>
                <tbody>
                  {bools.map((r) => (
                    <PropHover as="tr" cls={cls} name={r.n} key={r.n}>
                      <td>{plain(r.n)}</td>
                      <td><span className="share a"><span style={{ width: `${r.fa * 100}%` }} /></span> {(r.fa * 100).toFixed(1)}%</td>
                      <td><span className="share b"><span style={{ width: `${r.fb * 100}%` }} /></span> {(r.fb * 100).toFixed(1)}%</td>
                      <td className={r.d > 0 ? "only-b" : r.d < 0 ? "only-a" : ""}>{r.d > 0 ? "+" : ""}{(r.d * 100).toFixed(1)} pp</td>
                    </PropHover>
                  ))}
                  {!bools.length && <tr><td colSpan={4} className="muted">no differences</td></tr>}
                </tbody>
              </table>
            </section>

            <section>
              <h4>Numeric properties</h4>
              <table className="stats-table cmp">
                <thead><tr><th>property</th><th>min A / B</th><th>median A / B</th><th>mean A / B</th><th>max A / B</th></tr></thead>
                <tbody>
                  {nums.map((r) => (
                    <PropHover as="tr" cls={cls} name={r.n} key={r.n}>
                      <td>{plain(r.n)}{r.of && <span className="muted small"> ({r.of})</span>}</td>
                      {(["min", "median", "mean", "max"] as const).map((k) => (
                        <td key={k} className={wireKey(r.x[k]) !== wireKey(r.y[k]) ? "differs" : ""}>
                          <span className="only-a"><Num prop={r.n} w={r.x[k]} /></span> / <span className="only-b"><Num prop={r.n} w={r.y[k]} /></span>
                        </td>
                      ))}
                    </PropHover>
                  ))}
                  {!nums.length && <tr><td colSpan={5} className="muted">no differences</td></tr>}
                </tbody>
              </table>
            </section>

            <section>
              <h4>Values taken by each property</h4>
              <div className="muted small">properties with at most 60 distinct values; red = only in A, green = only in B, grey = both</div>
              <table className="stats-table cmp">
                <tbody>
                  {sets.map((r) => (
                    <PropHover as="tr" cls={cls} name={r.n} key={r.n}>
                      <td>{plain(r.n)}</td>
                      <td>
                        <div className="preview">
                          {r.a.map((v) => <span key={"a" + wireKey(v)} className="chip only-a">{isFrac(v) ? <FracView w={v} prop={r.n} /> : shortText(v, 12)}</span>)}
                          {r.b.map((v) => <span key={"b" + wireKey(v)} className="chip only-b">{isFrac(v) ? <FracView w={v} prop={r.n} /> : shortText(v, 12)}</span>)}
                          {r.both.map((v) => <span key={"c" + wireKey(v)} className="chip">{isFrac(v) ? <FracView w={v} prop={r.n} /> : shortText(v, 12)}</span>)}
                        </div>
                      </td>
                    </PropHover>
                  ))}
                  {!sets.length && <tr><td colSpan={2} className="muted">no differences</td></tr>}
                </tbody>
              </table>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
