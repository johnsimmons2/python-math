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

export function LauncherPanel(props: IDockviewPanelProps) {
  const meta = useApp((s) => s.meta);
  const [mode, setMode] = useState<"list" | "range" | "sequence">("list");
  const [text, setText] = useState("2, 3, 5, 7, 11, 2^127 - 1, 1e30, 100!");
  const [range, setRange] = useState({ start: "1", stop: "1000", step: "1" });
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
      } else if (mode === "range") {
        setBusy(true);
        const [start, stop, step] = await Promise.all([parseOne(range.start), parseOne(range.stop), parseOne(range.step || "1")]);
        await open({ kind: "range", start, stop, step });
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
        {(["list", "range", "sequence"] as const).map((m) => (
          <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
            {m === "list" ? "List of values" : m === "range" ? "Range" : "Sequence"}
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
      {mode === "range" && (
        <div className="form row">
          {(["start", "stop", "step"] as const).map((f) => (
            <label key={f}>
              {f}
              <input value={range[f]} onChange={(e) => setRange({ ...range, [f]: e.target.value })} />
            </label>
          ))}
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
