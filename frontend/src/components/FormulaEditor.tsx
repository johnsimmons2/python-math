// Add or edit a user-defined property (math formula or Python cell) with a live preview on the
// object being inspected. New formulas belong to the tab they were made in until "Apply all".
import { useEffect, useRef, useState } from "react";
import { api, type PropMeta } from "../api/client";
import { displayOf } from "../api/props";
import type { Wire } from "../api/wire";
import { ValueView } from "./NumberView";

const EXAMPLES = ["x mod 4", "x.padic_valuation(p=3)", "x.digit_sum ^ 2", "if isprime(x + 2) then 1 else 0", "euler_phi(x + 1) / x", "len(x.divisors)", "order(2, x)", "sum(digit_list(x, 7))", "x.collatz_steps - x.digit_sum"];

export function FormulaEditor({
  cls,
  tabId,
  objectId,
  existing,
  onDone,
}: {
  cls: string;
  tabId: string;
  objectId: string | null;
  existing?: PropMeta;
  onDone: (meta?: PropMeta) => void;
}) {
  const [display, setDisplay] = useState(existing ? displayOf(existing) : "");
  const [kind, setKind] = useState<"formula" | "python">((existing?.kind as "formula" | "python") ?? "formula");
  const [source, setSource] = useState(existing?.source ?? "");
  const [preview, setPreview] = useState<{ value: Wire | undefined; type: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scope = existing?.scope ?? `tab:${tabId}`;
  const run = useRef(0);

  useEffect(() => {
    if (!source.trim()) {
      setPreview(null);
      setError(null);
      return;
    }
    const my = ++run.current;
    const t = setTimeout(async () => {
      try {
        const r = await api.formulaPreview({ cls, display: display || "preview", source, kind, scope, ids: objectId ? [objectId] : [] });
        if (run.current !== my) return;
        setPreview({ value: objectId ? r.values[objectId] : undefined, type: r.result_type });
        setError(null);
      } catch (e: any) {
        if (run.current === my) {
          setError(e.message);
          setPreview(null);
        }
      }
    }, 400);
    return () => clearTimeout(t);
  }, [source, kind, objectId]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { cls, display: display.trim(), source, kind, scope, result_type: preview?.type };
      const meta = existing ? await api.formulaUpdate(existing.name, body) : await api.formulaCreate(body);
      onDone(meta);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="formula-editor" onClick={(e) => e.stopPropagation()}>
      <div className="row">
        <input
          className="fe-name"
          placeholder="name, e.g. mod4"
          value={display}
          disabled={!!existing}
          onChange={(e) => setDisplay(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))}
        />
        <div className="seg small">
          <button className={kind === "formula" ? "on" : ""} onClick={() => setKind("formula")}>
            Formula
          </button>
          <button className={kind === "python" ? "on" : ""} onClick={() => setKind("python")} title="Python code run in a worker process (local only)">
            Python
          </button>
        </div>
        <span className="muted small">{scope === "global" ? "global" : "this tab only (use Apply all to share)"}</span>
      </div>
      <textarea
        className="fe-source"
        rows={kind === "python" ? 5 : 2}
        spellCheck={false}
        autoFocus
        placeholder={kind === "formula" ? "x mod 4" : "x * 2 + p.digit_sum      (or a body that returns a value)"}
        value={source}
        onChange={(e) => setSource(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && display && !error) save();
        }}
      />
      {kind === "formula" && !source && (
        <div className="fe-examples">
          {EXAMPLES.map((x) => (
            <button key={x} className="chip-btn" onClick={() => setSource(x)}>
              {x}
            </button>
          ))}
        </div>
      )}
      <div className="fe-preview">
        {error ? (
          <span className="err">{error}</span>
        ) : preview ? (
          <>
            <span className="muted small">value here ({preview.type}): </span>
            <ValueView w={preview.value} />
          </>
        ) : (
          <span className="muted small">
            {kind === "formula"
              ? "x is the object; x.name reads a property, x.mod(m=6) one with parameters; any property can be called on another number, e.g. is_prime(x + 2). Functions: mod(a, b), order(a, n), legendre(a, p), v(p, x), isqrt, gcd, lcm, divides, binomial, fib, floor, numerator, denominator, digits (how many), digit_list, sum, len, min, max…"
              : "Python: x is the value, p.name or p.get(\"name\") reads a property; math, gmpy2 and sympy are available."}
          </span>
        )}
      </div>
      <div className="row">
        <button className="primary" disabled={busy || !display.trim() || !source.trim() || !!error} onClick={save}>
          {existing ? "Save changes" : "Add to this tab"}
        </button>
        <button onClick={() => onDone()}>Cancel</button>
        <span className="muted small">Ctrl+Enter to save</span>
      </div>
    </div>
  );
}
