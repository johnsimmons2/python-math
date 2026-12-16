import type { IDockviewPanelProps } from "dockview-react";
import { useState } from "react";
import { api, ApiError, type CollectionSpec } from "../api/client";
import { useApp } from "../api/live";
import { openCollection, openMatrixLab, openPropExplorer } from "../workspace";

const PRESETS: { label: string; spec: CollectionSpec }[] = [
  { label: "Primes ≤ 1,000", spec: { kind: "sequence", name: "primes", params: { upto: 1000 } } },
  { label: "Primes ≤ 10⁹", spec: { kind: "sequence", name: "primes", params: { upto: 1_000_000_000 } } },
  { label: "1 … 100", spec: { kind: "range", start: "1", stop: "100", step: "1" } },
  { label: "Fibonacci ×500", spec: { kind: "sequence", name: "fibonacci", params: { count: 500 } } },
  { label: "Collatz from 27", spec: { kind: "sequence", name: "collatz", params: { start: 27 } } },
  { label: "Factorials ×200", spec: { kind: "sequence", name: "factorials", params: { count: 200 } } },
];

type Mode = "list" | "ranges" | "formula" | "recurrence" | "sequence";
const MODES: { m: Mode; label: string }[] = [
  { m: "list", label: "List of values" },
  { m: "ranges", label: "Ranges" },
  { m: "formula", label: "Formula" },
  { m: "recurrence", label: "Recurrence" },
  { m: "sequence", label: "Sequence" },
];
const MAX_SEPARATE_TABS = 20;

const FORMULA_EXAMPLES = ["n^2 + 1", "2^n - 1", "prime(n)", "n * (n + 1) / 2", "fib(n)", "binomial(2*n, n)", "n.digit_sum"];
type Rec = { expr: string; initial: string; start: string; count: string };
const RECURRENCES: { label: string; r: Rec }[] = [
  { label: "Fibonacci", r: { expr: "a(n-1) + a(n-2)", initial: "0, 1", start: "0", count: "100" } },
  { label: "Pell", r: { expr: "2*a(n-1) + a(n-2)", initial: "0, 1", start: "0", count: "100" } },
  { label: "Catalan", r: { expr: "a(n-1) * 2 * (2*n - 1) / (n + 1)", initial: "1", start: "0", count: "200" } },
  { label: "Sylvester", r: { expr: "a(n-1)^2 - a(n-1) + 1", initial: "2", start: "0", count: "12" } },
  { label: "Hofstadter Q", r: { expr: "a(n - a(n-1)) + a(n - a(n-2))", initial: "1, 1", start: "1", count: "1000" } },
  { label: "Stern diatomic", r: { expr: "if n mod 2 == 0 then a(n/2) else a((n-1)/2) + a((n+1)/2)", initial: "0, 1", start: "0", count: "500" } },
];

export function LauncherPanel(props: IDockviewPanelProps) {
  const meta = useApp((s) => s.meta);
  const [mode, setMode] = useState<Mode>("list");
  const [text, setText] = useState("2, 3, 5, 7, 11, 2^127 - 1, 1e30, 100!");
  const [ranges, setRanges] = useState("1..100, 1000..2000 step 10, 2^64..2^64 + 50");
  const [separate, setSeparate] = useState(false);
  const [formula, setFormula] = useState({ expr: "n^2 + 1", start: "1", stop: "1000" });
  const [rec, setRec] = useState<Rec>(RECURRENCES[0].r);
  const [seqName, setSeqName] = useState("primes");
  const [seqParams, setSeqParams] = useState<Record<string, string>>({});
  const [anum, setAnum] = useState("");
  const [traj, setTraj] = useState("collatz");
  const [trajStart, setTrajStart] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ msg: string; size?: boolean } | null>(null);

  const open = async (spec: CollectionSpec) => {
    setBusy(true);
    setError(null);
    try {
      const d = await api.describe(spec, props.api.id);
      const rs = d.spec.kind === "ranges" ? d.spec.ranges ?? [] : [];
      if (separate && rs.length > 1) {
        // one tab per range: the last one takes this page's place
        if (rs.length > MAX_SEPARATE_TABS) throw new Error(`that would open ${rs.length} tabs; at most ${MAX_SEPARATE_TABS} at once`);
        const each = await Promise.all(rs.map((r) => api.describe({ kind: "range", ...r }, props.api.id)));
        each.forEach((x, i) => openCollection(x.spec, x.title, i === each.length - 1 ? props.api.id : undefined));
        return;
      }
      openCollection(d.spec, d.title, props.api.id);
    } catch (e: any) {
      setError({ msg: e.message });
    } finally {
      setBusy(false);
    }
  };

  const openTrajectory = async () => {
    setError(null);
    try {
      const start = await parseOne(trajStart);
      await open({ kind: "sequence", name: traj, params: { start } });
    } catch (e: any) {
      setError({ msg: e.message });
    }
  };

  const parseOne = async (s: string) => {
    const r = await api.parse(s);
    if (r.items.length !== 1) throw new Error(`"${s}" should be a single value`);
    return r.items[0].id;
  };

  const submit = async (force = false) => {
    setError(null);
    try {
      if (mode === "list") {
        setBusy(true);
        const r = await api.parse(text, force);
        await open({ kind: "explicit", ids: r.items.map((i) => i.id), source: text });
      } else if (mode === "ranges") {
        await open({ kind: "ranges", source: ranges });
      } else if (mode === "formula") {
        await open({ kind: "formula", ...formula });
      } else if (mode === "recurrence") {
        await open({ kind: "recurrence", ...rec });
      } else {
        const seq = meta?.sequences.find((s) => s.name === seqName);
        const params: Record<string, any> = {};
        for (const p of seq?.params ?? []) {
          const raw = seqParams[`${seqName}.${p.name}`];
          params[p.name] = raw === undefined ? p.default : raw === "" ? null : raw.replace(/[_,\s]/g, "");
        }
        await open({ kind: "sequence", name: seqName, params });
      }
    } catch (e: any) {
      setError({ msg: e.message, size: e instanceof ApiError && e.body?.size });
    } finally {
      setBusy(false);
    }
  };

  const seq = meta?.sequences.find((s) => s.name === seqName);

  return (
    <div className="panel launcher">
      <h2>New tab</h2>
      <div className="launch-tools">
        <button className="tool-card" onClick={() => openPropExplorer(props.api.id)}>
          <b>ⓘ Properties explorer</b>
          <span className="muted small">Browse and search every property, read how each is calculated, add notes and sections, edit documentation.</span>
        </button>
        <button className="tool-card" onClick={() => openMatrixLab(props.api.id)}>
          <b>▦ Matrix lab</b>
          <span className="muted small">Build matrices, vectors and higher-rank tensors with exact entries, wire them through operators and equations, and see shape errors as you connect.</span>
        </button>
      </div>
      <div className="row traj-open">
        <select value={traj} onChange={(e) => setTraj(e.target.value)}>
          {(meta?.sequences ?? [])
            .filter((s) => s.params.some((p) => p.name === "start"))
            .map((s) => (
              <option key={s.name} value={s.name}>
                {s.label} from
              </option>
            ))}
        </select>
        <input
          className="traj-start"
          placeholder="e.g. 27, 1e6 + 1, 2^20"
          value={trajStart}
          onChange={(e) => setTrajStart(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && openTrajectory()}
        />
        <button disabled={!trajStart.trim() || busy} onClick={openTrajectory}>
          Open
        </button>
      </div>
      <div className="row oeis-open">
        <input
          placeholder="OEIS A-number or link, e.g. A000045"
          value={anum}
          onChange={(e) => setAnum(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && anum.trim() && open({ kind: "oeis", anum: anum.trim() })}
        />
        <button disabled={!anum.trim() || busy} onClick={() => open({ kind: "oeis", anum: anum.trim() })}>
          Open OEIS sequence
        </button>
      </div>
      <h4 className="launch-sub">Explore a collection</h4>
      <div className="presets">
        {PRESETS.map((p) => (
          <button key={p.label} disabled={busy} onClick={() => open(p.spec)}>
            {p.label}
          </button>
        ))}
      </div>

      <div className="seg">
        {MODES.map(({ m, label }) => (
          <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
            {label}
          </button>
        ))}
      </div>

      {mode === "list" && (
        <div className="form">
          <p className="hint">
            Values, separated by commas or new lines. Expressions such as <code>2^127-1</code>, <code>100!</code>,{" "}
            <code>fib(300)</code> and exact scientific notation such as <code>1e100</code> are accepted.
          </p>
          <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
        </div>
      )}
      {mode === "ranges" && (
        <div className="form">
          <p className="hint">
            Ranges separated by commas or new lines: <code>1..100</code>, <code>0..1000 step 5</code>, <code>100..1 step -1</code>, or a
            single value. Ends can be expressions such as <code>2^64</code> or <code>10!</code>. Numbers come in the order given.
          </p>
          <textarea rows={3} value={ranges} onChange={(e) => setRanges(e.target.value)} spellCheck={false} />
          <label className="inline check">
            <input type="checkbox" checked={separate} onChange={(e) => setSeparate(e.target.checked)} />
            Open each range as its own tab
          </label>
        </div>
      )}
      {mode === "formula" && (
        <div className="form">
          <p className="hint">
            A formula in <code>n</code>, computed exactly as you scroll, so long ranges are fine. Properties work too:{" "}
            <code>n.digit_sum</code>, <code>is_prime(n + 2)</code>, <code>prime(n)</code> (the n-th prime).
          </p>
          <label className="term-line">
            <span>a(n) =</span>
            <input className="term-expr" value={formula.expr} spellCheck={false} onChange={(e) => setFormula({ ...formula, expr: e.target.value })} onKeyDown={(e) => e.key === "Enter" && submit()} />
          </label>
          <div className="row">
            <label>
              n from
              <input value={formula.start} onChange={(e) => setFormula({ ...formula, start: e.target.value })} />
            </label>
            <label>
              to
              <input value={formula.stop} onChange={(e) => setFormula({ ...formula, stop: e.target.value })} />
            </label>
          </div>
          <div className="fe-examples">
            {FORMULA_EXAMPLES.map((x) => (
              <button key={x} className="chip-btn" onClick={() => setFormula({ ...formula, expr: x })}>
                {x}
              </button>
            ))}
          </div>
        </div>
      )}
      {mode === "recurrence" && (
        <div className="form">
          <p className="hint">
            Each term from earlier ones: <code>a(n-1)</code>, <code>a(n-2)</code>, or any earlier term such as <code>a(n/2)</code> or{" "}
            <code>a(n - a(n-1))</code>. The initial values are the first terms; the formula gives the rest.
          </p>
          <label className="term-line">
            <span>a(n) =</span>
            <input className="term-expr" value={rec.expr} spellCheck={false} onChange={(e) => setRec({ ...rec, expr: e.target.value })} onKeyDown={(e) => e.key === "Enter" && submit()} />
          </label>
          <div className="row">
            <label className="grow">
              initial values a({rec.start || 0}), a({(Number(rec.start) || 0) + 1}), …
              <input value={rec.initial} onChange={(e) => setRec({ ...rec, initial: e.target.value })} />
            </label>
            <label>
              first index
              <input value={rec.start} onChange={(e) => setRec({ ...rec, start: e.target.value })} />
            </label>
            <label>
              terms
              <input value={rec.count} onChange={(e) => setRec({ ...rec, count: e.target.value })} />
            </label>
          </div>
          <div className="fe-examples">
            {RECURRENCES.map((x) => (
              <button key={x.label} className="chip-btn" title={`a(n) = ${x.r.expr}; starts ${x.r.initial}`} onClick={() => setRec(x.r)}>
                {x.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {mode === "sequence" && (
        <div className="form">
          <label>
            Sequence
            <select value={seqName} onChange={(e) => setSeqName(e.target.value)}>
              {meta?.sequences.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          {seq && <p className="muted small">{seq.description}</p>}
          <div className="row">
            {seq?.params.map((p) => (
              <label key={p.name}>
                {p.label}
                <input
                  placeholder={p.description}
                  value={seqParams[`${seqName}.${p.name}`] ?? (p.default ?? "").toString()}
                  onChange={(e) => setSeqParams({ ...seqParams, [`${seqName}.${p.name}`]: e.target.value })}
                />
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => submit(false)}>
          {busy ? "Working…" : "Open"}
        </button>
        {busy && <span className="muted small">large collections are materialized in the background; see Jobs</span>}
      </div>
      {error && (
        <div className="error-box">
          {error.msg}
          {error.size && (
            <button className="link" onClick={() => submit(true)}>
              compute anyway
            </button>
          )}
        </div>
      )}
    </div>
  );
}
